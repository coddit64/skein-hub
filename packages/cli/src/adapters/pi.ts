import { join } from 'node:path';
import type {
  ApplyResult,
  DetectedAgent,
  McpResolvedServer,
  ModelRef,
  ProviderId,
  SkillPack,
} from '@skein/shared';
import { findBinary } from './bins.js';
import { readTextOrNull, safeWriteFile } from './fs-safe.js';
import { replaceManagedBlock } from './managed.js';
import { defaultRunner } from './runner.js';
import { writeSkillPacks } from './skills.js';
import { OPENCODE_GO_CATALOG } from '@skein/shared';
import type {
  AdapterContext,
  CommandRunner,
  CompleteAgentAdapter,
  RunCommand,
  RunEvent,
  RunRequest,
} from './types.js';

const PROVIDER_IDS: Record<ProviderId, string> = {
  openrouter: 'openrouter',
  'opencode-go': 'opencode-go',
  opencode: 'opencode',
};

const OPENCODE_BASE_URL = 'https://opencode.ai/inference/openai/v1';

type Auth = Record<string, { type: string; key: string }>;
type Settings = { defaultProvider?: string; defaultModel?: string; [key: string]: unknown };
type Models = {
  providers?: Record<
    string,
    { baseUrl?: string; api?: string; apiKey?: string; models?: { id: string }[] }
  >;
};

function agentDir(ctx: AdapterContext): string {
  return join(ctx.homeDir, '.pi/agent');
}

function writeGoCatalog(ctx: AdapterContext): void {
  const path = join(agentDir(ctx), 'models-store.json');
  const text = readTextOrNull(path);
  let store: Record<string, unknown> = {};
  if (text !== null) {
    try {
      store = JSON.parse(text) as Record<string, unknown>;
    } catch {
      store = {};
    }
  }
  store['opencode-go'] = OPENCODE_GO_CATALOG;
  writeJson(path, store);
  // Older builds wrote a custom provider with no model metadata; it would
  // shadow the catalog and make Go requests hang.
  const legacyPath = join(agentDir(ctx), 'models.json');
  const legacy = readTextOrNull(legacyPath);
  if (legacy !== null) {
    try {
      const models = JSON.parse(legacy) as Models;
      if (models.providers?.['opencode-go']) {
        delete models.providers['opencode-go'];
        writeJson(legacyPath, models);
      }
    } catch {
      // leave a malformed file alone
    }
  }
}

function readJson<T>(path: string, fallback: T): T {
  const text = readTextOrNull(path);
  if (text === null) return fallback;
  return JSON.parse(text) as T;
}

