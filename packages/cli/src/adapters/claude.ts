import { unlinkSync } from 'node:fs';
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
import type {
  AdapterContext,
  AgentAdapter,
  CommandRunner,
  CompleteAgentAdapter,
  RunCommand,
  RunEvent,
  RunRequest,
} from './types.js';

const BASE_URLS: Record<ProviderId, string> = {
  openrouter: 'https://openrouter.ai/api',
  'opencode-go': 'https://opencode.ai/inference/go/anthropic',
  opencode: 'https://opencode.ai/inference/anthropic',
};

type Settings = { env?: Record<string, string>; [key: string]: unknown };
type ProviderKeys = Partial<Record<ProviderId, string>>;

function keysPath(ctx: AdapterContext): string {
  return join(ctx.homeDir, '.claude/skein-keys.json');
}

function readKeys(ctx: AdapterContext): ProviderKeys {
  const text = readTextOrNull(keysPath(ctx));
  if (text === null) return {};
  try {
    return JSON.parse(text) as ProviderKeys;
  } catch {
    return {};
  }
}

function writeKeys(ctx: AdapterContext, keys: ProviderKeys): void {
  safeWriteFile(keysPath(ctx), `${JSON.stringify(keys, null, 2)}\n`);
}

function baseUrlFor(provider: ProviderId): string {
  if (!Object.hasOwn(BASE_URLS, provider)) {
    throw new Error(`unsupported provider: ${String(provider)}`);
  }
  return BASE_URLS[provider];
}

function settingsPath(ctx: AdapterContext): string {
  return join(ctx.homeDir, '.claude/settings.json');
}

function contextPath(ctx: AdapterContext): string {
  return join(ctx.homeDir, '.claude/CLAUDE.md');
}

function readSettings(path: string): Settings {
  const text = readTextOrNull(path);
  if (text === null) return {};
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('settings.json is not an object; refusing to overwrite');
  }
  return parsed as Settings;
}

function writeSettings(path: string, settings: Settings): void {
  safeWriteFile(path, `${JSON.stringify(settings, null, 2)}\n`);
}

