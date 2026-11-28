import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import type { Mailer, MailMessage } from '../src/services/mailer.js';
import { artifactLimits, artifactPath } from '../src/services/artifacts.js';
import { purgeDeletedTenants } from '../src/services/deletion.js';
import { generateHostKeypair } from '@skein/shared';

class RecordingMailer implements Mailer {
  sent: MailMessage[] = [];
  async send(message: MailMessage) {
    this.sent.push(message);
    return { id: `m${this.sent.length}` };
  }
}

async function setup() {
  const mailer = new RecordingMailer();
  const dbPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db');
  const app = await buildApp(
    {
      port: 0,
      publicUrl: 'http://localhost',
      dbPath,
      sessionSecret: 'x'.repeat(32),
      adminEmail: 'admin@example.com',
      adminPassword: 'password12345',
      signupEnabled: false,
    },
    { mailer },
  );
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
  const cookie = ownerLogin.headers['set-cookie'] as string;
  const joinCode = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/join-codes',
    headers: { cookie },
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
  const hostId = joined.json().hostId as string;

  const limits = artifactLimits(app.cfg);
  const sha = 'a'.repeat(64);
  const blobPath = artifactPath(limits, sha);
  mkdirSync(join(limits.dir, 'blobs'), { recursive: true });
  writeFileSync(blobPath, 'blob');
  const now = new Date();
  app.sqlite
    .prepare(
      `INSERT INTO artifacts
         (id, tenant_id, host_id, task_id, name, size, sha256, mime, created_at, expires_at, origin)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'portal')`,
    )
    .run(
      'a1',
      tenantId,
      hostId,
      'file.txt',
      4,
      sha,
      'text/plain',
      now.toISOString(),
      new Date(now.getTime() + 86_400_000).toISOString(),
    );

  return { app, mailer, tenantId, hostId, cookie, blobPath, adminCookie };
}

function tokenFrom(text: string, name: 'token' | 'cancel'): string {
  return text.match(new RegExp(`${name}=([A-Za-z0-9_-]+)`))![1];
}

