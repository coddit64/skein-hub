import { describe, it, expect } from 'vitest';
import WebSocket from 'ws';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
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
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId, token } = joined.json();
  app.sqlite
    .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), hostId, 'app', '/srv/app', new Date().toISOString());
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return { app, tenantId: tenant.id, hostId, token, cookie: login.headers['set-cookie'] as string };
}

describe('host revocation', () => {
  it('revokes the token and cancels active tasks', async () => {
    const { app, tenantId, hostId, token, cookie } = await setup();
    const task = createTask(app.sqlite, {
      tenantId,
      hostId,
      agent: 'claude',
      projectId: null,
      path: '/srv/app',
      prompt: 'work',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    app.sqlite.prepare("UPDATE tasks SET state = 'running' WHERE id = ?").run(task.taskId);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/hosts/${hostId}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(
      app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(task.taskId),
    ).toEqual({ state: 'canceled' });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/host/me',
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      app.sqlite.prepare("SELECT COUNT(*) c FROM outbox WHERE host_id = ? AND state = 'pending'").get(hostId),
    ).toEqual({ c: 0 });

    const create = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: { cookie },
      payload: { hostId, prompt: 'x' },
    });
    expect(create.statusCode).toBe(400);
    await app.close();
  });

  it('revokes on host-initiated logout', async () => {
    const { app, token } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/host/logout',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/host/me',
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(401);
    await app.close();
  });

  it('closes the live socket on revoke', async () => {
    const { app, hostId, token, cookie } = await setup();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/host/ws`, {
      headers: { authorization: `Bearer ${token}` },
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    const closed = new Promise<void>((resolve) => ws.on('close', () => resolve()));
    await app.inject({ method: 'DELETE', url: `/api/v1/hosts/${hostId}`, headers: { cookie } });
    await closed;
    expect(ws.readyState).toBe(WebSocket.CLOSED);
    await app.close();
  });

  it('rotates the token and invalidates the old one', async () => {
    const { app, hostId, token, cookie } = await setup();
    const rotate = await app.inject({
      method: 'POST',
      url: `/api/v1/hosts/${hostId}/token`,
      headers: { cookie },
    });
    expect(rotate.statusCode).toBe(200);
    const newToken = rotate.json().token as string;
    expect(newToken).not.toBe(token);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/host/me',
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/host/me',
          headers: { authorization: `Bearer ${newToken}` },
        })
      ).statusCode,
    ).toBe(200);
    await app.close();
  });
});
