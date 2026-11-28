import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { createConsolePrompt, runSetup } from '../src/commands/setup.js';
import type { AgentAdapter } from '../src/adapters/types.js';

const adapter: AgentAdapter = {
  id: 'claude',
  buildRunCommand: () => ({ cmd: 'true', args: [], env: {} }),
  parseRunLine: () => [],
  detect: async () => ({ id: 'claude', installed: true, version: '2.1.329', path: '/usr/bin/claude' }),
  applyKey: async () => ({ agent: 'claude', status: 'applied' }),
  applyModel: async () => ({ agent: 'claude', status: 'applied' }),
  removeKey: async () => ({ agent: 'claude', status: 'applied' }),
  writeContext: async () => ({ agent: 'claude', status: 'applied' }),
};

describe('setup wizard', () => {
  it('builds a desired state from scripted answers and posts it once', async () => {
    const calls: { url: string; body?: unknown }[] = [];
    const fetchMock = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/v1/host/toolchains')) {
        return Response.json({ nodeBase: 'https://nodejs.org/dist/latest-v22.x', commands: {} });
      }
      if (url.endsWith('/api/v1/host/models')) {
        return Response.json({
          models: [
            {
              provider: 'openrouter',
              modelId: 'anthropic/claude-opus-5-5',
              displayName: 'Opus',
            },
          ],
        });
      }
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return Response.json({ ok: true, desired: {} });
    };

    const state = await runSetup({
      homeDir: mkdtempSync(join(tmpdir(), 'home-')),
      hubUrl: 'http://hub',
      hostToken: 't',
      adapters: [adapter],
      fetchImpl: fetchMock as typeof fetch,
      prompt: async () => ({
        claude_enabled: 'yes',
        claude_model: 'anthropic/claude-opus-5-5',
        project_path: '/home/me/app',
      }),
    });

    expect(state.agents[0]).toMatchObject({ id: 'claude', enabled: true });
    expect(state.projects[0].path).toBe('/home/me/app');
    expect(calls.filter((c) => c.url.endsWith('/api/v1/host/setup'))).toHaveLength(1);
  });

  it('reads piped answers without dropping lines', async () => {
    const chunks: string[] = [];
    const output = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(String(chunk));
        callback();
      },
    });
    const prompt = createConsolePrompt(Readable.from('yes\n\n/home/me/app\n'), output);
    const answers = await prompt([
      { id: 'enabled', label: 'Enable?' },
      { id: 'model', label: 'Model', optional: true },
      { id: 'project', label: 'Project', optional: true },
    ]);
    expect(answers).toEqual({ enabled: 'yes', model: '', project: '/home/me/app' });
    expect(chunks.join('')).toContain('Enable?: ');
  });
});
