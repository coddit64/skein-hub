import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { generateHostKeypair } from '@skein/shared';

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

describe('device login', () => {
  it('starts, lists, approves, and returns the token exactly once', async () => {
    const { app, cookie } = await setup();
    const { publicKey } = generateHostKeypair();

    const started = await app.inject({
      method: 'POST',
      url: '/api/v1/device/start',
      payload: {
        name: 'devhost',
        hostname: 'devhost',
        os: 'linux',
        arch: 'x64',
        pubkey: publicKey,
      },
    });
    expect(started.statusCode).toBe(200);
    const start = started.json() as { deviceCode: string; userCode: string; verificationUrl: string };
    expect(start.verificationUrl).toContain('/device?code=');

    const pending = await app.inject({
      method: 'GET',
      url: '/api/v1/device/pending',
      headers: { cookie },
    });
    expect(pending.json().devices[0].user_code).toBe(start.userCode);

    const approved = await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(start.userCode)}/approve`,
      headers: { cookie },
    });
    expect(approved.statusCode).toBe(200);

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: start.deviceCode },
    });
    expect(first.json()).toMatchObject({ status: 'approved', hostId: approved.json().hostId });
    expect(first.json().token).toBeTruthy();

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/host/me',
      headers: { authorization: `Bearer ${first.json().token}` },
    });
    expect(me.statusCode).toBe(200);

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: start.deviceCode },
    });
    expect(second.json()).toEqual({ status: 'approved' });
    await app.close();
  });

  it('can deny a pending device', async () => {
    const { app, cookie } = await setup();
    const { publicKey } = generateHostKeypair();
    const start = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/device/start',
        payload: { name: 'x', hostname: 'x', os: 'linux', arch: 'x64', pubkey: publicKey },
      })
    ).json();
    await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(start.userCode)}/deny`,
      headers: { cookie },
    });
    const poll = await app.inject({
      method: 'POST',
      url: '/api/v1/device/poll',
      payload: { deviceCode: start.deviceCode },
    });
    expect(poll.json()).toEqual({ status: 'denied' });
    await app.close();
  });
});
