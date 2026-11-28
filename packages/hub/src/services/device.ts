import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';
import { hashToken, newToken } from './tokens.js';
import { recordAudit } from './audit.js';
import { sendHostsList } from '../ws/handler.js';

const TTL_MS = 15 * 60 * 1000;
const CLEANUP_GRACE_MS = 5 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function normalizeCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function hashDeviceCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

// The user code is a bearer capability during its short window, so only its hash is stored.
function hashUserCode(code: string): string {
  return createHash('sha256').update(normalizeCode(code)).digest('hex');
}

function makeUserCode(): string {
  const bytes = randomBytes(12);
  let raw = '';
  for (const byte of bytes) raw += ALPHABET[byte % ALPHABET.length];
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function makeUniqueUserCode(sqlite: Database.Database): string {
  for (let i = 0; i < 10; i++) {
    const code = makeUserCode();
    const clash = sqlite
      .prepare("SELECT 1 FROM device_sessions WHERE user_code = ? AND status = 'pending'")
      .get(hashUserCode(code));
    if (!clash) return code;
  }
  throw new Error('could not allocate a unique device code');
}

export type DeviceStart = {
  name: string;
  hostname: string;
  os: string;
  arch: string;
  pubkey: string;
};

export function startDevice(
  sqlite: Database.Database,
  input: DeviceStart,
  publicUrl: string,
): { deviceCode: string; userCode: string; verificationUrl: string; interval: number; expiresAt: string } {
  const deviceCode = randomBytes(32).toString('base64url');
  const userCode = makeUniqueUserCode(sqlite);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TTL_MS).toISOString();
  sqlite
    .prepare(
      `INSERT INTO device_sessions (device_code_hash, user_code, name, hostname, os, arch, pubkey,
        status, created_at, expires_at, interval_s)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 2)`,
    )
    .run(
      hashDeviceCode(deviceCode),
      hashUserCode(userCode),
      input.name,
      input.hostname,
      input.os,
      input.arch,
      input.pubkey,
      now.toISOString(),
      expiresAt,
    );
  return {
    deviceCode,
    userCode,
    verificationUrl: `${publicUrl.replace(/\/$/, '')}/device?code=${encodeURIComponent(userCode)}`,
    interval: 2,
    expiresAt,
  };
}

export type DevicePollResult =
  | { status: 'pending' }
  | { status: 'approved'; hostId: string; token: string }
  | { status: 'approved' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'unknown' };

export function pollDevice(sqlite: Database.Database, deviceCode: string): DevicePollResult {
  const codeHash = hashDeviceCode(deviceCode);
  const row = sqlite
    .prepare(
      `SELECT d.status, d.host_id, d.tenant_id, d.token_issued, d.expires_at,
              t.status AS tenant_status
       FROM device_sessions d LEFT JOIN tenants t ON t.id = d.tenant_id
       WHERE d.device_code_hash = ?`,
    )
    .get(codeHash) as
    | {
        status: string;
        host_id: string | null;
        tenant_id: string | null;
        token_issued: number;
        expires_at: string;
        tenant_status: string | null;
      }
    | undefined;
  if (!row) return { status: 'unknown' };
  if (row.status === 'pending' && row.expires_at <= new Date().toISOString()) {
    sqlite.prepare("UPDATE device_sessions SET status = 'expired' WHERE device_code_hash = ?").run(codeHash);
    return { status: 'expired' };
  }
  if (row.status === 'pending') return { status: 'pending' };
  if (row.status === 'denied') return { status: 'denied' };
  if (row.status !== 'approved') return { status: 'expired' };
  if (row.tenant_status !== 'active') return { status: 'denied' };

  // The host token is generated on the first poll and stored only as a hash. A host that never
  // polls therefore leaves no usable token at rest.
  if (row.host_id && row.tenant_id && row.token_issued === 0) {
    const token = newToken();
    try {
      sqlite.transaction(() => {
        // Claim the one-time issuance first; a concurrent poll must not mint a second token.
        const claimed = sqlite
          .prepare(
            'UPDATE device_sessions SET token_issued = 1, token = NULL WHERE device_code_hash = ? AND token_issued = 0',
          )
          .run(codeHash);
        if (claimed.changes !== 1) throw new Error('already-issued');
        const updated = sqlite
          .prepare('UPDATE hosts SET token_hash = ? WHERE id = ? AND tenant_id = ?')
          .run(hashToken(token), row.host_id, row.tenant_id);
        if (updated.changes !== 1) throw new Error('host-unavailable');
      })();
    } catch (err) {
      if (String(err).includes('already-issued')) return { status: 'approved' };
      if (String(err).includes('host-unavailable')) return { status: 'denied' };
      throw err;
    }
    return { status: 'approved', hostId: row.host_id, token };
  }
  return { status: 'approved' };
}

