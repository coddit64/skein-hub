import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import {
  TaskRunPayload,
  makeEnvelope,
  openSealed,
  type ApplyResult,
  type DesiredState,
  type ArtifactAvailablePayload,
  type Envelope,
  type McpApplyPayload,
  type McpCheckPayload,
  type McpResolvedServer,
  type SkillApplyPayload,
  type SkillPack,
  type ProviderId,
} from '@skein/shared';
import type { AdapterContext, AgentAdapter } from './adapters/types.js';
import type { DaemonConfig } from './config.js';
import { scheduleDaemonRestart } from './service.js';
import { downloadArtifact } from './artifacts.js';
import { markSeen, readState, writeState } from './state.js';
import { runUpdate, type UpdateResult } from './commands/update.js';

const REDACT = /sk-[A-Za-z0-9_-]+|oc_sk_[A-Za-z0-9_-]+/g;

function clean(error?: string): string | undefined {
  return error ? error.replace(REDACT, '[redacted]').slice(0, 200) : undefined;
}

function scrub(results: ApplyResult[]): ApplyResult[] {
  return results.map((r) => (r.error ? { ...r, error: clean(r.error) } : r));
}

export type ApplyDeps = {
  cfg: DaemonConfig;
  adapters: AgentAdapter[];
  desired: () => DesiredState | null;
  saveDesired: (state: DesiredState) => void;
  buildContext?: (state: DesiredState) => string;
  send: (env: Envelope) => Promise<void>;
  stateDir: string;
  onTaskRun?: (payload: TaskRunPayload) => void;
  runCommand?: (command: string) => { code: number; output: string };
  update?: (opts: { ring: 'stable' | 'beta' }) => Promise<UpdateResult>;
  restart?: () => void;
};

