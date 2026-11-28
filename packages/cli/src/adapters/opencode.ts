import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ApplyResult,
  DetectedAgent,
  McpResolvedServer,
  ModelRef,
  ProviderId,
  SkillPack,
} from '@skein/shared';
import { applyEdits, modify, parse } from 'jsonc-parser';
import { findBinary } from './bins.js';
import { safeWriteFile } from './fs-safe.js';
import { replaceManagedBlock } from './managed.js';
import { defaultRunner } from './runner.js';
import { writeSkillPacks } from './skills.js';
import type {
  AdapterContext,
  CommandRunner,
  CompleteAgentAdapter,
  RunCommand,
  RunEvent,
  RunRequest,
} from './types.js';

/** Credentials stay under the provider that the key was issued for. */
const AUTH_PROVIDER_IDS: Record<ProviderId, string> = {
  openrouter: 'openrouter',
  'opencode-go': 'opencode-go',
  opencode: 'opencode',
};

/** Pass the selected provider/model through; the host chooses a supported one. */
const RUN_PROVIDER_IDS: Record<ProviderId, string> = {
  openrouter: 'openrouter',
  'opencode-go': 'opencode-go',
  opencode: 'opencode',
};

function modelIdFor(model: ModelRef): string {
  return `${RUN_PROVIDER_IDS[model.provider]}/${model.modelId}`;
}

function configBase(ctx: AdapterContext): string {
  return join(ctx.configHome ?? join(ctx.homeDir, '.config'), 'opencode');
}

function configPath(ctx: AdapterContext): string {
  const dir = configBase(ctx);
  const jsonc = join(dir, 'opencode.jsonc');
  if (existsSync(jsonc)) return jsonc;
  const json = join(dir, 'opencode.json');
  if (existsSync(json)) return json;
  return json;
}

function contextPath(ctx: AdapterContext): string {
  return join(configBase(ctx), 'AGENTS.md');
}

type AuthFile = Record<string, { type: string; key: string }>;

function authPath(ctx: AdapterContext): string {
  const data = process.env.XDG_DATA_HOME ?? join(ctx.homeDir, '.local/share');
  return join(data, 'opencode/auth.json');
}

function readAuth(ctx: AdapterContext): AuthFile {
  const path = authPath(ctx);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as AuthFile;
  } catch {
    return {};
  }
}

function writeAuth(ctx: AdapterContext, auth: AuthFile): void {
  safeWriteFile(authPath(ctx), `${JSON.stringify(auth, null, 2)}\n`);
}

/** Remove any credential/config remnants for the given provider slots. */
function purgeProviderConfig(ctx: AdapterContext, providerIds: string[]): void {
  const path = configPath(ctx);
  if (!existsSync(path)) return;
  let text = readFileSync(path, 'utf8');
  for (const id of providerIds) {
    if (!text.includes(id)) continue;
    try {
      text = setValue(text, ['providers', id, 'settings', 'apiKey'], undefined);
    } catch {
      // a non-JSONC config is not ours to rewrite
    }
  }
  write(path, text);
}

function readText(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '{}\n';
}

function setValue(text: string, path: (string | number)[], value: unknown): string {
  const edits = modify(text, path, value, {
    formattingOptions: { insertSpaces: true, tabSize: 2 },
  });
  return applyEdits(text, edits);
}

function write(path: string, text: string): void {
  safeWriteFile(path, text);
}

function result(fn: () => void): ApplyResult {
  try {
    fn();
    return { agent: 'opencode', status: 'applied' };
  } catch (err) {
    return { agent: 'opencode', status: 'failed', error: err instanceof Error ? err.message : String(err) };
  }
}