export function approveDevice(
  sqlite: Database.Database,
  tenantId: string,
  userId: string,
  userCode: string,
): { status: 'approved'; hostId: string } | { status: 'not-found' } | { status: 'conflict' } {
  const tenant = sqlite
    .prepare('SELECT status FROM tenants WHERE id = ?')
    .get(tenantId) as { status: string } | undefined;
  if (!tenant || tenant.status !== 'active') return { status: 'not-found' };

  const now = new Date().toISOString();
  const row = sqlite
    .prepare(
      `SELECT device_code_hash, name, hostname, os, arch, pubkey, tenant_id
       FROM device_sessions
       WHERE user_code = ? AND status = 'pending' AND expires_at > ?
         AND (tenant_id IS NULL OR tenant_id = ?)`,
    )
    .get(hashUserCode(userCode), now, tenantId) as
    | {
        device_code_hash: string;
        name: string;
        hostname: string;
        os: string;
        arch: string;
        pubkey: string;
        tenant_id: string | null;
      }
    | undefined;
  if (!row) return { status: 'not-found' };

  const hostId = newId();
  // A random placeholder keeps the host row unusable until the first poll replaces this hash.
  const placeholderHash = hashToken(randomBytes(32).toString('base64url'));
  try {
    sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO hosts (id, tenant_id, name, hostname, os, arch, pubkey, token_hash, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offline', ?)`,
        )
        .run(hostId, tenantId, row.name, row.hostname, row.os, row.arch, row.pubkey, placeholderHash, now);
      const updated = sqlite
        .prepare(
          `UPDATE device_sessions SET status = 'approved', tenant_id = ?, host_id = ?, token = NULL,
            token_issued = 0, approved_by = ?
           WHERE device_code_hash = ? AND status = 'pending'`,
        )
        .run(tenantId, hostId, userId, row.device_code_hash);
      if (updated.changes !== 1) throw new Error('device-not-pending');
    })();
  } catch (err) {
    if (String(err).includes('device-not-pending')) return { status: 'not-found' };
    if (String(err).includes('UNIQUE')) return { status: 'conflict' };
    throw err;
  }

  recordAudit(sqlite, {
    tenantId,
    actor: userId,
    action: 'host.join',
    target: hostId,
    detail: { name: row.name, via: 'device' },
  });
  sendHostsList(sqlite, tenantId);
  return { status: 'approved', hostId };
}

export function denyDevice(
  sqlite: Database.Database,
  tenantId: string,
  userId: string,
  userCode: string,
): boolean {
  const result = sqlite
    .prepare(
      `UPDATE device_sessions SET status = 'denied', approved_by = ?
       WHERE user_code = ? AND status = 'pending' AND expires_at > ?
         AND (tenant_id IS NULL OR tenant_id = ?)`,
    )
    .run(userId, hashUserCode(userCode), new Date().toISOString(), tenantId);
  return result.changes > 0;
}

/**
 * Remove expired device sessions. Approved sessions whose token was never issued also remove the
 * placeholder host row, so abandoned approvals do not leave unusable hosts in the fleet.
 */
export function cleanupDeviceSessions(
  sqlite: Database.Database,
  now: Date = new Date(),
): { sessions: number; hosts: number } {
  const cutoff = new Date(now.getTime() - CLEANUP_GRACE_MS).toISOString();
  let sessions = 0;
  let hosts = 0;
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `DELETE FROM outbox WHERE host_id IN (
           SELECT host_id FROM device_sessions
           WHERE status = 'approved' AND token_issued = 0 AND host_id IS NOT NULL
             AND expires_at < ?
         )`,
      )
      .run(cutoff);
    hosts = sqlite
      .prepare(
        `DELETE FROM hosts WHERE id IN (
           SELECT host_id FROM device_sessions
           WHERE status = 'approved' AND token_issued = 0 AND host_id IS NOT NULL
             AND expires_at < ?
         )`,
      )
      .run(cutoff).changes;
    sessions = sqlite.prepare('DELETE FROM device_sessions WHERE expires_at < ?').run(cutoff).changes;
  })();
  return { sessions, hosts };
}