function writeJson(path: string, value: unknown): void {
  safeWriteFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function result(fn: () => void): ApplyResult {
  try {
    fn();
    return { agent: 'pi', status: 'applied' };
  } catch (err) {
    return { agent: 'pi', status: 'failed', error: err instanceof Error ? err.message : String(err) };
  }
}

export function createPiAdapter(runner: CommandRunner = defaultRunner): CompleteAgentAdapter {
  return {
    id: 'pi',

    buildRunCommand(ctx: AdapterContext, req: RunRequest): RunCommand {
      const cmd = findBinary(ctx.homeDir, 'pi') ?? 'pi';
      // Pi 1.6's JSON mode currently stalls for these models; text mode is
      // stable and still streams the assistant's final output.
      const args = ['-p', req.prompt, '--mode', 'text'];
      if (req.model) {
        const provider = PROVIDER_IDS[req.model.provider];
        const thinking =
          req.model.provider === 'opencode-go' &&
          ['deepseek-v4.1-flash', 'deepseek-v4-pro'].includes(req.model.modelId)
            ? ':low'
            : '';
        args.push('--model', `${provider}/${req.model.modelId}${thinking}`);
      }
      // Fail closed: pi documents no per-run deny mode. Until a task-scoped
      // permission config is verified (Appendix A), only `full` runs unattended.
      if (req.policy !== 'full') {
        throw new Error(
          'pi cannot enforce read_only/workspace headlessly; use full policy or another agent',
        );
      }
      return { cmd, args, env: { ...process.env, ...req.env } };
    },

    parseRunLine(line: string): RunEvent[] {
      // Text mode carries only the assistant's output. Never reinterpret a
      // model-generated line as a protocol event (it could forge a final
      // result), even if it looks like JSON.
      if (!line.trim()) return [];
      return [{ type: 'text', data: { text: `${line}\n` } }];
    },

    async detect(ctx: AdapterContext): Promise<DetectedAgent> {
      const path = findBinary(ctx.homeDir, 'pi');
      const { code, stdout } = await runner.run(path ?? 'pi', ['--version']);
      const version = stdout.match(/\d+\.\d+\.\d+/)?.[0];
      return { id: 'pi', installed: code === 0, version, path: path ?? undefined };
    },

    async applyKey(ctx, provider, key) {
      return result(() => {
        const dir = agentDir(ctx);
        const providerId = PROVIDER_IDS[provider];
        const authPath = join(dir, 'auth.json');
        const auth = readJson<Auth>(authPath, {});
        auth[providerId] = { type: 'api_key', key };
        if (provider === 'opencode-go') {
          writeJson(authPath, auth);
          writeGoCatalog(ctx);
          return;
        }
        writeJson(authPath, auth);
      });
    },

    async applyModel(ctx, model: ModelRef) {
      return result(() => {
        const dir = agentDir(ctx);
        const providerId = PROVIDER_IDS[model.provider];
        const settingsPath = join(dir, 'settings.json');
        const settings = readJson<Settings>(settingsPath, {});
        settings.defaultProvider = providerId;
        settings.defaultModel = model.modelId;
        writeJson(settingsPath, settings);
        if (model.provider === 'opencode-go') writeGoCatalog(ctx);
      });
    },

    async removeKey(ctx, provider) {
      return result(() => {
        const dir = agentDir(ctx);
        const providerId = PROVIDER_IDS[provider];
        const authPath = join(dir, 'auth.json');
        if (readTextOrNull(authPath) !== null) {
          const auth = readJson<Auth>(authPath, {});
          delete auth[providerId];
          writeJson(authPath, auth);
        }
      });
    },

    async writeContext(ctx, block) {
      return result(() => {
        const path = join(agentDir(ctx), 'AGENTS.md');
        const existing = readTextOrNull(path) ?? '';
        safeWriteFile(path, replaceManagedBlock(existing, block));
      });
    },

    async mcpStatus(ctx, names: string[]) {
      const cmd = findBinary(ctx.homeDir, 'pi') ?? 'pi';
      const { stdout } = await runner.run(cmd, ['mcp', 'list', '--json']);
      try {
        const parsed = JSON.parse(stdout) as {
          servers?: { name: string; state?: string; error?: string }[];
        };
        return names.map((name) => {
          const row = parsed.servers?.find((entry) => entry.name === name);
          if (!row) return { name, health: 'unknown' as const };
          if (row.state === 'connected') return { name, health: 'connected' as const };
          return {
            name,
            health: 'failed' as const,
            error: row.error ?? row.state ?? 'not connected',
          };
        });
      } catch {
        return names.map((name) => ({ name, health: 'unknown' as const }));
      }
    },

    async applySkills(ctx, skills: SkillPack[]) {
      return result(() => writeSkillPacks(join(agentDir(ctx), 'skills'), skills));
    },

    async applyMcp(ctx, servers: McpResolvedServer[]) {
      return result(() => {
        const path = join(agentDir(ctx), 'mcp.json');
        const data = readJson<{ mcpServers?: Record<string, unknown> }>(path, {});
        const existing = data.mcpServers ?? {};
        for (const name of Object.keys(existing)) {
          if (name.startsWith('skein-')) delete existing[name];
        }
        for (const server of servers) {
          const name = `skein-${server.id}`;
          existing[name] =
            server.transport === 'stdio'
              ? {
                  command: server.command,
                  args: server.args,
                  ...(server.cwd ? { cwd: server.cwd } : {}),
                  env: server.env,
                }
              : { url: server.url, headers: server.headers };
        }
        data.mcpServers = existing;
        writeJson(path, data);
      });
    },
  };
}
