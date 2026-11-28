import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateJoinCode(length = 8): string {
  let out = '';
  const bytes = randomBytes(length);
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export function createJoinCode(
  sqlite: Database.Database,
  opts: { tenantId: string; createdBy: string; ttlMs?: number },
): { code: string; expiresAt: string } {
  const code = generateJoinCode();
  const expiresAt = new Date(Date.now() + (opts.ttlMs ?? 15 * 60 * 1000)).toISOString();
  sqlite
    .prepare('INSERT INTO join_codes (code_hash, tenant_id, created_by, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(code), opts.tenantId, opts.createdBy, expiresAt);
  return { code, expiresAt };
}
