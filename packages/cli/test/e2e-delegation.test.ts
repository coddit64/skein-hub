import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DelegateAcceptedPayload,
  DelegateDeniedPayload,
  DelegateEventPayload,
  DelegateResultPayload,
  HostsListPayload,
  QuestionAnswerPayload,
  TaskRunPayload,
  generateHostKeypair,
  makeEnvelope,
  newId,
  type Envelope,
} from '@skein/shared';
import { buildApp } from '@skein/hub/src/app.js';
import { createApplyHandler } from '../src/apply.js';
import { createDelegateManager } from '../src/delegates.js';
import { createExecutor } from '../src/executor.js';
import { createIpcServer } from '../src/ipc.js';
import { createTransport } from '../src/transport/index.js';
import type { AgentAdapter, AdapterContext, RunRequest } from '../src/adapters/types.js';
import type { DaemonConfig } from '../src/config.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await sleep(50);
  }
}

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

async function makeDaemon(
  hubUrl: string,
  host: { hostId: string; token: string; publicKey: string; privateKey: string; name: string },
  repo: string,
  script: string,
) {
  const configDir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const cfg: DaemonConfig = {
    hubUrl,
    hostId: host.hostId,
    hostName: host.name,
    hostToken: host.token,
    publicKey: host.publicKey,
    privateKey: host.privateKey,
  };
  const desired = {
    agents: [{ id: 'claude' as const, enabled: true, defaultModel: null }],
    defaultAgent: 'claude' as const,
    defaultProject: 'app',
    projects: [{ name: 'app', path: repo }],
    labels: {},
    maxPolicy: 'workspace' as const,
    delegationPolicy: 'auto' as const,
  };

  let hostsCache: unknown[] = [];
  let ipc: ReturnType<typeof createIpcServer>;
  let executor: ReturnType<typeof createExecutor>;
  let handler: ReturnType<typeof createApplyHandler>;
  const delegates = createDelegateManager({
    send: (env) => transport.send(env),
    onEvent: () => {},
    hostId: host.hostId,
  });

  const transport = createTransport(cfg, {
    configDir,
    pollOnly: true,
    pollTimeoutMs: 1000,
    onMessage: async (env: Envelope) => {
      if (env.type === 'hosts.list') {
        const parsed = HostsListPayload.safeParse(env.payload);
        if (parsed.success) hostsCache = parsed.data.hosts;
        return;
      }
      if (env.type === 'delegate.accepted') {
        delegates.accepted(env.payload as DelegateAcceptedPayload);
        return;
      }
      if (env.type === 'delegate.event') {
        delegates.event(env.payload as DelegateEventPayload);
        return;
      }
      if (env.type === 'delegate.result') {
        delegates.result(env.payload as DelegateResultPayload);
        return;
      }
      if (env.type === 'delegate.denied') {
        delegates.denied(env.payload as DelegateDeniedPayload);
        return;
      }
      if (env.type === 'task.run') {
        const parsed = TaskRunPayload.safeParse(env.payload);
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
        makeEnvelope('task.question', { taskId, questionId, prompt }, { hostId: host.hostId }),
      );
    },
    getHosts: () => hostsCache,
    delegate: ({ parentTaskId, targetHost, agent, project, prompt }) =>
      delegates.start({
        delegateId: newId(),
        parentTaskId,
        targetHost,
        agent,
        project,
        prompt,
      }),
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
    async stop() {
      await executor.drain();
      await transport.stop();
      await ipc.stop();
    },
  };
}

describe('e2e delegation', () => {
  it('delegates to another host and returns its result', async () => {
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
    const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };

    const joinHost = async (name: string) => {
      const codeRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/join-codes',
        headers: { cookie },
      });
      const { code } = codeRes.json();
      const { publicKey, privateKey } = generateHostKeypair();
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/join',
        payload: { code, name, hostname: name, os: 'linux', arch: 'x64', pubkey: publicKey },
      });
      const { hostId, token } = res.json();
      return { hostId, token, publicKey, privateKey, name };
    };

    const one = await joinHost('server1');
    const two = await joinHost('server2');
    app.sqlite.prepare("UPDATE hosts SET status = 'online'").run();
    app.sqlite
      .prepare("UPDATE hosts SET default_agent = 'claude' WHERE name = 'server2'")
      .run();

    const repo = mkdtempSync(join(tmpdir(), 'repo-'));
    for (const host of [one, two]) {
      app.sqlite
        .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(newId(), host.hostId, 'app', repo, new Date().toISOString());
      app.sqlite
        .prepare('INSERT INTO host_agents (host_id, agent, enabled) VALUES (?, ?, 1)')
        .run(host.hostId, 'claude');
    }

    const d1 = await makeDaemon(hubUrl, one, repo, 'agent-delegate.mjs');
    const d2 = await makeDaemon(hubUrl, two, repo, 'agent-echo.mjs');

    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/tasks',
        headers: { cookie },
        payload: { hostId: one.hostId, agent: 'claude', path: repo, prompt: 'delegate' },
      });
      const parentId = created.json().taskId as string;

      await waitFor(() => {
        const row = app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(parentId) as {
          state: string;
        };
        return row.state === 'succeeded' ? row : null;
      });

      const child = app.sqlite
        .prepare('SELECT id, host_id, parent_task_id, delegate_id FROM tasks WHERE parent_task_id = ?')
        .get(parentId) as
        | { id: string; host_id: string; parent_task_id: string; delegate_id: string }
        | undefined;
      expect(child?.host_id).toBe(two.hostId);
      expect(child?.parent_task_id).toBe(parentId);

      const final = app.sqlite
        .prepare("SELECT payload FROM task_events WHERE task_id = ? AND type = 'text.final'")
        .get(parentId) as { payload: string };
      expect(JSON.parse(final.payload).text).toBe('two');
      expect(tenant.id).toBeTruthy();
    } finally {
      await d1.stop();
      await d2.stop();
      await app.close();
    }
  }, 20000);
});
