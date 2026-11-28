import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'admin@example.com',
    adminPassword: 'password12345',
  });
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'admin@example.com', password: 'password12345' },
  });
  return { app, cookie: login.headers['set-cookie'] as string };
}

describe('platform admin', () => {
  it('creates tenants and users, and non-admins are rejected', async () => {
    const { app, cookie } = await setup();
    const tenants = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/tenants',
      headers: { cookie },
    });
    expect(tenants.statusCode).toBe(200);
    expect(tenants.json().tenants[0].users[0].platformAdmin).toBe(true);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/tenants',
      headers: { cookie },
      payload: { name: 'acme', email: 'owner@acme.test', password: 'acme-password-123' },
    });
    expect(created.statusCode).toBe(200);
    const tenantId = created.json().tenantId as string;

    const after = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/tenants',
      headers: { cookie },
    });
    const acme = (after.json().tenants as { name: string; users: { email: string; platformAdmin: boolean }[] }[]).find(
      (tenant) => tenant.name === 'acme',
    )!;
    expect(acme.users[0]).toMatchObject({ email: 'owner@acme.test', platformAdmin: false });

    const added = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie },
      payload: { tenantId, email: 'ops@acme.test', password: 'ops-password-1234' },
    });
    expect(added.statusCode).toBe(200);

    const userLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ops@acme.test', password: 'ops-password-1234' },
    });
    expect(userLogin.statusCode).toBe(200);
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/tenants',
      headers: { cookie: userLogin.headers['set-cookie'] as string },
    });
    expect(denied.statusCode).toBe(403);
    await app.close();
  });

  it('suspends and reactivates a tenant', async () => {
    const { app, cookie } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/tenants',
      headers: { cookie },
      payload: { name: 'acme', email: 'owner@acme.test', password: 'acme-password-123' },
    });
    const tenantId = created.json().tenantId as string;
    expect(
      (await app.inject({
        method: 'POST',
        url: `/api/v1/admin/tenants/${tenantId}/suspend`,
        headers: { cookie },
        payload: { reason: 'abuse' },
      })).statusCode,
    ).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/api/v1/admin/tenants', headers: { cookie } });
    const acme = list.json().tenants.find((t: { id: string }) => t.id === tenantId);
    expect(acme.status).toBe('suspended');
    expect(acme.suspendedReason).toBe('abuse');
    expect(
      (await app.inject({
        method: 'POST',
        url: `/api/v1/admin/tenants/${tenantId}/reactivate`,
        headers: { cookie },
      })).statusCode,
    ).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/v1/admin/tenants', headers: { cookie } });
    expect(after.json().tenants.find((t: { id: string }) => t.id === tenantId).status).toBe('active');
    await app.close();
  });

  it('normalizes admin-created email addresses', async () => {
    const { app, cookie } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/tenants',
      headers: { cookie },
      payload: { name: 'acme', email: ' Owner@Acme.Test ', password: 'acme-password-123' },
    });
    expect(created.statusCode).toBe(200);
    expect(
      app.sqlite.prepare('SELECT 1 FROM users WHERE email = ?').get('owner@acme.test'),
    ).toBeTruthy();
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'owner@acme.test', password: 'acme-password-123' },
      })).statusCode,
    ).toBe(200);
    await app.close();
  });
});