function result(fn: () => void): ApplyResult {
  try {
    fn();
    return { agent: 'claude', status: 'applied' };
  } catch (err) {
    return {
      agent: 'claude',
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const PERMISSION_MODE: Record<string, string> = {
  read_only: 'plan',
  workspace: 'acceptEdits',
  full: 'bypassPermissions',
};

export function createClaudeAdapter(runner: CommandRunner = defaultRunner): CompleteAgentAdapter {
  return {
    id: 'claude',

    buildRunCommand(ctx: AdapterContext, req: RunRequest): RunCommand {
      const cmd = findBinary(ctx.homeDir, 'claude') ?? 'claude';
      const args = ['-p', req.prompt, '--output-format', 'stream-json', '--verbose'];
      if (req.model) args.push('--model', req.model.modelId);
      args.push('--permission-mode', PERMISSION_MODE[req.policy] ?? 'acceptEdits');
      if (req.maxBudgetUsd != null) args.push('--max-budget-usd', String(req.maxBudgetUsd));
      let env: NodeJS.ProcessEnv = { ...process.env, ...req.env };
      // Multiple providers can be granted to one host. Claude Code gives its
      // settings file precedence over process env, so write a task-scoped
      // settings file selecting this task's provider and remove it shortly
      // after the run has started.
      if (req.model) {
        const key = readKeys(ctx)[req.model.provider];
        if (key) {
          const settings = {
            env: {
              ANTHROPIC_BASE_URL: baseUrlFor(req.model.provider),
              ANTHROPIC_AUTH_TOKEN: key,
              ANTHROPIC_API_KEY: '',
              ANTHROPIC_MODEL: req.model.modelId,
            },
          };
          const path = join(ctx.homeDir, '.claude', `skein-task-${req.taskId}.json`);
          safeWriteFile(path, `${JSON.stringify(settings, null, 2)}\n`);
          args.push('--settings', path);
          setTimeout(() => {
            try {
              unlinkSync(path);
            } catch {
              // already gone
            }
          }, 60_000).unref();
          env = {
            ...env,
            ANTHROPIC_BASE_URL: baseUrlFor(req.model.provider),
            ANTHROPIC_AUTH_TOKEN: key,
            ANTHROPIC_API_KEY: '',
            ANTHROPIC_MODEL: req.model.modelId,
          };
        }
      }
      return { cmd, args, env };
    },

    parseRunLine(line: string): RunEvent[] {
      let parsed: any;
      try {
        parsed = JSON.parse(line);
      } catch {
        return [];
      }
      if (!parsed || typeof parsed !== 'object') return [];

      if (parsed.type === 'assistant' && Array.isArray(parsed.message?.content)) {
        const events: RunEvent[] = [];
        for (const block of parsed.message.content) {
          if (!block || typeof block !== 'object') continue;
          if (block.type === 'text' && typeof block.text === 'string') {
            events.push({ type: 'text', data: { text: block.text } });
          } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
            events.push({ type: 'thinking', data: { text: block.thinking } });
          } else if (block.type === 'tool_use') {
            events.push({
              type: 'tool_call',
              data: { name: block.name, input: block.input },
            });
          }
        }
        return events;
      }

      if (parsed.type === 'user' && Array.isArray(parsed.message?.content)) {
        return parsed.message.content
          .filter((block: any) => block?.type === 'tool_result')
          .map((block: any) => ({ type: 'tool_result' as const, data: { content: block.content } }));
      }

      if (parsed.type === 'result') {
        const events: RunEvent[] = [
          { type: 'text', data: { text: String(parsed.result ?? '') }, final: true },
        ];
        const input = Number(parsed.usage?.input_tokens ?? parsed.usage?.inputTokens ?? 0);
        const output = Number(parsed.usage?.output_tokens ?? parsed.usage?.outputTokens ?? 0);
        const cost = Number(parsed.total_cost_usd ?? parsed.totalCostUsd ?? 0);
        if (input || output || cost) {
          events.push({
            type: 'usage',
            data: { inputTokens: input, outputTokens: output, costUsd: cost },
          });
        }
        return events;
      }

      return [];
    },

    async detect(ctx: AdapterContext): Promise<DetectedAgent> {
      const path = findBinary(ctx.homeDir, 'claude');
      const { code, stdout } = await runner.run(path ?? 'claude', ['--version']);
      const version = stdout.match(/\d+\.\d+\.\d+/)?.[0];
      return { id: 'claude', installed: code === 0, version, path: path ?? undefined };
    },

    async applyKey(ctx, provider, key) {
      return result(() => {
        const keys = readKeys(ctx);
        keys[provider] = key;
        writeKeys(ctx, keys);
        const baseUrl = baseUrlFor(provider);
        const path = settingsPath(ctx);
        const settings = readSettings(path);
        settings.env = {
          ...(settings.env ?? {}),
          ANTHROPIC_BASE_URL: baseUrl,
          ANTHROPIC_AUTH_TOKEN: key,
          ANTHROPIC_API_KEY: '',
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        };
        writeSettings(path, settings);
      });
    },

    async applyModel(ctx, model: ModelRef) {
      return result(() => {
        const path = settingsPath(ctx);
        const settings = readSettings(path);
        settings.env = { ...(settings.env ?? {}), ANTHROPIC_MODEL: model.modelId };
        writeSettings(path, settings);
      });
    },

    async removeKey(ctx, provider) {
      return result(() => {
        const keys = readKeys(ctx);
        delete keys[provider];
        writeKeys(ctx, keys);
        const expected = baseUrlFor(provider);
        const path = settingsPath(ctx);
        const text = readTextOrNull(path);
        if (text === null) return;
        const settings = readSettings(path);
        if (!settings.env) return;
        if (settings.env.ANTHROPIC_BASE_URL !== expected) return;
        delete settings.env.ANTHROPIC_BASE_URL;
        delete settings.env.ANTHROPIC_AUTH_TOKEN;
        delete settings.env.ANTHROPIC_API_KEY;
        delete settings.env.ANTHROPIC_MODEL;
        writeSettings(path, settings);
      });
    },

    async writeContext(ctx, block) {
      return result(() => {
        const path = contextPath(ctx);
        const existing = readTextOrNull(path) ?? '';
        safeWriteFile(path, replaceManagedBlock(existing, block));
      });
    },

    async mcpStatus(ctx, names: string[]) {
      const cmd = findBinary(ctx.homeDir, 'claude') ?? 'claude';
      const { code, stdout, stderr } = await runner.run(cmd, ['mcp', 'list']);
      const output = `${stdout}\n${stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
      return names.map((name) => {
        const line = output.split('\n').find((entry) => entry.includes(name));
        if (!line) return { name, health: 'unknown' as const };
        if (/Connected|✓/i.test(line)) return { name, health: 'connected' as const };
        if (/Failed|✘|error/i.test(line)) return { name, health: 'failed' as const, error: line.trim() };
        return { name, health: code === 0 ? ('unknown' as const) : ('failed' as const) };
      });
    },

    async applySkills(ctx, skills: SkillPack[]) {
      return result(() => writeSkillPacks(join(ctx.homeDir, '.claude/skills'), skills));
    },

    async applyMcp(ctx, servers: McpResolvedServer[]) {
      return result(() => {
        const path = join(ctx.homeDir, '.claude.json');
        const text = readTextOrNull(path);
        let data: Record<string, unknown> = {};
        if (text !== null) {
          const parsed = JSON.parse(text) as unknown;
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('.claude.json is not an object; refusing to overwrite');
          }
          data = parsed as Record<string, unknown>;
        }
        const existing =
          data.mcpServers && typeof data.mcpServers === 'object' && !Array.isArray(data.mcpServers)
            ? (data.mcpServers as Record<string, unknown>)
            : {};
        for (const name of Object.keys(existing)) {
          if (name.startsWith('skein-')) delete existing[name];
        }
        for (const server of servers) {
          const name = `skein-${server.id}`;
          existing[name] =
            server.transport === 'stdio'
              ? {
                  type: 'stdio',
                  command: server.command,
                  args: server.args,
                  env: server.env,
                }
              : { type: 'http', url: server.url, headers: server.headers };
        }
        data.mcpServers = existing;
        writeSettings(path, data as Settings);
      });
    },
  };
}