describe('account deletion', () => {
  it('schedules a tenant deletion, revokes hosts, and cancels', async () => {
    const { app, mailer, tenantId, hostId, cookie } = await setup();
    const request = await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/request',
      headers: { cookie },
      payload: { password: 'acme-password-123' },
    });
    expect(request.statusCode).toBe(200);
    expect(mailer.sent.at(-1)!.text).toContain('#token=');
    const confirmToken = tokenFrom(mailer.sent.at(-1)!.text, 'token');
    const confirm = await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/confirm',
      payload: { token: confirmToken },
    });
    expect(confirm.statusCode).toBe(200);
    const tenant = app.sqlite
      .prepare('SELECT status, purge_after FROM tenants WHERE id=?')
      .get(tenantId) as { status: string; purge_after: string };
    expect(tenant.status).toBe('pending_deletion');
    expect(tenant.purge_after).toBeTruthy();
    expect(
      app.sqlite
        .prepare(
          'SELECT COUNT(*) c FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id = ?)',
        )
        .get(tenantId),
    ).toEqual({ c: 0 });
    const host = app.sqlite
      .prepare('SELECT revoked_at FROM hosts WHERE id=?')
      .get(hostId) as { revoked_at: string | null };
    expect(host.revoked_at).toBeTruthy();

    expect(mailer.sent.at(-1)!.text).toContain('#cancel=');
    const cancelToken = tokenFrom(mailer.sent.at(-1)!.text, 'cancel');
    const cancel = await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/cancel',
      payload: { token: cancelToken },
    });
    expect(cancel.statusCode).toBe(200);
    expect(
      (app.sqlite.prepare('SELECT status FROM tenants WHERE id=?').get(tenantId) as { status: string }).status,
    ).toBe('active');
    await app.close();
  });

  it('lets a non-admin delete only their own login', async () => {
    const { app, mailer, tenantId, adminCookie } = await setup();
    const added = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie: adminCookie },
      payload: { tenantId, email: 'ops@acme.test', password: 'ops-password-1234' },
    });
    expect(added.statusCode).toBe(200);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ops@acme.test', password: 'ops-password-1234' },
    });
    const cookie = login.headers['set-cookie'] as string;
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/request',
      headers: { cookie },
      payload: { password: 'ops-password-1234' },
    });
    const confirm = await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/confirm',
      payload: { token: tokenFrom(mailer.sent.at(-1)!.text, 'token') },
    });
    expect(confirm.statusCode).toBe(200);
    expect(app.sqlite.prepare('SELECT 1 FROM users WHERE email=?').get('ops@acme.test')).toBeUndefined();
    expect(
      (app.sqlite.prepare('SELECT status FROM tenants WHERE id=?').get(tenantId) as { status: string }).status,
    ).toBe('active');
    await app.close();
  });

  it('purges tenant rows and unreferenced blobs after the grace period', async () => {
    const { app, mailer, tenantId, cookie, blobPath } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/request',
      headers: { cookie },
      payload: { password: 'acme-password-123' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/confirm',
      payload: { token: tokenFrom(mailer.sent.at(-1)!.text, 'token') },
    });
    app.sqlite
      .prepare('UPDATE tenants SET purge_after=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), tenantId);
    expect(purgeDeletedTenants(app.sqlite, app.cfg)).toBe(1);
    expect(app.sqlite.prepare('SELECT 1 FROM tenants WHERE id=?').get(tenantId)).toBeUndefined();
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM users WHERE tenant_id=?').get(tenantId)).toEqual({ c: 0 });
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM hosts WHERE tenant_id=?').get(tenantId)).toEqual({ c: 0 });
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM artifacts WHERE tenant_id=?').get(tenantId)).toEqual({ c: 0 });
    expect(existsSync(blobPath)).toBe(false);
    expect(app.sqlite.prepare("SELECT 1 FROM audit_log WHERE action='tenant.purge'").get()).toBeTruthy();
    await app.close();
  });

  it('does not let another user pending request block the tenant admin', async () => {
    const { app, tenantId, adminCookie, cookie } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie: adminCookie },
      payload: { tenantId, email: 'ops@acme.test', password: 'ops-password-1234' },
    });
    const opsLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ops@acme.test', password: 'ops-password-1234' },
    });
    const opsCookie = opsLogin.headers['set-cookie'] as string;
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/account/deletion/request',
        headers: { cookie: opsCookie },
        payload: { password: 'ops-password-1234' },
      })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/account/deletion/request',
        headers: { cookie },
        payload: { password: 'acme-password-123' },
      })).statusCode,
    ).toBe(200);
    await app.close();
  });

  it('allows a new request after a confirmation token expires', async () => {
    const { app, cookie } = await setup();
    const request = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/account/deletion/request',
        headers: { cookie },
        payload: { password: 'acme-password-123' },
      });
    expect((await request()).statusCode).toBe(200);
    app.sqlite
      .prepare('UPDATE account_deletions SET created_at = ?')
      .run(new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString());
    expect((await request()).statusCode).toBe(200);
    await app.close();
  });

  it('rejects a confirmation token after it was used', async () => {
    const { app, mailer, cookie } = await setup();
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/request',
      headers: { cookie },
      payload: { password: 'acme-password-123' },
    });
    const token = tokenFrom(mailer.sent.at(-1)!.text, 'token');
    const confirm = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/account/deletion/confirm',
        payload: { token },
      });
    expect((await confirm()).statusCode).toBe(200);
    expect((await confirm()).statusCode).toBe(400);
    await app.close();
  });

  it('keeps a shared artifact blob until the last tenant is purged', async () => {
    const { app, mailer, tenantId, adminCookie, cookie, blobPath } = await setup();
    const createdB = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/tenants',
      headers: { cookie: adminCookie },
      payload: { name: 'beta', email: 'owner@beta.test', password: 'beta-password-123' },
    });
    const tenantB = createdB.json().tenantId as string;
    const loginB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'owner@beta.test', password: 'beta-password-123' },
    });
    const cookieB = loginB.headers['set-cookie'] as string;
    const joinCodeB = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/join-codes',
      headers: { cookie: cookieB },
    });
    const { publicKey } = generateHostKeypair();
    const joinedB = await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      payload: {
        code: joinCodeB.json().code,
        name: 'b1',
        hostname: 'b1',
        os: 'linux',
        arch: 'x64',
        pubkey: publicKey,
      },
    });
    const hostB = joinedB.json().hostId as string;
    const now = new Date();
    app.sqlite
      .prepare(
        `INSERT INTO artifacts
           (id, tenant_id, host_id, task_id, name, size, sha256, mime, created_at, expires_at, origin)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'portal')`,
      )
      .run(
        'b1',
        tenantB,
        hostB,
        'file.txt',
        4,
        'a'.repeat(64),
        'text/plain',
        now.toISOString(),
        new Date(now.getTime() + 86_400_000).toISOString(),
      );

    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/request',
      headers: { cookie },
      payload: { password: 'acme-password-123' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/confirm',
      payload: { token: tokenFrom(mailer.sent.at(-1)!.text, 'token') },
    });
    app.sqlite
      .prepare('UPDATE tenants SET purge_after=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), tenantId);
    expect(purgeDeletedTenants(app.sqlite, app.cfg)).toBe(1);
    expect(existsSync(blobPath)).toBe(true);

    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/request',
      headers: { cookie: cookieB },
      payload: { password: 'beta-password-123' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/confirm',
      payload: { token: tokenFrom(mailer.sent.at(-1)!.text, 'token') },
    });
    app.sqlite
      .prepare('UPDATE tenants SET purge_after=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), tenantB);
    expect(purgeDeletedTenants(app.sqlite, app.cfg)).toBe(1);
    expect(existsSync(blobPath)).toBe(false);
    await app.close();
  });

  it('confirms and cancels without a CSRF cookie', async () => {
    const mailer = new RecordingMailer();
    const app = await buildApp(
      {
        port: 0,
        publicUrl: 'http://localhost',
        dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
        sessionSecret: 'x'.repeat(32),
        adminEmail: 'admin@example.com',
        adminPassword: 'password12345',
        signupEnabled: false,
        csrf: true,
      },
      { mailer },
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@example.com', password: 'password12345' },
    });
    const raw = login.headers['set-cookie'];
    const list = (Array.isArray(raw) ? raw : [String(raw ?? '')]) as string[];
    const pairs = list.map((entry) => entry.split(';')[0]);
    const jar = pairs.join('; ');
    const csrf = pairs.find((pair) => pair.startsWith('skein_csrf='))!.split('=')[1];
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/account/deletion/request',
        headers: { cookie: jar, 'x-csrf-token': csrf },
        payload: { password: 'password12345' },
      })).statusCode,
    ).toBe(200);
    const confirm = await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/confirm',
      payload: { token: tokenFrom(mailer.sent.at(-1)!.text, 'token') },
    });
    expect(confirm.statusCode).toBe(200);
    const cancel = await app.inject({
      method: 'POST',
      url: '/api/v1/account/deletion/cancel',
      payload: { token: tokenFrom(mailer.sent.at(-1)!.text, 'cancel') },
    });
    expect(cancel.statusCode).toBe(200);
    await app.close();
  });

  it('throttles repeated wrong passwords on the deletion request', async () => {
    const { app, cookie } = await setup();
    for (let i = 0; i < 5; i++) {
      expect(
        (await app.inject({
          method: 'POST',
          url: '/api/v1/account/deletion/request',
          headers: { cookie },
          payload: { password: 'wrong-password' },
        })).statusCode,
      ).toBe(400);
    }
    expect(
      (await app.inject({
        method: 'POST',
        url: '/api/v1/account/deletion/request',
        headers: { cookie },
        payload: { password: 'wrong-password' },
      })).statusCode,
    ).toBe(429);
    await app.close();
  });
});
