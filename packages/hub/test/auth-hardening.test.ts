import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSync } from 'otplib';
import { buildApp } from '../src/app.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'https://hub.example.com',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
    csrf: true,
  });
  return app;
}

function cookies(headers: Record<string, unknown>): { jar: string; csrf: string; session: string } {
  const raw = headers['set-cookie'];
  const list = (Array.isArray(raw) ? raw : [String(raw ?? '')]) as string[];
  const pairs = list.map((entry) => entry.split(';')[0]);
  const find = (name: string) => {
    const pair = pairs.find((p) => p.startsWith(`${name}=`));
    return pair ? pair.slice(name.length + 1) : '';
  };
  return { jar: pairs.join('; '), csrf: find('skein_csrf'), session: find('skein_session') };
}

async function login(app: Awaited<ReturnType<typeof setup>>, extra: Record<string, unknown> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123', ...extra },
  });
}

describe('auth hardening', () => {
  it('enforces csrf and origin checks on state-changing API calls', async () => {
    const app = await setup();
    const res = await login(app);
    expect(res.statusCode).toBe(200);
    const c = cookies(res.headers);
    expect(c.csrf).toBeTruthy();

    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: { cookie: c.jar },
      payload: { hostId: 'nope', prompt: 'x' },
    });
    expect(noCsrf.statusCode).toBe(403);

    const badOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: { cookie: c.jar, 'x-csrf-token': c.csrf, origin: 'https://evil.example' },
      payload: { hostId: 'nope', prompt: 'x' },
    });
    expect(badOrigin.statusCode).toBe(403);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: { cookie: c.jar, 'x-csrf-token': c.csrf, origin: 'https://hub.example.com' },
      payload: { hostId: 'nope', prompt: 'x' },
    });
    expect(ok.statusCode).toBe(400);
    await app.close();
  });

  it('rejects tampered session cookies and sets security headers', async () => {
    const app = await setup();
    const res = await login(app);
    const c = cookies(res.headers);
    const tampered = `${c.session}x`;
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: `skein_session=${tampered}` },
    });
    expect(me.statusCode).toBe(401);

    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.headers['content-security-policy']).toContain("default-src 'self'");
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['strict-transport-security']).toContain('max-age=31536000');
    await app.close();
  });

  it('requires a TOTP code once enrolled', async () => {
    const app = await setup();
    const res = await login(app);
    const c = cookies(res.headers);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/totp/setup',
      headers: { cookie: c.jar, 'x-csrf-token': c.csrf },
    });
    expect(setupRes.statusCode).toBe(200);
    const { secret } = setupRes.json() as { secret: string };

    const enable = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/totp/enable',
      headers: { cookie: c.jar, 'x-csrf-token': c.csrf },
      payload: { code: generateSync({ secret }) },
    });
    expect(enable.statusCode).toBe(200);

    expect((await login(app)).statusCode).toBe(401);
    expect(
      (await login(app, { code: generateSync({ secret }) })).statusCode,
    ).toBe(200);
    await app.close();
  });
});
