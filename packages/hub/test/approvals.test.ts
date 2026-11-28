import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';
import { createTask, getTask } from '../src/services/tasks.js';
import { handleDelegate } from '../src/services/delegation.js';
import { decideApproval, listApprovalHistory } from '../src/services/approvals.js';

async function setup() {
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
    return res.json() as { hostId: string };
  };
  const one = await joinHost('server1');
  const two = await joinHost('server2');
  app.sqlite.prepare("UPDATE hosts SET status = 'online', max_policy = 'full'").run();
  app.sqlite
    .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), two.hostId, 'app', '/srv/app', new Date().toISOString());
  app.sqlite
    .prepare('INSERT INTO host_agents (host_id, agent, enabled) VALUES (?, ?, 1)')
    .run(two.hostId, 'pi');
  app.sqlite
    .prepare("UPDATE hosts SET delegation_policy = 'ask' WHERE id = ?")
    .run(two.hostId);
  const parent = createTask(app.sqlite, {
    tenantId: tenant.id,
    hostId: one.hostId,
    agent: 'claude',
    projectId: null,
    path: null,
    prompt: 'parent',
    model: null,
    policy: 'full',
    origin: 'human',
    createdBy: 'admin',
  });
  app.sqlite.prepare("UPDATE tasks SET state = 'running' WHERE id = ?").run(parent.taskId);
  return { app, tenantId: tenant.id, parent: getTask(app.sqlite, tenant.id, parent.taskId)!, one, two };
}

describe('approvals', () => {
  it('holds an ask-posture delegate until approved', async () => {
    const { app, tenantId, parent, one, two } = await setup();
    const outcome = handleDelegate(app.sqlite, one.hostId, {
      delegateId: 'd1',
      parentTaskId: parent.id,
      targetHost: 'server2',
      agent: 'pi',
      project: 'app',
      prompt: 'run tests',
    });
    expect(outcome.status).toBe('pending');
    if (outcome.status !== 'pending') throw new Error('unreachable');

    expect(
      app.sqlite.prepare('SELECT COUNT(*) c FROM tasks WHERE parent_task_id = ?').get(parent.id),
    ).toEqual({ c: 0 });

    const approved = decideApproval(app.sqlite, tenantId, outcome.approvalId, 'approve', 'admin');
    expect(approved!.status).toBe('accepted');
    const child = app.sqlite
      .prepare('SELECT id FROM tasks WHERE parent_task_id = ?')
      .get(parent.id) as { id: string };
    expect(child.id).toBeTruthy();
    expect(getTask(app.sqlite, tenantId, child.id)!.hostId).toBe(two.hostId);
    expect(listApprovalHistory(app.sqlite, tenantId)).toMatchObject([
      { status: 'approved', child_task_id: child.id },
    ]);
    await app.close();
  });

  it('denies and notifies the requesting host', async () => {
    const { app, tenantId, parent, one } = await setup();
    const outcome = handleDelegate(app.sqlite, one.hostId, {
      delegateId: 'd2',
      parentTaskId: parent.id,
      targetHost: 'server2',
      agent: 'pi',
      project: 'app',
      prompt: 'run tests',
    });
    if (outcome.status !== 'pending') throw new Error('expected pending');
    expect(
      decideApproval(app.sqlite, tenantId, outcome.approvalId, 'deny', 'admin')!.status,
    ).toBe('denied');
    expect(
      app.sqlite
        .prepare("SELECT COUNT(*) c FROM outbox WHERE host_id = ? AND type = 'delegate.denied'")
        .get(one.hostId),
    ).toEqual({ c: 1 });
    expect(listApprovalHistory(app.sqlite, tenantId)).toMatchObject([
      { status: 'denied', child_task_id: null },
    ]);
    await app.close();
  });
});
