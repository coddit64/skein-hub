import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';

it('backfills verified users and creates lifecycle tables', async () => {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'admin@example.com',
    adminPassword: 'password12345',
    signupEnabled: false,
  });
  const user = app.sqlite
    .prepare('SELECT email_verified_at FROM users WHERE email = ?')
    .get('admin@example.com') as { email_verified_at: string | null };
  expect(user.email_verified_at).toBeTruthy();
  const tenant = app.sqlite.prepare('SELECT status FROM tenants').get() as { status: string };
  expect(tenant.status).toBe('active');
  expect(
    app.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pending_signups'").get(),
  ).toBeTruthy();
  expect(
    app.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='account_deletions'").get(),
  ).toBeTruthy();
  await app.close();
});
