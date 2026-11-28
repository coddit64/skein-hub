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
  const login = async (password: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password },
    });
  const first = await login('password12345');
  const second = await login('password12345');
  return {
    app,
    first: first.headers['set-cookie'] as string,
    second: second.headers['set-cookie'] as string,
  };
}

describe('account', () => {
  it('shows profile and session details', async () => {
    const { app, first } = await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account',
      headers: { cookie: first },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({
      email: 'a@e.com',
      totpEnabled: false,
      activeSessions: 2,
    });
    expect(res.json().account.currentSession.expiresAt).toBeTruthy();
    await app.close();
  });

  it('changes the password and signs out other sessions', async () => {
    const { app, first, second } = await setup();
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/account/password',
      headers: { cookie: first },
      payload: { currentPassword: 'nope', newPassword: 'new-password-123' },
    });
    expect(wrong.statusCode).toBe(400);

    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/account/password',
      headers: { cookie: first },
      payload: { currentPassword: 'password12345', newPassword: 'new-password-123' },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().otherSessionsSignedOut).toBe(1);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/account',
          headers: { cookie: first },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/account',
          headers: { cookie: second },
        })
      ).statusCode,
    ).toBe(401);

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password: 'password12345' },
    });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password: 'new-password-123' },
    });
    expect(newLogin.statusCode).toBe(200);
    await app.close();
  }, 15_000);

  it('rejects a short new password', async () => {
    const { app, first } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/account/password',
      headers: { cookie: first },
      payload: { currentPassword: 'password12345', newPassword: 'short' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