export function createApplyHandler(deps: ApplyDeps): (env: Envelope) => Promise<void> {
  const updateBinaries =
    deps.update ??
    ((opts: { ring: 'stable' | 'beta' }) =>
      runUpdate({ ring: opts.ring, hubUrl: deps.cfg.hubUrl }));
  const restartDaemon =
    deps.restart ??
    (() =>
      scheduleDaemonRestart({
        homeDir: process.env.HOME ?? homedir(),
        platform: process.platform,
      }));
  const ctx: AdapterContext = {
    homeDir: process.env.HOME ?? homedir(),
    hostName: deps.cfg.hostName ?? deps.cfg.hostId,
    configHome: process.env.XDG_CONFIG_HOME,
  };
  const state = readState(deps.stateDir);

  const enabledAdapters = (desired: DesiredState | null): AgentAdapter[] => {
    const enabled = new Set(
      (desired?.agents ?? []).filter((a) => a.enabled).map((a) => a.id),
    );
    return deps.adapters.filter((a) => enabled.has(a.id));
  };

  const remember = (id: string) => {
    markSeen(state, id);
    writeState(deps.stateDir, state);
  };

  return async (env: Envelope) => {
    if (state.seen.includes(env.id)) return;
    const hostId = deps.cfg.hostId;
    let failed = false;

    try {
      switch (env.type) {
        case 'tool.install': {
          const payload = env.payload as { agent?: string; command?: string } | null;
          if (
            !payload?.agent ||
            !payload.command ||
            !['claude', 'opencode', 'pi'].includes(payload.agent)
          ) {
            return;
          }
          const run =
            deps.runCommand ??
            ((command: string) => {
              const res = spawnSync('/bin/bash', ['-lc', command], {
                encoding: 'utf8',
                timeout: 600_000,
                maxBuffer: 1024 * 1024,
              });
              return {
                code: res.status ?? 1,
                output: clean(`${res.stdout ?? ''}${res.stderr ?? ''}`.slice(-1000)) ?? '',
              };
            });
          const result = run(payload.command);
          await deps.send(
            makeEnvelope(
              'tool.install.result',
              { agent: payload.agent, ok: result.code === 0, output: result.output },
              { hostId },
            ),
          );
          const observed = {
            hostName: deps.cfg.hostName ?? deps.cfg.hostId,
            os: process.platform,
            arch: process.arch,
            agents: [] as Awaited<ReturnType<AgentAdapter['detect']>>[],
          };
          for (const adapter of deps.adapters) observed.agents.push(await adapter.detect(ctx));
          await deps.send(makeEnvelope('config.report', { observed, results: [] }, { hostId }));
          return;
        }
        case 'host.update': {
          const payload = env.payload as { ring?: string; restart?: boolean } | null;
          const ring = payload?.ring === 'beta' ? 'beta' : 'stable';
          try {
            const result = await updateBinaries({ ring });
            await deps.send(
              makeEnvelope(
                'host.update.result',
                {
                  ok: true,
                  updated: result.updated,
                  from: result.currentVersion,
                  to: result.latestVersion,
                },
                { hostId },
              ),
            );
            if (result.updated && payload?.restart !== false) restartDaemon();
          } catch (err) {
            await deps.send(
              makeEnvelope(
                'host.update.result',
                { ok: false, error: clean(String(err)) },
                { hostId },
              ),
            );
          }
          return;
        }
        case 'artifact.available': {
          const payload = env.payload as ArtifactAvailablePayload | null;
          if (!payload?.artifactId || !payload.name || !payload.sha256) return;
          try {
            await downloadArtifact(
              deps.cfg,
              payload.artifactId,
              join(deps.stateDir, 'artifacts', payload.artifactId),
            );
          } catch {
            // the target agent can still pull it explicitly with `skein artifact pull`
          }
          return;
        }

        case 'mcp.apply': {
          const payload = env.payload as McpApplyPayload | null;
          if (!payload || !Array.isArray(payload.servers)) return;
          const byAgent = new Map<string, McpResolvedServer[]>();
          for (const adapter of deps.adapters) byAgent.set(adapter.id, []);
          const failures: { serverId: string; agent: string; error: string }[] = [];
          for (const server of payload.servers) {
            let envValues: Record<string, string> = {};
            let headers: Record<string, string> = {};
            if (server.sealedConfig) {
              try {
                const opened = JSON.parse(
                  openSealed(deps.cfg.privateKey, server.sealedConfig),
                ) as { env?: Record<string, string>; headers?: Record<string, string> };
                if (opened.env && typeof opened.env === 'object') envValues = opened.env;
                if (opened.headers && typeof opened.headers === 'object') headers = opened.headers;
              } catch {
                for (const agent of server.agents) {
                  failures.push({ serverId: server.id, agent, error: 'could not decrypt MCP config' });
                }
                continue;
              }
            }
            const resolved: McpResolvedServer = {
              id: server.id,
              name: server.name,
              transport: server.transport,
              command: server.command,
              args: server.args,
              cwd: server.cwd,
              url: server.url,
              description: server.description,
              env: envValues,
              headers,
            };
            for (const agent of server.agents) {
              byAgent.get(agent)?.push(resolved);
            }
          }
          const results: {
            serverId: string;
            agent: 'claude' | 'opencode' | 'pi';
            status: 'applied' | 'failed';
            error?: string;
          }[] = failures as never[];
          for (const adapter of deps.adapters) {
            if (!adapter.applyMcp) continue;
            const outcome = await adapter.applyMcp(ctx, byAgent.get(adapter.id) ?? []);
            for (const server of payload.servers) {
              if (!server.agents.includes(adapter.id)) continue;
              results.push({
                serverId: server.id,
                agent: adapter.id,
                status: outcome.status === 'applied' ? 'applied' : 'failed',
                error: outcome.error,
              });
            }
          }
          await deps.send(makeEnvelope('mcp.report', { results }, { hostId }));
          return;
        }

        case 'mcp.check': {
          const payload = env.payload as McpCheckPayload | null;
          if (!payload || !Array.isArray(payload.servers)) return;
          const names = payload.servers.map((server) => `skein-${server.id}`);
          const results: {
            serverId: string;
            agent: 'claude' | 'opencode' | 'pi';
            health: 'connected' | 'failed' | 'unknown';
            error?: string;
          }[] = [];
          for (const adapter of deps.adapters) {
            if (!adapter.mcpStatus) continue;
            const statuses = await adapter.mcpStatus(ctx, names);
            for (const server of payload.servers) {
              const status = statuses.find((entry) => entry.name === `skein-${server.id}`);
              results.push({
                serverId: server.id,
                agent: adapter.id,
                health: status?.health ?? 'unknown',
                error: status?.error,
              });
            }
          }
          await deps.send(makeEnvelope('mcp.status', { results }, { hostId }));
          return;
        }

        case 'skill.apply': {
          const payload = env.payload as SkillApplyPayload | null;
          if (!payload || !Array.isArray(payload.skills)) return;
          const byAgent = new Map<string, SkillPack[]>();
          for (const adapter of deps.adapters) byAgent.set(adapter.id, []);
          for (const skill of payload.skills) {
            for (const agent of skill.agents) byAgent.get(agent)?.push(skill);
          }
          const results: {
            skillId: string;
            agent: 'claude' | 'opencode' | 'pi';
            status: 'applied' | 'failed';
            error?: string;
          }[] = [];
          for (const adapter of deps.adapters) {
            if (!adapter.applySkills) continue;
            const outcome = await adapter.applySkills(ctx, byAgent.get(adapter.id) ?? []);
            for (const skill of payload.skills) {
              if (!skill.agents.includes(adapter.id)) continue;
              results.push({
                skillId: skill.id,
                agent: adapter.id,
                status: outcome.status === 'applied' ? 'applied' : 'failed',
                error: outcome.error,
              });
            }
          }
          await deps.send(makeEnvelope('skill.report', { results }, { hostId }));
          return;
        }

        case 'key.grant': {
          const payload = env.payload as {
            provider?: ProviderId;
            keyId?: string;
            sealedBlob?: string;
          };
          if (!payload?.provider || !payload.keyId || !payload.sealedBlob) return;

          let key: string;
          try {
            key = openSealed(deps.cfg.privateKey, payload.sealedBlob);
          } catch {
            const results: ApplyResult[] = enabledAdapters(deps.desired()).map((a) => ({
              agent: a.id,
              status: 'failed',
              error: 'could not decrypt grant',
            }));
            await deps.send(
              makeEnvelope('key.apply', { keyId: payload.keyId, results }, { hostId }),
            );
            return;
          }

          const results = scrub(
            await Promise.all(
              enabledAdapters(deps.desired()).map((a) => a.applyKey(ctx, payload.provider!, key)),
            ),
          );
          await deps.send(
            makeEnvelope('key.apply', { keyId: payload.keyId, results }, { hostId }),
          );
          return;
        }

        case 'key.revoke': {
          const payload = env.payload as { provider?: ProviderId; keyId?: string };
          if (!payload?.provider || !payload.keyId) return;
          const results = scrub(
            await Promise.all(
              enabledAdapters(deps.desired()).map((a) => a.removeKey(ctx, payload.provider!)),
            ),
          );
          await deps.send(
            makeEnvelope('key.apply', { keyId: payload.keyId, results }, { hostId }),
          );
          return;
        }

        case 'config.apply': {
          const desired = env.payload as DesiredState;
          deps.saveDesired(desired);

          const results: {
            field: string;
            status: 'applied' | 'failed' | 'rejected';
            error?: string;
          }[] = [];

          const adapters = enabledAdapters(desired);
          for (const adapter of adapters) {
            const agent = desired.agents.find((a) => a.id === adapter.id);
            if (agent?.defaultModel) {
              const result = await adapter.applyModel(ctx, agent.defaultModel);
              results.push({
                field: `model:${adapter.id}`,
                status: result.status,
                error: clean(result.error),
              });
            }
            if (deps.buildContext) {
              const result = await adapter.writeContext(ctx, deps.buildContext(desired));
              results.push({
                field: `context:${adapter.id}`,
                status: result.status,
                error: clean(result.error),
              });
            }
          }

          const observed = {
            os: process.platform,
            arch: process.arch,
            agents: [] as { id: string; installed: boolean; version?: string; path?: string }[],
            projects: [] as { name: string; path: string; exists: boolean }[],
          };
          for (const adapter of deps.adapters) {
            observed.agents.push(await adapter.detect(ctx));
          }

          await deps.send(makeEnvelope('config.report', { observed, results }, { hostId }));
          return;
        }

        case 'task.run': {
          const parsed = TaskRunPayload.safeParse(env.payload);
          if (parsed.success) deps.onTaskRun?.(parsed.data);
          return;
        }

        default:
          return;
      }
    } catch (err) {
      failed = true;
      throw err;
    } finally {
      // Advance dedupe only when the report send (or the work itself) succeeded,
      // so a failed delivery is retried rather than acked into silence.
      if (!failed) remember(env.id);
    }
  };
}