export function createOpenCodeAdapter(runner: CommandRunner = defaultRunner): CompleteAgentAdapter {
  return {
    id: 'opencode',

    buildRunCommand(ctx: AdapterContext, req: RunRequest): RunCommand {
      const cmd = findBinary(ctx.homeDir, 'opencode') ?? 'opencode';
      // OpenCode's JSON mode stalls in 1.19; default text output is stable.
      const args = ['run', req.prompt];
      if (req.model) {
        args.push('--model', modelIdFor(req.model));
      }
      // Fail closed: opencode documents no per-run deny mode. Until a
      // task-scoped permission config is verified (Appendix A), only `full`
      // is safe to run unattended.
      if (req.policy !== 'full') {
        throw new Error(
          'opencode cannot enforce read_only/workspace headlessly; use full policy or another agent',
        );
      }
      args.push('--auto');
      return { cmd, args, env: { ...process.env, ...req.env } };
    },

    parseRunLine(line: string): RunEvent[] {
      // Text mode carries assistant output only. Never reinterpret it as a
      // protocol event, even when the line looks like JSON.
      if (!line.trim()) return [];
      return [{ type: 'text', data: { text: `${line}\n` } }];
    },

    async detect(ctx: AdapterContext): Promise<DetectedAgent> {
      const path = findBinary(ctx.homeDir, 'opencode');
      const { code, stdout } = await runner.run(path ?? 'opencode', ['--version']);
      const version = stdout.match(/\d+\.\d+\.\d+/)?.[0];
      return { id: 'opencode', installed: code === 0, version, path: path ?? undefined };
    },

    async applyKey(ctx, provider, key) {
      const legacy = result(() => {
        const providerId = AUTH_PROVIDER_IDS[provider];
        const auth = readAuth(ctx);
        auth[providerId] = { type: 'api', key };
        writeAuth(ctx, auth);
        purgeProviderConfig(ctx, [providerId]);
      });
      if (legacy.status !== 'applied' || provider !== 'openrouter') return legacy;

      // OpenCode 2.4.2 ignores auth.json and stores credentials in SQLite.
      // Import the OpenRouter key through its non-interactive auth command.
      const cmd = findBinary(ctx.homeDir, 'opencode');
      if (!cmd) return legacy;
      const path = join(
        ctx.configHome ?? join(ctx.homeDir, '.config'),
        'opencode',
        `.skein-auth-import-${process.pid}-${Date.now()}.json`,
      );
      try {
        safeWriteFile(
          path,
          `${JSON.stringify([
            {
              id: 'skein-openrouter',
              integrationID: 'openrouter',
              label: 'OpenRouter (Skein)',
              value: { type: 'key', key },
              active: true,
            },
          ])}\n`,
        );
        const res = await runner.run(cmd, ['auth', 'import', path]);
        if (res.code !== 0) {
          return {
            agent: 'opencode',
            status: 'failed',
            error: (res.stderr || 'could not import OpenRouter credential').slice(0, 200),
          };
        }
        return legacy;
      } catch (err) {
        return {
          agent: 'opencode',
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        try {
          unlinkSync(path);
        } catch {
          // already removed
        }
      }
    },

    async applyModel(ctx, model: ModelRef) {
      return result(() => {
        const path = configPath(ctx);
        const text = setValue(readText(path), ['model'], modelIdFor(model));
        write(path, text);
      });
    },

    async removeKey(ctx, provider) {
      const legacy = result(() => {
        const providerId = AUTH_PROVIDER_IDS[provider];
        const auth = readAuth(ctx);
        delete auth[providerId];
        writeAuth(ctx, auth);
        purgeProviderConfig(ctx, [providerId]);
      });
      if (legacy.status !== 'applied' || provider !== 'openrouter') return legacy;

      const cmd = findBinary(ctx.homeDir, 'opencode');
      if (!cmd) return legacy;
      try {
        const res = await runner.run(cmd, [
          'auth',
          'logout',
          'openrouter',
          'skein-openrouter',
        ]);
        if (res.code !== 0) {
          return {
            agent: 'opencode',
            status: 'failed',
            error: (res.stderr || 'could not remove OpenRouter credential').slice(0, 200),
          };
        }
        return legacy;
      } catch (err) {
        return {
          agent: 'opencode',
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async writeContext(ctx, block) {
      return result(() => {
        const path = contextPath(ctx);
        const existing = existsSync(path) ? readFileSync(path, 'utf8') : '';
        write(path, replaceManagedBlock(existing, block));
      });
    },

    async mcpStatus(ctx, names: string[]) {
      const cmd = findBinary(ctx.homeDir, 'opencode') ?? 'opencode';
      const { code, stdout, stderr } = await runner.run(cmd, ['mcp', 'list']);
      const output = `${stdout}\n${stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
      return names.map((name) => {
        const line = output.split('\n').find((entry) => entry.includes(name));
        if (!line) return { name, health: 'unknown' as const };
        if (/connected|✓/i.test(line)) return { name, health: 'connected' as const };
        if (/failed|error|✗/i.test(line)) return { name, health: 'failed' as const, error: line.trim() };
        return { name, health: code === 0 ? ('unknown' as const) : ('failed' as const) };
      });
    },

    async applySkills(ctx, skills: SkillPack[]) {
      return result(() => writeSkillPacks(join(configBase(ctx), 'skills'), skills));
    },

    async applyMcp(ctx, servers: McpResolvedServer[]) {
      return result(() => {
        const path = configPath(ctx);
        let text = readText(path);
        const parsed = parse(text) as { mcp?: Record<string, unknown> } | undefined;
        for (const name of Object.keys(parsed?.mcp ?? {})) {
          if (name.startsWith('skein-')) {
            text = setValue(text, ['mcp', name], undefined);
          }
        }
        for (const server of servers) {
          const name = `skein-${server.id}`;
          const value =
            server.transport === 'stdio'
              ? {
                  type: 'local',
                  command: [server.command, ...server.args],
                  environment: server.env,
                }
              : { type: 'remote', url: server.url, headers: server.headers };
          text = setValue(text, ['mcp', name], value);
        }
        write(path, text.endsWith('\n') ? text : `${text}\n`);
      });
    },
  };
}
