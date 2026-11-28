import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEnvelope, type Envelope, type TaskRunPayload } from '@skein/shared';
import { createExecutor, type ExecutorIpc } from '../src/executor.js';

const ipc: ExecutorIpc = {
  path: '/tmp/skein-test.sock',
  registerTaskToken: () => {},
  unregisterTaskToken: () => {},
};

describe('executor path defense', () => {
  it('fails before spawning when cwd is outside the registered projects', async () => {
    const sent: Envelope[] = [];
    const desired = {
      agents: [{ id: 'claude' as const, enabled: true, defaultModel: null }],
      defaultAgent: null,
      defaultProject: null,
      projects: [{ name: 'app', path: '/srv/app' }],
      labels: {},
      maxPolicy: 'workspace' as const,
      delegationPolicy: 'auto' as const,
    };
    const executor = createExecutor({
      cfg: { hubUrl: 'http://x', hostId: 'h1', hostToken: 't', publicKey: 'p', privateKey: 's' },
      adapters: [],
      send: async (env) => {
        sent.push(env);
      },
      ipc,
      configDir: mkdtempSync(join(tmpdir(), 'cfg-')),
      desired: () => desired,
    });

    const payload: TaskRunPayload = {
      taskId: 't1',
      hostId: 'h1',
      agent: 'claude',
      projectId: null,
      cwd: '/etc',
      prompt: 'go',
      model: null,
      policy: 'workspace',
      timeoutS: 10,
      maxBudgetUsd: null,
      parentTaskId: null,
      depth: 0,
    };
    await executor.runTask(payload);
    expect(sent.find((e) => e.type === 'task.result')!.payload).toMatchObject({
      state: 'failed',
      error: 'cwd outside project roots',
    });
    expect(sent.some((e) => e.type === 'task.event')).toBe(false);
  });
});
