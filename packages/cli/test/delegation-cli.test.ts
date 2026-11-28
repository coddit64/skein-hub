import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIpcServer } from '../src/ipc.js';
import { runAsk, runFanout, runHosts } from '../src/commands/delegation.js';

async function server() {
  const path = join(mkdtempSync(join(tmpdir(), 'sock-')), 's.sock');
  const ipc = createIpcServer(path, {
    sendQuestion: async () => {},
    getHosts: () => [{ id: 'h2', name: 'server2', status: 'online', agents: ['pi'], labels: {} }],
    delegate: async ({ targetHost, prompt }) => ({
      state: 'succeeded',
      text: `${targetHost}:${prompt}`,
    }),
  });
  await ipc.start();
  ipc.registerTaskToken('tok', 't1');
  return { ipc, path };
}

describe('delegation commands', () => {
  it('asks a peer and returns its text', async () => {
    const { ipc, path } = await server();
    const text = await runAsk({
      env: { SKEIN_SOCKET: path, SKEIN_TASK_TOKEN: 'tok' } as NodeJS.ProcessEnv,
      targetHost: 'server2',
      agent: 'pi',
      project: '/srv/app',
      prompt: 'summarize',
      timeoutMs: 2000,
    });
    expect(text).toBe('server2:summarize');
    await ipc.stop();
  });

  it('lists hosts and fan-outs with labels', async () => {
    const { ipc, path } = await server();
    const env = { SKEIN_SOCKET: path, SKEIN_TASK_TOKEN: 'tok' } as NodeJS.ProcessEnv;
    expect(await runHosts({ env, json: true, timeoutMs: 2000 })).toContain('server2');

    const output = await runFanout({
      env,
      targets: 'server2:pi,server2:claude',
      project: '/srv/app',
      prompt: 'check',
      timeoutMs: 2000,
    });
    expect(output).toContain('server2 (pi)');
    expect(output).toContain('server2 (claude)');
    await ipc.stop();
  });
});
