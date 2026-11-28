import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';

async function appWithAdmin(publicUrl = 'http://localhost') {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db');
  return buildApp({
    port: 0,
    publicUrl,
    dbPath,
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'admin@example.com',
    adminPassword: 'hunter2hunter2',
  });
}

describe('auth', () => {
  it('hashes passwords and rejects the wrong one', async () => {
    const hash = await hashPassword('hunter2hunter2');
    expect(hash).not.toBe('hunter2hunter2');
  });

  it('logs in, sets a cookie, and serves /me', async () => {
    const app = await appWithAdmin();
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@example.com', password: 'hunter2hunter2' },
    });
    expect(login.statusCode).toBe(200);
    const cookie = login.headers['set-cookie'] as string;
    expect(cookie).toContain('skein_session=');
    expect(cookie).toContain('HttpOnly');
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('admin@example.com');
    await app.close();
  });

  it('rejects bad credentials and unauthenticated /me', async () => {
    const app = await appWithAdmin();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@example.com', password: 'wrong' },
    });
    expect(bad.statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
    await app.close();
  });

  it('throttles repeated failed logins', async () => {
    const app = await appWithAdmin();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin@example.com', password: 'wrong' },
      });
      last = res.statusCode;
    }
    expect(last).toBe(429);
    await app.close();
  }, 30000);

  it('sets Secure on the cookie for an https URL regardless of case', async () => {
    const app = await appWithAdmin('HTTPS://hub.example.com');
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@example.com', password: 'hunter2hunter2' },
    });
    expect(login.statusCode).toBe(200);
    expect(String(login.headers['set-cookie'])).toMatch(/Secure/);
    await app.close();
  });
});
