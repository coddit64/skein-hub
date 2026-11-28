import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';
import {
  hashOtp,
  normalizeEmail,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  verifyOtpHash,
} from './verification.js';

type PendingRow = {
  email: string;
  password_hash: string;
  tenant_name: string;
  code_hash: string;
  attempts: number;
  created_at: string;
  expires_at: string;
  last_sent_at: string;
};

export type PendingSignupInput = {
  email: string;
  passwordHash: string;
  tenantName: string;
  code: string;
  secret: string;
  now?: Date;
};

export type VerifySignupResult =
  | { tenantId: string; userId: string }
  | { error: 'missing' | 'expired' | 'attempts' | 'invalid' | 'duplicate' };

export function createPendingSignup(
  sqlite: Database.Database,
  input: PendingSignupInput,
): void {
  const email = normalizeEmail(input.email);
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();
  sqlite
    .prepare(
      `INSERT INTO pending_signups
         (email, password_hash, tenant_name, code_hash, attempts, created_at, expires_at, last_sent_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT (email) DO UPDATE SET
         password_hash = excluded.password_hash,
         tenant_name = excluded.tenant_name,
         code_hash = excluded.code_hash,
         attempts = 0,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at,
         last_sent_at = excluded.last_sent_at`,
    )
    .run(
      email,
      input.passwordHash,
      input.tenantName,
      hashOtp(input.secret, email, input.code),
      now.toISOString(),
      expiresAt,
      now.toISOString(),
    );
}

export function verifyPendingSignup(
  sqlite: Database.Database,
  input: { email: string; code: string; secret: string; now?: Date },
): VerifySignupResult {
  const email = normalizeEmail(input.email);
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const row = sqlite
    .prepare('SELECT * FROM pending_signups WHERE email = ?')
    .get(email) as PendingRow | undefined;
  if (!row) return { error: 'missing' };
  if (row.expires_at <= nowIso) {
    return { error: 'expired' };
  }

  const attempts = row.attempts + 1;
  if (attempts > OTP_MAX_ATTEMPTS) {
    return { error: 'attempts' };
  }
  if (!verifyOtpHash(input.secret, email, input.code, row.code_hash)) {
    sqlite.prepare('UPDATE pending_signups SET attempts = ? WHERE email = ?').run(attempts, email);
    return { error: 'invalid' };
  }

  if (sqlite.prepare('SELECT 1 FROM users WHERE lower(email) = ?').get(email)) {
    sqlite.prepare('DELETE FROM pending_signups WHERE email = ?').run(email);
    return { error: 'duplicate' };
  }

  const tenantId = newId();
  const userId = newId();
  try {
    sqlite.transaction(() => {
      sqlite
        .prepare('INSERT INTO tenants (id, name, created_at, status) VALUES (?, ?, ?, ?)')
        .run(tenantId, row.tenant_name, nowIso, 'active');
      sqlite
        .prepare(
          `INSERT INTO users
             (id, tenant_id, email, password_hash, created_at, email_verified_at, tenant_admin)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
        )
        .run(userId, tenantId, email, row.password_hash, nowIso, nowIso);
      sqlite.prepare('DELETE FROM pending_signups WHERE email = ?').run(email);
    })();
  } catch (err) {
    if (String(err).includes('UNIQUE')) return { error: 'duplicate' };
    throw err;
  }
  return { tenantId, userId };
}

export function cleanupPendingSignups(
  sqlite: Database.Database,
  now: Date = new Date(),
): number {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  return sqlite.prepare('DELETE FROM pending_signups WHERE expires_at < ?').run(cutoff).changes;
}
