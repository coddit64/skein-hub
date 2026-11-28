import { describe, it, expect, vi } from 'vitest';
import { runSetup } from '../src/commands/setup.js';
import type { AgentAdapter } from '../src/adapters/types.js';

function adapter(id: 'claude' | 'opencode' | 'pi', state: { installed: boolean }): AgentAdapter {
  return {
    id,
    detect: async () => ({
      id,
      installed: state.installed,
      version: state.installed ? '1.0.0' : undefined,
    }),
    applyKey: async () => ({ agent: id, status: 'applied' }),
    applyModel: async () => ({ agent: id, status: 'applied' }),
    removeKey: async () => ({ agent: id, status: 'applied' }),
    writeContext: async () => ({ agent: id, status: 'applied' }),
  } as AgentAdapter;
}

describe('setup agent installation', () => {
  it('installs a missing agent with the hub-configured command', async () => {
    const state = { installed: false };
    const runCommand = vi.fn(() => {
      state.installed = true;
      return 0;
    });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/host/toolchains')) {
        return Response.json({
          nodeBase: 'https://nodejs.org/dist/latest-v22.x',
          commands: { claude: 'install-claude', opencode: '', pi: '' },
        });
      }
      if (url.includes('/host/models')) {
        return Response.json({
          models: [{ provider: 'openrouter', modelId: 'm1', displayName: 'M1' }],
        });
      }
      if (init?.method === 'POST') return Response.json({ ok: true });
      return Response.json({}, { status: 404 });
    });
    const prompt = vi.fn(async () => ({
      claude_enabled: 'yes',
      claude_model: 'm1',
      project_path: '',
    }));

    const desired = await runSetup({
      homeDir: '/tmp/home',
      hostName: 'h1',
      hubUrl: 'http://hub',
      hostToken: 't',
      adapters: [adapter('claude', state), adapter('opencode', { installed: false }), adapter('pi', { installed: false })],
      prompt,
      installMissing: true,
      runCommand,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(runCommand).toHaveBeenCalledWith('install-claude');
    expect(desired.agents.find((agent) => agent.id === 'claude')).toMatchObject({ enabled: true });
  });

  it('asks before running an install command', async () => {
    const state = { installed: false };
    const runCommand = vi.fn(() => {
      state.installed = true;
      return 0;
    });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/host/toolchains')) {
        return Response.json({ nodeBase: 'x', commands: { claude: 'install-claude' } });
      }
      if (url.includes('/host/models')) return Response.json({ models: [] });
      if (init?.method === 'POST') return Response.json({ ok: true });
      return Response.json({}, { status: 404 });
    });
    const prompt = vi
      .fn()
      .mockResolvedValueOnce({ install_claude: 'no' })
      .mockResolvedValueOnce({ claude_enabled: 'no', project_path: '' });

    await runSetup({
      homeDir: '/tmp/home',
      hostName: 'h1',
      hubUrl: 'http://hub',
      hostToken: 't',
      adapters: [adapter('claude', state)],
      prompt,
      runCommand,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(runCommand).not.toHaveBeenCalled();
    expect(String(prompt.mock.calls[0][0][0].label)).toContain('install-claude');
  });
});
