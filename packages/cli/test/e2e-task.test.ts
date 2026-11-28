import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  QuestionAnswerPayload,
  TaskRunPayload,
  generateHostKeypair,
  makeEnvelope,
  type Envelope,
} from '@skein/shared';
import { buildApp } from '@skein/hub/src/app.js';
import { createApplyHandler } from '../src/apply.js';
import { createExecutor } from '../src/executor.js';
import { createIpcServer } from '../src/ipc.js';
import { createTransport } from '../src/transport/index.js';
import type { AgentAdapter, AdapterContext, RunRequest } from '../src/adapters/types.js';
import type { DaemonConfig } from '../src/config.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

function fixtureAgent(script: string): AgentAdapter {
  return {
    id: 'claude',
    buildRunCommand: (_ctx: AdapterContext, req: RunRequest) => ({
      cmd: process.execPath,
      args: [join(FIXTURES, script)],
      env: { ...process.env, ...req.env },
    }),
    parseRunLine: (line: string) => {
      const parsed = JSON.parse(line) as { text?: string; final?: boolean };
      return parsed.text
        ? [{ type: 'text' as const, data: { text: parsed.text }, final: parsed.final }]
        : [];
    },
  } as unknown as AgentAdapter;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await sleep(50);
  }
}

async function harness(script: string) {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  const hubUrl = `http://127.0.0.1:${port}`;

  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  const cookie = login.headers['set-cookie'] as string;

  const codeRes = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/join-codes',
    headers: { cookie },
  });
  const { code } = codeRes.json();

  const { publicKey, privateKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId, token } = joined.json();

  const repo = mkdtempSync(join(tmpdir(), 'repo-'));
  const project = await app.inject({
    method: 'POST',
    url: `/api/v1/hosts/${hostId}/projects`,
    headers: { cookie },
    payload: { name: 'app', path: repo },
  });
  const { id: projectId } = project.json();

  const configDir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const cfg: DaemonConfig = { hubUrl, hostId, hostName: 'server1', hostToken: token, publicKey, privateKey };
  const desired = {
    agents: [{ id: 'claude' as const, enabled: true, defaultModel: null }],
    defaultAgent: 'claude' as const,
    defaultProject: 'app',
    projects: [{ name: 'app', path: repo }],
    labels: {},
    maxPolicy: 'workspace' as const,
    delegationPolicy: 'auto' as const,
  };

  let ipc: ReturnType<typeof createIpcServer>;
  let executor: ReturnType<typeof createExecutor>;
  let handler: ReturnType<typeof createApplyHandler>;
  const transport = createTransport(cfg, {
    configDir,
    pollOnly: true,
    pollTimeoutMs: 1000,
    onMessage: async (env: Envelope) => {
      if (env.type === 'task.run') {
        const parsed = TaskRunPayload.safeParse(env.payload);
        // Do not await: the task may block on a question, and the transport
        // must stay free to deliver its answer.
        if (parsed.success) void executor.runTask(parsed.data);
        return;
      }
      if (env.type === 'task.cancel') {
        const taskId = (env.payload as { taskId?: string } | null)?.taskId;
        if (taskId) executor.cancel(taskId);
        return;
      }
      if (env.type === 'question.answer') {
        const parsed = QuestionAnswerPayload.safeParse(env.payload);
        if (parsed.success) ipc.deliverAnswer(parsed.data.questionId, parsed.data.answer);
        return;
      }
      await handler(env);
    },
  });

  ipc = createIpcServer(join(configDir, 'skein.sock'), {
    sendQuestion: async ({ taskId, questionId, prompt }) => {
      await transport.send(
        makeEnvelope('task.question', { taskId, questionId, prompt }, { hostId }),
      );
    },
  });
  executor = createExecutor({
    cfg,
    adapters: [fixtureAgent(script)],
    send: (env) => transport.send(env),
    ipc,
    configDir,
    desired: () => desired,
  });
  handler = createApplyHandler({
    cfg,
    adapters: [],
    desired: () => desired,
    saveDesired: () => {},
    send: (env) => transport.send(env),
    stateDir: configDir,
  });

  await ipc.start();
  await transport.start();

  return {
    app,
    cookie,
    hostId,
    projectId,
    async stop() {
      await executor.drain();
      await transport.stop();
      await ipc.stop();
      await app.close();
    },
  };
}

describe('e2e task', () => {
  it('runs a task through the real channel', async () => {
    const env = await harness('agent-echo.mjs');
    try {
      const res = await env.app.inject({
        method: 'POST',
        url: '/api/v1/tasks',
        headers: { cookie: env.cookie },
        payload: { hostId: env.hostId, agent: 'claude', projectId: env.projectId, prompt: 'go' },
      });
      const taskId = res.json().taskId as string;
      const done = await waitFor(() => {
        const row = env.app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(taskId) as {
          state: string;
        };
        return row.state === 'succeeded' ? row : null;
      });
      expect(done.state).toBe('succeeded');
      const types = (
        env.app.sqlite
          .prepare('SELECT type FROM task_events WHERE task_id = ? ORDER BY seq')
          .all(taskId) as { type: string }[]
      ).map((r) => r.type);
      expect(types).toEqual(expect.arrayContaining(['run.started', 'text.delta', 'run.finished']));
    } finally {
      await env.stop();
    }
  });

  it('asks the human and resumes with the answer', async () => {
    const env = await harness('agent-ask.mjs');
    try {
      const res = await env.app.inject({
        method: 'POST',
        url: '/api/v1/tasks',
        headers: { cookie: env.cookie },
        payload: { hostId: env.hostId, agent: 'claude', projectId: env.projectId, prompt: 'ask' },
      });
      const taskId = res.json().taskId as string;

      const question = await waitFor(() => {
        const row = env.app.sqlite
          .prepare("SELECT id FROM questions WHERE task_id = ? AND status = 'pending'")
          .get(taskId) as { id: string } | undefined;
        return row ?? null;
      });

      await env.app.inject({
        method: 'POST',
        url: `/api/v1/questions/${question.id}/answer`,
        headers: { cookie: env.cookie },
        payload: { answer: 'yes' },
      });

      const done = await waitFor(() => {
        const row = env.app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(taskId) as {
          state: string;
        };
        return row.state === 'succeeded' ? row : null;
      });
      expect(done.state).toBe('succeeded');
      const final = env.app.sqlite
        .prepare("SELECT payload FROM task_events WHERE task_id = ? AND type = 'text.final'")
        .get(taskId) as { payload: string };
      expect(JSON.parse(final.payload).text).toBe('yes');
    } finally {
      await env.stop();
    }
  });
});
