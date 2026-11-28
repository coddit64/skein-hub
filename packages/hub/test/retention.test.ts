import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';
import { createTask } from '../src/services/tasks.js';
import { prune } from '../src/ops/retention.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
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

const old = '2020-01-01T00:00:00.000Z';

describe('retention', () => {
  it('prunes terminal-task events but keeps live-task events', async () => {
    const { app, tenantId, hostId } = await setup();
    const make = (state: string) => {
      const task = createTask(app.sqlite, {
        tenantId,
        hostId,
        agent: 'claude',
        projectId: null,
        path: '/srv/app',
        prompt: 'x',
        model: null,
        policy: 'workspace',
        origin: 'human',
        createdBy: 'admin',
      });
      app.sqlite.prepare('UPDATE tasks SET state = ? WHERE id = ?').run(state, task.taskId);
      app.sqlite
        .prepare('INSERT INTO task_events (task_id, seq, type, payload, at) VALUES (?, 1, ?, ?, ?)')
        .run(task.taskId, 'text.delta', '{"text":"x"}', old);
      return task.taskId;
    };
    const done = make('succeeded');
    const live = make('running');

    prune(app.sqlite, new Date('2026-01-01T00:00:00.000Z'));
    expect(
      app.sqlite.prepare('SELECT COUNT(*) c FROM task_events WHERE task_id = ?').get(done),
    ).toEqual({ c: 0 });
    expect(
      app.sqlite.prepare('SELECT COUNT(*) c FROM task_events WHERE task_id = ?').get(live),
    ).toEqual({ c: 1 });
    await app.close();
  });

  it('keeps old questions that belong to a live task', async () => {
    const { app, tenantId, hostId } = await setup();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'x',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    app.sqlite.prepare("UPDATE tasks SET state = 'running' WHERE id = ?").run(task.taskId);
    app.sqlite
      .prepare(
        `INSERT INTO questions (id, task_id, prompt, status, answer, asked_at, answered_at, expires_at)
         VALUES ('q-live', ?, 'ok?', 'answered', 'yes', ?, ?, ?)`,
      )
      .run(task.taskId, old, old, old);
    prune(app.sqlite, new Date('2026-01-01T00:00:00.000Z'));
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM questions').get()).toEqual({ c: 1 });
    await app.close();
  });

  it('prunes answered questions and acked outbox rows', async () => {
    const { app, tenantId, hostId } = await setup();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'x',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    app.sqlite.prepare("UPDATE tasks SET state = 'succeeded' WHERE id = ?").run(task.taskId);
    app.sqlite
      .prepare(
        `INSERT INTO questions (id, task_id, prompt, status, answer, asked_at, answered_at, expires_at)
         VALUES ('q1', ?, 'ok?', 'answered', 'yes', ?, ?, ?)`,
      )
      .run(task.taskId, old, old, old);
    app.sqlite
      .prepare(
        `INSERT INTO outbox (id, host_id, type, payload, state, created_at, expires_at)
         VALUES ('o1', ?, 'config.apply', '{}', 'acked', ?, ?)`,
      )
      .run(hostId, old, old);

    prune(app.sqlite, new Date('2026-01-01T00:00:00.000Z'));
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM questions').get()).toEqual({ c: 0 });
    expect(
      app.sqlite.prepare("SELECT COUNT(*) c FROM outbox WHERE state = 'acked'").get(),
    ).toEqual({ c: 0 });
    expect(
      (
        app.sqlite.prepare("SELECT COUNT(*) c FROM outbox WHERE state = 'pending'").get() as {
          c: number;
        }
      ).c,
    ).toBeGreaterThan(0);
    await app.close();
  });
});
