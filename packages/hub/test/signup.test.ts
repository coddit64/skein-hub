import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import type { Mailer, MailMessage } from '../src/services/mailer.js';

class RecordingMailer implements Mailer {
  sent: MailMessage[] = [];
  async send(message: MailMessage) {
    this.sent.push(message);
    return { id: `m${this.sent.length}` };
  }
}

async function setup() {
  const mailer = new RecordingMailer();
  const app = await buildApp(
    {
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      signupEnabled: true,
      resendApiKey: 're_test',
      mailFrom: 'no-reply@example.com',
    },
    { mailer },
  );
  return { app, mailer };
}

function codeFrom(mailer: RecordingMailer): string {
  return mailer.sent[0].text.match(/\b(\d{6})\b/)![1];
}

describe('public signup', () => {
  it('signs up, verifies, and signs in', async () => {
    const { app, mailer } = await setup();
    const signup = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: ' Owner@Acme.Test ', password: 'password-12345' },
    });
    expect(signup.statusCode).toBe(200);
    expect(mailer.sent[0].to).toBe('owner@acme.test');
    const verify = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup/verify',
      payload: { email: 'owner@acme.test', code: codeFrom(mailer) },
    });
    expect(verify.statusCode).toBe(200);
    const cookie = verify.headers['set-cookie'] as string;
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('owner@acme.test');
    const row = app.sqlite
      .prepare(
        'SELECT t.status, u.email_verified_at FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.email=?',
      )
      .get('owner@acme.test') as { status: string; email_verified_at: string };
    expect(row.status).toBe('active');
    expect(row.email_verified_at).toBeTruthy();
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM pending_signups').get()).toEqual({ c: 0 });
    await app.close();
  });

  it('rejects a disposable email domain before creating a pending signup', async () => {
    const { app, mailer } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'user@mailinator.com', password: 'password-12345' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'disposable email addresses are not allowed' });
    expect(mailer.sent).toHaveLength(0);
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM pending_signups').get()).toEqual({ c: 0 });
    await app.close();
  });

  it('rejects a wrong code and caps attempts', async () => {
    const { app } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'a@e.com', password: 'password-12345' },
    });
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/verify',
        payload: { email: 'a@e.com', code: '000000' },
      });
      expect(res.statusCode).toBe(400);
    }
    const after = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup/verify',
      payload: { email: 'a@e.com', code: '000000' },
    });
    expect(after.statusCode).toBe(429);
    await app.close();
  });

  it('refuses a duplicate verified email and disabled signup', async () => {
    const { app, mailer } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'a@e.com', password: 'password-12345' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup/verify',
      payload: { email: 'a@e.com', code: codeFrom(mailer) },
    });
    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'A@E.com', password: 'password-12345' },
    });
    expect(duplicate.statusCode).toBe(409);
    const disabled = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      signupEnabled: false,
    });
    expect(
      (await disabled.inject({ method: 'POST', url: '/api/v1/auth/signup', payload: {} })).statusCode,
    ).toBe(404);
    await disabled.close();
    await app.close();
  });

  it('enforces the resend cooldown for a pending signup', async () => {
    const { app } = await setup();
    const payload = { name: 'acme', email: 'a@e.com', password: 'password-12345' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/signup', payload })).statusCode).toBe(
      200,
    );
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/signup', payload })).statusCode).toBe(
      429,
    );
    await app.close();
  });

  it('signs in with a differently-cased email', async () => {
    const { app, mailer } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'Owner@Acme.Test', password: 'password-12345' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup/verify',
      payload: { email: 'owner@acme.test', code: codeFrom(mailer) },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: ' Owner@Acme.Test ', password: 'password-12345' },
    });
    expect(login.statusCode).toBe(200);
    await app.close();
  });

  it('keeps the pending signup after expiry so resend can rotate it', async () => {
    const { app, mailer } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'a@e.com', password: 'password-12345' },
    });
    const past = new Date(Date.now() - 60_000).toISOString();
    app.sqlite
      .prepare('UPDATE pending_signups SET expires_at = ?, last_sent_at = ? WHERE email = ?')
      .run(past, past, 'a@e.com');
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/verify',
        payload: { email: 'a@e.com', code: codeFrom(mailer) },
      })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/resend',
        payload: { email: 'a@e.com' },
      })).statusCode,
    ).toBe(200);
    expect(mailer.sent).toHaveLength(2);
    const fresh = mailer.sent[1].text.match(/\b(\d{6})\b/)![1];
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/verify',
        payload: { email: 'a@e.com', code: fresh },
      })).statusCode,
    ).toBe(200);
    await app.close();
  });

  it('accepts a code only once', async () => {
    const { app, mailer } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { name: 'acme', email: 'a@e.com', password: 'password-12345' },
    });
    const code = codeFrom(mailer);
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/verify',
        payload: { email: 'a@e.com', code },
      })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/verify',
        payload: { email: 'a@e.com', code },
      })).statusCode,
    ).toBe(400);
    await app.close();
  });

  it('allows the public signup flow when CSRF is enabled', async () => {
    const mailer = new RecordingMailer();
    const app = await buildApp(
      {
        port: 0,
        publicUrl: 'http://localhost',
        dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
        sessionSecret: 'x'.repeat(32),
        signupEnabled: true,
        resendApiKey: 're_test',
        mailFrom: 'no-reply@example.com',
        csrf: true,
      },
      { mailer },
    );
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup',
        payload: { name: 'acme', email: 'a@e.com', password: 'password-12345' },
      })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signup/verify',
        payload: { email: 'a@e.com', code: codeFrom(mailer) },
      })).statusCode,
    ).toBe(200);
    await app.close();
  });
});
