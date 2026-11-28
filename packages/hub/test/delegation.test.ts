import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, makeEnvelope, newId, type DelegatePayload } from '@skein/shared';
import { createTask, getTask } from '../src/services/tasks.js';
import { handleDelegate } from '../src/services/delegation.js';

async function twoHostsWithParent() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const joinHost = async (name: string) => {
    const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
    const { publicKey } = generateHostKeypair();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      payload: { code, name, hostname: name, os: 'linux', arch: 'x64', pubkey: publicKey },
    });
    return res.json() as { hostId: string; token: string };
  };
  const one = await joinHost('server1');
  const two = await joinHost('server2');
  app.sqlite.prepare("UPDATE hosts SET status = 'online', max_policy = 'full'").run();
  for (const host of [one.hostId, two.hostId]) {
    app.sqlite
      .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(newId(), host, 'app', '/srv/app', new Date().toISOString());
    for (const agent of ['claude', 'pi']) {
      app.sqlite
        .prepare('INSERT INTO host_agents (host_id, agent, enabled) VALUES (?, ?, 1)')
        .run(host, agent);
    }
  }
  const parent = createTask(app.sqlite, {
    tenantId: tenant.id,
    hostId: one.hostId,
    agent: 'claude',
    projectId: null,
    path: '/srv/app',
    prompt: 'parent',
    model: null,
    policy: 'full',
    origin: 'human',
    createdBy: 'admin',
  });
  app.sqlite.prepare("UPDATE tasks SET state = 'running' WHERE id = ?").run(parent.taskId);
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return {
    app,
    tenantId: tenant.id,
    cookie: login.headers['set-cookie'] as string,
    parent: getTask(app.sqlite, tenant.id, parent.taskId)!,
    parentHostId: one.hostId,
    targetHostId: two.hostId,
  };
}

function insertChild(
  sqlite: import('better-sqlite3').Database,
  tenantId: string,
  hostId: string,
  parentTaskId: string,
  state: string,
) {
  sqlite
    .prepare(
      `INSERT INTO tasks (id, tenant_id, host_id, agent, prompt, policy, origin, parent_task_id,
        depth, delegate_id, state, timeout_s, created_by, created_at)
       VALUES (?, ?, ?, 'claude', 'child', 'workspace', 'agent', ?, 1, ?, ?, 60, 'agent', ?)`,
    )
    .run(newId(), tenantId, hostId, parentTaskId, newId(), state, new Date().toISOString());
}

