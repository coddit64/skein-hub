import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIpcServer } from '../src/ipc.js';
import { runAskUser } from '../src/commands/ask-user.js';

describe('ask-user', () => {
  it('asks through the socket and prints the answer', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sock-')), 's.sock');
    let ipc: ReturnType<typeof createIpcServer>;
    ipc = createIpcServer(path, {
      sendQuestion: async ({ questionId }) => {
        setTimeout(() => ipc.deliverAnswer(questionId, 'proceed'), 20);
      },
    });
    await ipc.start();
    ipc.registerTaskToken('tok', 'task1');

    const answer = await runAskUser({
      env: { SKEIN_SOCKET: path, SKEIN_TASK_TOKEN: 'tok' } as NodeJS.ProcessEnv,
      argv: ['Proceed?'],
      timeoutMs: 2000,
    });
    expect(answer).toBe('proceed');
    await ipc.stop();
  });

  it('refuses outside a task', async () => {
    await expect(
      runAskUser({ env: {} as NodeJS.ProcessEnv, argv: ['x'], timeoutMs: 100 }),
    ).rejects.toThrow(/task/);
  });
});
