import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';
import { appendTaskEvent } from '../src/services/tasks.js';
import { createTask } from '../src/services/tasks.js';
import { createQuestion, answerQuestion } from '../src/services/questions.js';

async function setupHost() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId } = joined.json();
  app.sqlite
    .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), hostId, 'app', '/srv/app', new Date().toISOString());
  return { app, tenantId: tenant.id, hostId };
}

async function setupHostWithSession() {
  const ctx = await setupHost();
  const login = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return { ...ctx, cookie: login.headers['set-cookie'] as string };
}

function api(app: any, cookie: string, method: 'GET' | 'POST', url: string, payload?: unknown) {
  return app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

describe('task API', () => {
  it('truncates a runaway transcript at the cap', async () => {
    const { app, tenantId, hostId } = await setupHost();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'noisy',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 1; i <= 6; i++) {
      appendTaskEvent(app.sqlite, task.taskId, {
        seq: i,
        type: 'text.delta',
        at: '',
        data: { text: chunk },
      });
    }
    for (let i = 7; i <= 9; i++) {
      appendTaskEvent(app.sqlite, task.taskId, {
        seq: i,
        type: 'text.delta',
        at: '',
        data: { text: chunk },
      });
    }
    const markers = app.sqlite
      .prepare("SELECT COUNT(*) c FROM task_events WHERE task_id = ? AND type = 'run.error'")
      .get(task.taskId) as { c: number };
    expect(markers.c).toBe(1);
    await app.close();
  });

  it('rejects Pi tasks that cannot run under full policy', async () => {
    const { app, hostId, cookie } = await setupHostWithSession();
    const workspace = await api(app, cookie, 'POST', '/api/v1/tasks', {
      hostId,
      agent: 'pi',
      path: '/srv/app',
      prompt: 'hi',
      policy: 'workspace',
    });
    expect(workspace.statusCode).toBe(400);
    expect(workspace.json().error).toMatch(/pi requires full policy/i);

    const capped = await api(app, cookie, 'POST', '/api/v1/tasks', {
      hostId,
      agent: 'pi',
      path: '/srv/app',
      prompt: 'hi',
      policy: 'full',
    });
    expect(capped.statusCode).toBe(400);
    expect(capped.json().error).toMatch(/pi requires full policy/i);

    app.sqlite.prepare("UPDATE hosts SET max_policy = 'full' WHERE id = ?").run(hostId);
    const allowed = await api(app, cookie, 'POST', '/api/v1/tasks', {
      hostId,
      agent: 'pi',
      path: '/srv/app',
      prompt: 'hi',
      policy: 'full',
    });
    expect(allowed.statusCode).toBe(200);
    await app.close();
  });

  it('creates, lists, streams events, and cancels a queued task', async () => {
    const { app, hostId, cookie } = await setupHostWithSession();
    const created = await api(app, cookie, 'POST', '/api/v1/tasks', {
      hostId,
      agent: 'claude',
      path: '/srv/app',
      prompt: 'hello',
      policy: 'workspace',
    });
    expect(created.statusCode).toBe(200);
    const taskId = created.json().taskId;

    appendTaskEvent(app.sqlite, taskId, {
      seq: 1,
      type: 'text.delta',
      at: new Date().toISOString(),
      data: { text: 'hi' },
    });
    const events = await api(app, cookie, 'GET', `/api/v1/tasks/${taskId}/events?after=0`);
    expect(events.json().events).toHaveLength(1);
    expect(events.json().events[0].data.text).toBe('hi');

    const list = await api(app, cookie, 'GET', '/api/v1/tasks');
    expect(list.json().tasks).toHaveLength(1);

    const cancel = await api(app, cookie, 'POST', `/api/v1/tasks/${taskId}/cancel`);
    expect(cancel.statusCode).toBe(200);
    // A dispatched task waits for the daemon to confirm; the hub asks it to stop.
    expect(
      app.sqlite.prepare("SELECT type FROM outbox WHERE type='task.cancel'").get(),
    ).toEqual({ type: 'task.cancel' });

    // A queued task in the same project cancels immediately.
    const second = await api(app, cookie, 'POST', '/api/v1/tasks', {
      hostId,
      agent: 'claude',
      path: '/srv/app',
      prompt: 'second',
      policy: 'workspace',
    });
    const queuedId = second.json().taskId;
    expect(second.json().dispatched).toBe(false);
    await api(app, cookie, 'POST', `/api/v1/tasks/${queuedId}/cancel`);
    const row = app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(queuedId) as {
      state: string;
    };
    expect(row.state).toBe('canceled');
    await app.close();
  });

  it('marks a task running on run.started and rejects other hosts’ events', async () => {
    const { app, tenantId, hostId } = await setupHost();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'run',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    const { applyInbound } = await import('../src/ws/handler.js');
    const { makeEnvelope } = await import('@skein/shared');
    await applyInbound(
      app,
      'some-other-host',
      makeEnvelope(
        'task.event',
        { taskId: task.taskId, seq: 1, event: { seq: 1, type: 'text.delta', at: '', data: { text: 'x' } } },
        { hostId: 'some-other-host' },
      ),
    );
    expect(
      app.sqlite.prepare('SELECT COUNT(*) c FROM task_events WHERE task_id = ?').get(task.taskId),
    ).toEqual({ c: 0 });

    await applyInbound(
      app,
      hostId,
      makeEnvelope(
        'task.event',
        { taskId: task.taskId, seq: 1, event: { seq: 1, type: 'run.started', at: '', data: {} } },
        { hostId },
      ),
    );
    const row = app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(task.taskId) as {
      state: string;
    };
    expect(row.state).toBe('running');
    await app.close();
  });

  it('preserves the daemon-supplied question id', async () => {
    const { app, tenantId, hostId } = await setupHost();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'ask',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    const { applyInbound } = await import('../src/ws/handler.js');
    const { makeEnvelope } = await import('@skein/shared');
    await applyInbound(
      app,
      hostId,
      makeEnvelope(
        'task.question',
        { taskId: task.taskId, questionId: 'fixed-question-id', prompt: 'ok?' },
        { hostId },
      ),
    );
    const row = app.sqlite
      .prepare('SELECT id FROM questions WHERE task_id = ?')
      .get(task.taskId) as { id: string };
    expect(row.id).toBe('fixed-question-id');
    await app.close();
  });

  it('does not drop daemon events that collide with hub event seqs', async () => {
    const { app, tenantId, hostId } = await setupHost();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'ask',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    const { applyInbound } = await import('../src/ws/handler.js');
    const { makeEnvelope } = await import('@skein/shared');
    await applyInbound(
      app,
      hostId,
      makeEnvelope(
        'task.question',
        { taskId: task.taskId, questionId: 'q-fixed', prompt: 'ok?' },
        { hostId },
      ),
    );
    await applyInbound(
      app,
      hostId,
      makeEnvelope(
        'task.event',
        {
          taskId: task.taskId,
          seq: 2,
          event: { seq: 2, type: 'text.final', at: '', data: { text: 'done' } },
        },
        { hostId },
      ),
    );
    const types = (
      app.sqlite
        .prepare('SELECT type FROM task_events WHERE task_id = ? ORDER BY seq')
        .all(task.taskId) as { type: string }[]
    ).map((r) => r.type);
    expect(types).toContain('text.final');
    await app.close();
  });

  it('stores a question answer and enqueues it to the host', async () => {
    const { app, tenantId, hostId, cookie } = await setupHostWithSession();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'ask',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    const { questionId } = createQuestion(app.sqlite, {
      taskId: task.taskId,
      prompt: 'Continue?',
      ttlMs: 60000,
    });
    const res = await api(app, cookie, 'POST', `/api/v1/questions/${questionId}/answer`, {
      answer: 'yes',
    });
    expect(res.statusCode).toBe(200);
    expect(
      app.sqlite.prepare("SELECT type FROM outbox WHERE type='question.answer'").get(),
    ).toEqual({ type: 'question.answer' });
    expect(answerQuestion(app.sqlite, questionId, 'again', 'admin')).toBeNull();
    const history = await api(app, cookie, 'GET', '/api/v1/questions');
    expect(history.json().history).toMatchObject([
      { id: questionId, task_id: task.taskId, answer: 'yes' },
    ]);
    await app.close();
  });
});
