import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { generateHostKeypair } from '@skein/shared';
import { isHostOnline, registerHost } from '../src/ws/registry.js';

it('blocks sessions, logins and host tokens after suspend', async () => {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'admin@example.com',
    adminPassword: 'password12345',
    signupEnabled: false,
  });
  const adminCookie = (await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'admin@example.com', password: 'password12345' },
  })).headers['set-cookie'] as string;

  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/tenants',
    headers: { cookie: adminCookie },
    payload: { name: 'acme', email: 'owner@acme.test', password: 'acme-password-123' },
  });
  const tenantId = created.json().tenantId as string;
  const ownerLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'owner@acme.test', password: 'acme-password-123' },
  });
  const ownerCookie = ownerLogin.headers['set-cookie'] as string;

  const joinCode = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/join-codes',
    headers: { cookie: ownerCookie },
  });
  const { publicKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: {
      code: joinCode.json().code,
      name: 's1',
      hostname: 's1',
      os: 'linux',
      arch: 'x64',
      pubkey: publicKey,
    },
  });
  expect(joined.statusCode).toBe(200);
  const hostToken = joined.json().token as string;
  const hostId = joined.json().hostId as string;

  const closed: string[] = [];
  registerHost(
    hostId,
    {
      close: (_code?: number, reason?: string) => closed.push(reason ?? ''),
      readyState: 1,
    } as unknown as import('ws').WebSocket,
  );

  expect(
    (await app.inject({
      method: 'POST',
      url: `/api/v1/admin/tenants/${tenantId}/suspend`,
      headers: { cookie: adminCookie },
      payload: { reason: 'abuse' },
    })).statusCode,
  ).toBe(200);
  expect(closed).toContain('revoked');
  expect(isHostOnline(hostId)).toBe(false);

  expect(
    (await app.inject({ method: 'GET', url: '/api/v1/hosts', headers: { cookie: ownerCookie } })).statusCode,
  ).toBe(403);
  expect(
    (await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'owner@acme.test', password: 'acme-password-123' },
    })).statusCode,
  ).toBe(403);
  expect(
    (await app.inject({
      method: 'GET',
      url: '/api/v1/host/me',
      headers: { authorization: `Bearer ${hostToken}` },
    })).statusCode,
  ).toBe(401);
  await app.close();
});
