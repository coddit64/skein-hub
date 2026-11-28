import { chmodSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { createServer, createConnection, type Server } from 'node:net';
import { createInterface } from 'node:readline';
import { dirname } from 'node:path';
import { newId } from '@skein/shared';

export type QuestionRequest = {
  questionId: string;
  token: string;
  taskId: string;
  prompt: string;
};

export type IpcDeps = {
  sendQuestion: (question: QuestionRequest) => Promise<void>;
  getHosts?: () => unknown[];
  delegate?: (input: {
    parentTaskId: string;
    targetHost: string;
    agent: string | null;
    project: string | null;
    prompt: string;
  }) => Promise<{ state: string; text: string }>;
};

export type IpcServer = {
  path: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  registerTaskToken(token: string, taskId: string): void;
  unregisterTaskToken(token: string): void;
  ask(q: { token: string; prompt: string; timeoutMs: number; questionId?: string }): Promise<string>;
  deliverAnswer(questionId: string, answer: string): void;
};

export function createIpcServer(socketPath: string, deps: IpcDeps): IpcServer {
  const tokens = new Map<string, string>();
  const answers = new Map<string, string>();
  const waiters = new Map<
    string,
    { resolve: (answer: string) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >();
  let server: Server | null = null;

  async function ask(q: {
    token: string;
    prompt: string;
    timeoutMs: number;
    questionId?: string;
  }): Promise<string> {
    const taskId = tokens.get(q.token);
    if (!taskId) throw new Error('unknown task token');

    const questionId = q.questionId ?? newId();
    const existing = answers.get(questionId);
    if (existing !== undefined) {
      answers.delete(questionId);
      return existing;
    }

    const promise = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(questionId);
        reject(new Error('question timed out'));
      }, q.timeoutMs);
      timer.unref();
      waiters.set(questionId, { resolve, reject, timer });
    });

    try {
      await deps.sendQuestion({ questionId, token: q.token, taskId, prompt: q.prompt });
    } catch (err) {
      const waiter = waiters.get(questionId);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiters.delete(questionId);
      }
      throw err;
    }
    return promise;
  }

  function deliverAnswer(questionId: string, answer: string): void {
    const waiter = waiters.get(questionId);
    if (!waiter) {
      answers.set(questionId, answer);
      while (answers.size > 1000) {
        const oldest = answers.keys().next().value;
        if (oldest === undefined) break;
        answers.delete(oldest);
      }
      return;
    }
    clearTimeout(waiter.timer);
    waiters.delete(questionId);
    waiter.resolve(answer);
  }

  function handleLine(socket: import('node:net').Socket, line: string): void {
    void (async () => {
      let request: Record<string, unknown>;
      try {
        request = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      try {
        if (request.op === 'ping') {
          socket.write(`${JSON.stringify({ ok: true })}\n`);
          return;
        }
        if (request.op === 'question') {
          const answer = await ask({
            token: String(request.token ?? ''),
            prompt: String(request.prompt ?? ''),
            timeoutMs: Number(request.timeoutMs ?? 30 * 60 * 1000),
            questionId:
              typeof request.questionId === 'string' ? request.questionId : undefined,
          });
          socket.write(`${JSON.stringify({ ok: true, answer })}\n`);
          return;
        }
        if (request.op === 'hosts' && deps.getHosts) {
          if (!tokens.has(String(request.token ?? ''))) throw new Error('unknown task token');
          socket.write(`${JSON.stringify({ ok: true, hosts: deps.getHosts() })}\n`);
          return;
        }
        if (request.op === 'delegate' && deps.delegate) {
          const parentTaskId = tokens.get(String(request.token ?? ''));
          if (!parentTaskId) throw new Error('unknown task token');
          const result = await deps.delegate({
            parentTaskId,
            targetHost: String(request.targetHost ?? ''),
            agent: typeof request.agent === 'string' ? request.agent : null,
            project: typeof request.project === 'string' ? request.project : null,
            prompt: String(request.prompt ?? ''),
          });
          socket.write(`${JSON.stringify({ ok: true, ...result })}\n`);
          return;
        }
        socket.write(`${JSON.stringify({ ok: false, error: 'unknown op' })}\n`);
      } catch (err) {
        socket.write(
          `${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })}\n`,
        );
      }
    })();
  }

  return {
    path: socketPath,

    async start() {
      mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 });
      if (existsSync(socketPath)) unlinkSync(socketPath);
      server = createServer((socket) => {
        socket.on('error', () => {});
        const lines = createInterface({ input: socket });
        lines.on('line', (line) => handleLine(socket, line));
      });
      await new Promise<void>((resolve, reject) => {
        server!.once('error', reject);
        server!.listen(socketPath, () => resolve());
      });
      chmodSync(socketPath, 0o600);
    },

    async stop() {
      for (const waiter of waiters.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('ipc stopped'));
      }
      waiters.clear();
      await new Promise<void>((resolve) => {
        if (!server) return resolve();
        server.close(() => resolve());
      });
      server = null;
      if (existsSync(socketPath)) unlinkSync(socketPath);
    },

    registerTaskToken(token, taskId) {
      tokens.set(token, taskId);
    },

    unregisterTaskToken(token) {
      tokens.delete(token);
    },

    ask,
    deliverAnswer,
  };
}

export function ipcRequest(
  socketPath: string,
  request: Record<string, unknown>,
  timeoutMs = 30_000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    let buffer = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('ipc timeout'));
    }, timeoutMs);
    timer.unref();

    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const index = buffer.indexOf('\n');
      if (index === -1) return;
      clearTimeout(timer);
      socket.end();
      try {
        resolve(JSON.parse(buffer.slice(0, index)) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
