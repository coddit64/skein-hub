import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEnvelope } from '@skein/shared';
import { createApplyHandler } from '../src/apply.js';
import type { AgentAdapter } from '../src/adapters/types.js';
import type { DaemonConfig } from '../src/config.js';

function adapter(state: { installed: boolean }): AgentAdapter {
  return {
    id: 'claude',
    detect: async () => ({ id: 'claude', installed: state.installed, version: '1.0.0' }),
    applyKey: async () => ({ agent: 'claude', status: 'applied' }),
    applyModel: async () => ({ agent: 'claude', status: 'applied' }),
    removeKey: async () => ({ agent: 'claude', status: 'applied' }),
    writeContext: async () => ({ agent: 'claude', status: 'applied' }),
  } as AgentAdapter;
}

describe('tool.install handling', () => {
  it('runs the command, reports the result, and refreshes detection', async () => {
    const state = { installed: false };
    const sent: { type: string; payload: unknown }[] = [];
    const runCommand = vi.fn(() => {
      state.installed = true;
      return { code: 0, output: 'installed' };
    });
    const handler = createApplyHandler({
      cfg: { hostId: 'h1', hostName: 'server1' } as DaemonConfig,
      adapters: [adapter(state)],
      desired: () => null,
      saveDesired: () => {},
      send: async (env) => {
        sent.push({ type: env.type, payload: env.payload });
      },
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
      runCommand,
    });

    await handler(
      makeEnvelope('tool.install', { agent: 'claude', command: 'install-claude' }, { hostId: 'h1' }),
    );

    expect(runCommand).toHaveBeenCalledWith('install-claude');
    expect(sent.find((env) => env.type === 'tool.install.result')?.payload).toMatchObject({
      agent: 'claude',
      ok: true,
    });
    const report = sent.find((env) => env.type === 'config.report')?.payload as {
      observed: { agents: { installed: boolean }[] };
    };
    expect(report.observed.agents[0].installed).toBe(true);
  });
});

describe('host.update handling', () => {
  it('updates on the requested ring, reports the result and restarts', async () => {
    const sent: { type: string; payload: unknown }[] = [];
    const update = vi.fn(async () => ({
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      updated: true,
      restarted: false,
    }));
    const restart = vi.fn();
    const handler = createApplyHandler({
      cfg: { hostId: 'h1' } as DaemonConfig,
      adapters: [],
      desired: () => null,
      saveDesired: () => {},
      send: async (env) => {
        sent.push({ type: env.type, payload: env.payload });
      },
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
      update,
      restart,
    });

    await handler(
      makeEnvelope('host.update', { ring: 'beta', restart: true }, { hostId: 'h1' }),
    );

    expect(update).toHaveBeenCalledWith({ ring: 'beta' });
    expect(sent.find((env) => env.type === 'host.update.result')?.payload).toMatchObject({
      ok: true,
      updated: true,
      from: '0.1.0',
      to: '0.2.0',
    });
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('reports a failed update without restarting', async () => {
    const sent: { type: string; payload: unknown }[] = [];
    const restart = vi.fn();
    const handler = createApplyHandler({
      cfg: { hostId: 'h1' } as DaemonConfig,
      adapters: [],
      desired: () => null,
      saveDesired: () => {},
      send: async (env) => {
        sent.push({ type: env.type, payload: env.payload });
      },
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
      update: async () => {
        throw new Error('checksum verification failed');
      },
      restart,
    });

    await handler(
      makeEnvelope('host.update', { ring: 'stable', restart: true }, { hostId: 'h1' }),
    );

    expect(sent.find((env) => env.type === 'host.update.result')?.payload).toMatchObject({
      ok: false,
      error: 'Error: checksum verification failed',
    });
    expect(restart).not.toHaveBeenCalled();
  });
});
