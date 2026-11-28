import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';
import { hashPassword } from '../auth/password.js';
import type { HubConfig } from '../config.js';

export async function createAdmin(
  sqlite: Database.Database,
  email: string,
  password: string,
): Promise<{ tenantId: string; userId: string }> {
  const normalized = email.trim().toLowerCase();
  const count = (sqlite.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (count > 0) throw new Error('users already exist');

  const tenantId = newId();
  const userId = newId();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(password);

  sqlite.transaction(() => {
    sqlite
      .prepare('INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)')
      .run(tenantId, 'default', now);
    sqlite
      .prepare('INSERT INTO users (id, tenant_id, email, password_hash, created_at, email_verified_at, platform_admin, tenant_admin) VALUES (?, ?, ?, ?, ?, ?, 1, 1)')
      .run(userId, tenantId, normalized, passwordHash, now, now);
  })();
  return { tenantId, userId };
}

export async function createTenantWithAdmin(
  sqlite: Database.Database,
  name: string,
  email: string,
  password: string,
): Promise<{ tenantId: string; userId: string }> {
  const normalized = email.trim().toLowerCase();
  const existing = sqlite
    .prepare('SELECT 1 FROM users WHERE lower(email) = ?')
    .get(normalized);
  if (existing) throw new Error('email already exists');

  const tenantId = newId();
  const userId = newId();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(password);
  sqlite.transaction(() => {
    sqlite
      .prepare('INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)')
      .run(tenantId, name, now);
    sqlite
      .prepare('INSERT INTO users (id, tenant_id, email, password_hash, created_at, email_verified_at, platform_admin, tenant_admin) VALUES (?, ?, ?, ?, ?, ?, 0, 1)')
      .run(userId, tenantId, normalized, passwordHash, now, now);
  })();
  return { tenantId, userId };
}

export async function addUser(
  sqlite: Database.Database,
  tenantName: string,
  email: string,
  password: string,
): Promise<{ tenantId: string; userId: string }> {
  const normalized = email.trim().toLowerCase();
  const tenant = sqlite
    .prepare('SELECT id FROM tenants WHERE name = ? OR id = ?')
    .get(tenantName, tenantName) as { id: string } | undefined;
  if (!tenant) throw new Error('tenant not found');
  const existing = sqlite
    .prepare('SELECT 1 FROM users WHERE lower(email) = ?')
    .get(normalized);
  if (existing) throw new Error('email already exists');

  const userId = newId();
  const passwordHash = await hashPassword(password);
  const now = new Date().toISOString();
  sqlite
    .prepare('INSERT INTO users (id, tenant_id, email, password_hash, created_at, email_verified_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, tenant.id, normalized, passwordHash, now, now);
  return { tenantId: tenant.id, userId };
}

export async function bootstrapAdmin(cfg: HubConfig, sqlite: Database.Database): Promise<void> {
  if (!cfg.adminEmail || !cfg.adminPassword) return;
  const count = (sqlite.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (count > 0) return;
  await createAdmin(sqlite, cfg.adminEmail, cfg.adminPassword);
}
