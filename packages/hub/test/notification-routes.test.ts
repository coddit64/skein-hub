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
    adminEmail: 'a@e.com',
    adminPassword: 'password12345',
  });
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password12345' },
  });
  return { app, cookie: login.headers['set-cookie'] as string };
}

describe('notification routes', () => {
  it('rejects loopback/private destinations', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/notifications',
      headers: { cookie },
      payload: { webhook: 'http://127.0.0.1:9000/hook' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('private destination');
    await app.close();
  });

  it('masks the Telegram token in GET and PUT responses', async () => {
    const { app, cookie } = await setup();
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/notifications',
      headers: { cookie },
      payload: { webhook: 'https://example.com/hook', telegramToken: 'secret-token' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().telegramToken).toBe('***');
    const get = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications',
      headers: { cookie },
    });
    expect(get.json().telegramToken).toBe('***');
    await app.close();
  });
});
