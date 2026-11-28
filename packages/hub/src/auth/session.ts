import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';

export const SESSION_COOKIE = 'skein_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function signSession(secret: string, token: string): string {
  const signature = createHmac('sha256', secret).update(token).digest('base64url');
  return `${token}.${signature}`;
}

export function parseSession(secret: string, value: string | undefined): string | null {
  if (!value) return null;
  const index = value.lastIndexOf('.');
  if (index <= 0) return null;
  const token = value.slice(0, index);
  const given = Buffer.from(value.slice(index + 1));
  const expected = Buffer.from(createHmac('sha256', secret).update(token).digest('base64url'));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return token;
}

export function createSession(
  sqlite: Database.Database,
  userId: string,
  ttlMs: number = SESSION_TTL_MS,
): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  sqlite
    .prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), userId, hashToken(token), expiresAt, now.toISOString());
  return { token, expiresAt };
}

export type SessionUser = {
  id: string;
  email: string;
  tenantId: string;
  tenantStatus: string;
  emailVerifiedAt: string | null;
  platformAdmin: boolean;
  tenantAdmin: boolean;
};

export function findSessionUser(
  sqlite: Database.Database,
  token: string,
): SessionUser | null {
  const row = sqlite
    .prepare(
      `SELECT u.id AS id, u.email AS email, u.tenant_id AS tenant_id,
              u.email_verified_at AS email_verified_at, u.platform_admin AS platform_admin,
              u.tenant_admin AS tenant_admin, t.status AS tenant_status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN tenants t ON t.id = u.tenant_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token), new Date().toISOString()) as
    | {
        id: string;
        email: string;
        tenant_id: string;
        email_verified_at: string | null;
        platform_admin: number;
        tenant_admin: number;
        tenant_status: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    tenantId: row.tenant_id,
    tenantStatus: row.tenant_status,
    emailVerifiedAt: row.email_verified_at,
    platformAdmin: row.platform_admin === 1,
    tenantAdmin: row.tenant_admin === 1,
  };
}

export function deleteSession(sqlite: Database.Database, token: string): void {
  sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
