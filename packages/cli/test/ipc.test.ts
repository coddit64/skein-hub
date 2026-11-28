import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIpcServer } from '../src/ipc.js';

function sock(): string {
  return join(mkdtempSync(join(tmpdir(), 'sock-')), 's.sock');
}

describe('question IPC', () => {
  it('answers a question, including when the answer arrives first', async () => {
    const ipc = createIpcServer(sock(), { sendQuestion: async () => {} });
    await ipc.start();
    ipc.registerTaskToken('tok', 'task1');
    ipc.deliverAnswer('q1', 'yes');
    const answer = await ipc.ask({ token: 'tok', prompt: 'go?', timeoutMs: 1000, questionId: 'q1' });
    expect(answer).toBe('yes');
    await ipc.stop();
  });

  it('sends the question and waits for the answer', async () => {
    let ipc: ReturnType<typeof createIpcServer>;
    ipc = createIpcServer(sock(), {
      sendQuestion: async ({ questionId }) => {
        setTimeout(() => ipc.deliverAnswer(questionId, 'approved'), 20);
      },
    });
    await ipc.start();
    ipc.registerTaskToken('tok', 'task1');
    const answer = await ipc.ask({ token: 'tok', prompt: 'go?', timeoutMs: 1000 });
    expect(answer).toBe('approved');
    await ipc.stop();
  });

  it('rejects an unknown token', async () => {
    const ipc = createIpcServer(sock(), { sendQuestion: async () => {} });
    await ipc.start();
    await expect(ipc.ask({ token: 'nope', prompt: 'x', timeoutMs: 100 })).rejects.toThrow(/token/);
    await ipc.stop();
  });
});
