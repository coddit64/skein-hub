import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { generateHostKeypair } from '@skein/shared';
import { addUser, createTenantWithAdmin } from '../src/services/bootstrap.js';
import { cleanupDeviceSessions } from '../src/services/device.js';
import { hashToken } from '../src/services/tokens.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'https://hub.example.com',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return { app, cookie: login.headers['set-cookie'] as string };
}

async function login(app: Awaited<ReturnType<typeof setup>>['app'], email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password: 'password123' },
  });
  return res.headers['set-cookie'] as string;
}

async function start(app: Awaited<ReturnType<typeof setup>>['app'], name = 'devhost') {
  const { publicKey } = generateHostKeypair();
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/device/start',
    payload: { name, hostname: name, os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  return res.json() as {
    deviceCode: string;
    userCode: string;
    verificationUrl: string;
  };
}

describe('device login', () => {
  it('starts, approves, and returns the token exactly once', async () => {
    const { app, cookie } = await setup();
    const startBody = await start(app);
    expect(startBody.verificationUrl).toContain('/device?code=');

    // No global pending list: a host's code is only shown to the person running `skein login`.
    const pending = await app.inject({
      method: 'GET',
      url: '/api/v1/device/pending',
      headers: { cookie },
    });
    expect(pending.statusCode).toBe(404);

    const approved = await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(startBody.userCode)}/approve`,
      headers: { cookie },
    });
    expect(approved.statusCode).toBe(200);

    const row = app.sqlite
      .prepare('SELECT user_code, token, token_issued FROM device_sessions LIMIT 1')
      .get() as { user_code: string; token: string | null; token_issued: number };
    expect(row.user_code).toMatch(/^[a-f0-9]{64}$/);
    expect(row.user_code).not.toBe(startBody.userCode);
    expect(row.token).toBeNull();
    expect(row.token_issued).toBe(0);

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: startBody.deviceCode },
    });
    expect(first.json()).toMatchObject({ status: 'approved', hostId: approved.json().hostId });
    expect(first.json().token).toBeTruthy();

    const after = app.sqlite
      .prepare('SELECT token, token_issued FROM device_sessions LIMIT 1')
      .get() as { token: string | null; token_issued: number };
    expect(after.token).toBeNull();
    expect(after.token_issued).toBe(1);

    const host = app.sqlite
      .prepare('SELECT token_hash FROM hosts WHERE id = ?')
      .get(approved.json().hostId) as { token_hash: string };
    expect(host.token_hash).not.toBe(first.json().token);
    expect(host.token_hash).toBe(hashToken(first.json().token));

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/host/me',
      headers: { authorization: `Bearer ${first.json().token}` },
    });
    expect(me.statusCode).toBe(200);

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: startBody.deviceCode },
    });
    expect(second.json()).toEqual({ status: 'approved' });
    await app.close();
  });

  it('can deny a pending device', async () => {
    const { app, cookie } = await setup();
    const startBody = await start(app);
    await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(startBody.userCode)}/deny`,
      headers: { cookie },
    });
    const poll = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: startBody.deviceCode },
    });
    expect(poll.json()).toEqual({ status: 'denied' });
    await app.close();
  });

  it('only tenant admins can approve or deny', async () => {
    const { app } = await setup();
    await addUser(app.sqlite, 'default', 'member@e.com', 'password123');
    const memberCookie = await login(app, 'member@e.com');
    const startBody = await start(app);

    const approve = await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(startBody.userCode)}/approve`,
      headers: { cookie: memberCookie },
    });
    expect(approve.statusCode).toBe(403);

    const deny = await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(startBody.userCode)}/deny`,
      headers: { cookie: memberCookie },
    });
    expect(deny.statusCode).toBe(403);

    const poll = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: startBody.deviceCode },
    });
    expect(poll.json()).toEqual({ status: 'pending' });
    await app.close();
  });

  it('does not expose other tenants pending devices', async () => {
    const { app } = await setup();
    await createTenantWithAdmin(app.sqlite, 'other', 'b@e.com', 'password123');
    const otherCookie = await login(app, 'b@e.com');
    await start(app, 'tenant-a-host');

    const pending = await app.inject({
      method: 'GET',
      url: '/api/v1/device/pending',
      headers: { cookie: otherCookie },
    });
    expect(pending.statusCode).toBe(404);

    // Without the code there is nothing to approve.
    const approve = await app.inject({
      method: 'POST',
      url: '/api/v1/device/WRONG-CODE-0000/approve',
      headers: { cookie: otherCookie },
    });
    expect(approve.statusCode).toBe(404);
    await app.close();
  });

  it('rejects a second approval for the same code', async () => {
    const { app, cookie } = await setup();
    const startBody = await start(app);
    const url = `/api/v1/device/${encodeURIComponent(startBody.userCode)}/approve`;

    expect((await app.inject({ method: 'POST', url, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url, headers: { cookie } })).statusCode).toBe(404);
    await app.close();
  });

  it('cleans up expired sessions and never-polled host rows', async () => {
    const { app, cookie } = await setup();
    const startBody = await start(app);
    const approved = await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(startBody.userCode)}/approve`,
      headers: { cookie },
    });
    const hostId = approved.json().hostId as string;

    app.sqlite
      .prepare('UPDATE device_sessions SET expires_at = ?')
      .run(new Date(Date.now() - 10 * 60 * 1000).toISOString());

    const cleaned = cleanupDeviceSessions(app.sqlite);
    expect(cleaned.sessions).toBeGreaterThanOrEqual(1);
    expect(cleaned.hosts).toBeGreaterThanOrEqual(1);
    expect(app.sqlite.prepare('SELECT COUNT(*) AS c FROM device_sessions').get()).toEqual({ c: 0 });
    expect(app.sqlite.prepare('SELECT COUNT(*) AS c FROM hosts WHERE id = ?').get(hostId)).toEqual({
      c: 0,
    });
    await app.close();
  });
});
