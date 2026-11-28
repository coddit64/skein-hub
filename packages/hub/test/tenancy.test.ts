import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { createTenantWithAdmin } from '../src/services/bootstrap.js';
import { generateHostKeypair, newId } from '@skein/shared';
import { createTask } from '../src/services/tasks.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const tenantA = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const b = await createTenantWithAdmin(app.sqlite, 'tenant-b', 'b@e.com', 'password123');
  const joinHost = async (tenantId: string, name: string) => {
    const { code } = createJoinCode(app.sqlite, { tenantId, createdBy: 'admin' });
    const { publicKey } = generateHostKeypair();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      payload: { code, name, hostname: name, os: 'linux', arch: 'x64', pubkey: publicKey },
    });
    return res.json() as { hostId: string };
  };
  const hostA = await joinHost(tenantA.id, 'server-a');
  const hostB = await joinHost(b.tenantId, 'server-b');
  for (const [tenantId, hostId] of [
    [tenantA.id, hostA.hostId],
    [b.tenantId, hostB.hostId],
  ] as const) {
    app.sqlite
      .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(newId(), hostId, 'app', '/srv/app', new Date().toISOString());
  }
  const taskA = createTask(app.sqlite, {
    tenantId: tenantA.id,
    hostId: hostA.hostId,
    agent: 'claude',
    projectId: null,
    path: '/srv/app',
    prompt: 'secret',
    model: null,
    policy: 'workspace',
    origin: 'human',
    createdBy: 'admin',
  });
  const loginB = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'b@e.com', password: 'password123' },
  });
  return {
    app,
    hostA: hostA.hostId,
    hostB: hostB.hostId,
    taskA: taskA.taskId,
    cookieB: loginB.headers['set-cookie'] as string,
  };
}

describe('tenant isolation', () => {
  it('does not expose another tenant’s hosts, tasks, keys, or audit', async () => {
    const { app, hostA, taskA, cookieB } = await setup();
    const h = { cookie: cookieB };

    expect((await app.inject({ method: 'GET', url: `/api/v1/hosts/${hostA}`, headers: h })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/hosts/${hostA}/config`, headers: h })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskA}`, headers: h })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskA}/events?after=0`, headers: h })).statusCode,
    ).toBe(404);

    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskA}/tree`, headers: h })).statusCode,
    ).toBe(404);
    const questions = await app.inject({ method: 'GET', url: '/api/v1/questions', headers: h });
    expect(
      (questions.json().questions as { task_id: string }[]).some((q) => q.task_id === taskA),
    ).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: h })).json().approvals).toHaveLength(0);
    const fanout = await app.inject({
      method: 'POST',
      url: '/api/v1/fanout',
      headers: h,
      payload: { targets: [{ hostId: hostA }], path: '/srv/app', prompt: 'x' },
    });
    expect(fanout.json().errors).toHaveLength(1);

    const hosts = await app.inject({ method: 'GET', url: '/api/v1/hosts', headers: h });
    expect(hosts.json().map((row: { name: string }) => row.name)).not.toContain('server-a');

    const keys = await app.inject({ method: 'GET', url: '/api/v1/provider-keys', headers: h });
    expect(keys.json().keys).toHaveLength(0);

    const audit = await app.inject({ method: 'GET', url: '/api/v1/audit', headers: h });
    expect(
      (audit.json().entries as { target: string | null }[]).some(
        (entry) => entry.target === hostA || entry.target === taskA,
      ),
    ).toBe(false);
    await app.close();
  });
});