describe('delegation service', () => {
  it('auto-delegates, creates a child, and forwards its result', async () => {
    const { app, tenantId, parent, parentHostId, targetHostId } = await twoHostsWithParent();
    const result = handleDelegate(app.sqlite, parentHostId, {
      delegateId: 'd1',
      parentTaskId: parent.id,
      targetHost: 'server2',
      agent: 'pi',
      project: 'app',
      prompt: 'check the db',
    });
    expect(result.status).toBe('accepted');
    const child = app.sqlite
      .prepare('SELECT * FROM tasks WHERE parent_task_id = ?')
      .get(parent.id) as { id: string; host_id: string; delegate_id: string; depth: number; origin: string };
    expect(child).toMatchObject({
      host_id: targetHostId,
      delegate_id: 'd1',
      depth: 1,
      origin: 'agent',
    });
    const childRow = app.sqlite
      .prepare('SELECT timeout_s FROM tasks WHERE id = ?')
      .get(child.id) as { timeout_s: number };
    expect(childRow.timeout_s).toBe(1800);
    expect(
      app.sqlite
        .prepare("SELECT COUNT(*) c FROM outbox WHERE host_id = ? AND type = 'task.run'")
        .get(targetHostId),
    ).toEqual({ c: 1 });
    expect(
      app.sqlite
        .prepare("SELECT COUNT(*) c FROM outbox WHERE host_id = ? AND type = 'delegate.accepted'")
        .get(parentHostId),
    ).toEqual({ c: 1 });

    const { applyInbound } = await import('../src/ws/handler.js');
    await applyInbound(
      app,
      targetHostId,
      makeEnvelope(
        'task.event',
        {
          taskId: child.id,
          seq: 1,
          event: { seq: 1, type: 'text.final', at: '', data: { text: 'ok' } },
        },
        { hostId: targetHostId },
      ),
    );
    expect(
      app.sqlite
        .prepare("SELECT COUNT(*) c FROM outbox WHERE host_id = ? AND type = 'delegate.event'")
        .get(parentHostId),
    ).toEqual({ c: 1 });
    expect(
      app.sqlite
        .prepare(
          "SELECT COUNT(*) c FROM task_events WHERE task_id = ? AND type = 'tool.result'",
        )
        .get(parent.id),
    ).toEqual({ c: 1 });
    expect(getTask(app.sqlite, tenantId, child.id)!.delegateId).toBe('d1');
    await app.close();
  });

  it('refuses duplicate delegate ids and too many parallel children', async () => {
    const { app, tenantId, parent, parentHostId, targetHostId } = await twoHostsWithParent();
    const payload: DelegatePayload = {
      delegateId: 'dup',
      parentTaskId: parent.id,
      targetHost: 'server2',
      agent: 'pi',
      project: 'app',
      prompt: 'one',
    };
    expect(handleDelegate(app.sqlite, parentHostId, payload).status).toBe('accepted');
    expect(handleDelegate(app.sqlite, parentHostId, payload)).toMatchObject({
      status: 'denied',
      reason: 'duplicate delegation',
    });
    insertChild(app.sqlite, tenantId, targetHostId, parent.id, 'running');
    expect(
      handleDelegate(app.sqlite, parentHostId, {
        ...payload,
        delegateId: 'third',
      }),
    ).toMatchObject({ status: 'denied', reason: 'too many parallel delegations' });
    await app.close();
  });

  it('refuses depth, cycles, and budget overruns', async () => {
    const { app, tenantId, parent, parentHostId, targetHostId } = await twoHostsWithParent();
    app.sqlite.prepare('UPDATE tasks SET depth = 3 WHERE id = ?').run(parent.id);
    expect(
      handleDelegate(app.sqlite, parentHostId, {
        delegateId: 'd2',
        parentTaskId: parent.id,
        targetHost: 'server2',
        agent: null,
        project: null,
        prompt: 'x',
      }).status,
    ).toBe('denied');
    app.sqlite.prepare('UPDATE tasks SET depth = 0 WHERE id = ?').run(parent.id);

    for (let i = 0; i < 5; i++) {
      insertChild(app.sqlite, tenantId, parentHostId, parent.id, 'succeeded');
    }
    expect(
      handleDelegate(app.sqlite, parentHostId, {
        delegateId: 'd3',
        parentTaskId: parent.id,
        targetHost: 'server2',
        agent: 'pi',
        project: 'app',
        prompt: 'x',
      }),
    ).toMatchObject({ status: 'denied', reason: 'delegation budget exhausted' });

    app.sqlite.prepare('DELETE FROM tasks WHERE parent_task_id = ?').run(parent.id);
    insertChild(app.sqlite, tenantId, targetHostId, 'ancestor', 'running');
    const ancestor = app.sqlite
      .prepare("SELECT id FROM tasks WHERE host_id = ? AND prompt = 'child' LIMIT 1")
      .get(targetHostId) as { id: string };
    app.sqlite
      .prepare('UPDATE tasks SET parent_task_id = ?, depth = 1 WHERE id = ?')
      .run(ancestor.id, parent.id);
    expect(
      handleDelegate(app.sqlite, parentHostId, {
        delegateId: 'd4',
        parentTaskId: parent.id,
        targetHost: 'server2',
        agent: 'pi',
        project: 'app',
        prompt: 'x',
      }),
    ).toMatchObject({ status: 'denied', reason: 'delegation cycle detected' });
    await app.close();
  });

  it('fans out one prompt to multiple hosts', async () => {
    const { app, cookie, targetHostId } = await twoHostsWithParent();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/fanout',
      headers: { cookie },
      payload: {
        targets: [{ hostId: targetHostId, agent: 'pi' }],
        path: '/srv/app',
        prompt: 'status?',
        policy: 'full',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().taskIds).toHaveLength(1);
    expect(res.json().errors).toHaveLength(0);
    await app.close();
  });
});
