import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { hostFingerprint, newId } from '@skein/shared';
import { hashToken, newToken } from './tokens.js';
import { recordAudit } from './audit.js';
import { sendHostsList } from '../ws/handler.js';

const TTL_MS = 15 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function normalizeCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function hashDeviceCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

function makeUserCode(): string {
  const bytes = randomBytes(8);
  let raw = '';
  for (const byte of bytes) raw += ALPHABET[byte % ALPHABET.length];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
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
  let userCode = makeUserCode();
  for (let i = 0; i < 5; i++) {
    const clash = sqlite
      .prepare("SELECT 1 FROM device_sessions WHERE user_code = ? AND status = 'pending'")
      .get(userCode);
    if (!clash) break;
    userCode = makeUserCode();
  }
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
      userCode,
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
  const row = sqlite
    .prepare(
      `SELECT d.status, d.host_id, d.token, d.expires_at, t.status AS tenant_status
       FROM device_sessions d LEFT JOIN tenants t ON t.id = d.tenant_id
       WHERE d.device_code_hash = ?`,
    )
    .get(hashDeviceCode(deviceCode)) as
    | {
        status: string;
        host_id: string | null;
        token: string | null;
        expires_at: string;
        tenant_status: string | null;
      }
    | undefined;
  if (!row) return { status: 'unknown' };
  if (row.status === 'pending' && row.expires_at <= new Date().toISOString()) {
    sqlite
      .prepare("UPDATE device_sessions SET status = 'expired' WHERE device_code_hash = ?")
      .run(hashDeviceCode(deviceCode));
    return { status: 'expired' };
  }
  if (row.status === 'pending') return { status: 'pending' };
  if (row.status === 'denied') return { status: 'denied' };
  if (row.status !== 'approved') return { status: 'expired' };
  if (row.tenant_status !== 'active') return { status: 'denied' };
  if (row.token && row.host_id) {
    sqlite
      .prepare('UPDATE device_sessions SET token = NULL WHERE device_code_hash = ?')
      .run(hashDeviceCode(deviceCode));
    return { status: 'approved', hostId: row.host_id, token: row.token };
  }
  return { status: 'approved' };
}

export function pendingDevices(sqlite: Database.Database) {
  const rows = sqlite
    .prepare(
      `SELECT user_code, name, hostname, os, arch, pubkey, created_at, expires_at
       FROM device_sessions WHERE status = 'pending' AND expires_at > ?
       ORDER BY created_at`,
    )
    .all(new Date().toISOString()) as {
    user_code: string;
    name: string;
    hostname: string;
    os: string;
    arch: string;
    pubkey: string;
    created_at: string;
    expires_at: string;
  }[];
  return rows.map((row) => ({ ...row, fingerprint: hostFingerprint(row.pubkey) }));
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

  const code = normalizeCode(userCode);
  const row = sqlite
    .prepare(
      `SELECT * FROM device_sessions WHERE replace(user_code, '-', '') = ? AND status = 'pending'
       AND expires_at > ?`,
    )
    .get(code, new Date().toISOString()) as
    | { device_code_hash: string; name: string; hostname: string; os: string; arch: string; pubkey: string }
    | undefined;
  if (!row) return { status: 'not-found' };

  const hostId = newId();
  const token = newToken();
  const now = new Date().toISOString();
  try {
    sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO hosts (id, tenant_id, name, hostname, os, arch, pubkey, token_hash, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offline', ?)`,
        )
        .run(hostId, tenantId, row.name, row.hostname, row.os, row.arch, row.pubkey, hashToken(token), now);
      sqlite
        .prepare(
          `UPDATE device_sessions SET status = 'approved', tenant_id = ?, host_id = ?, token = ?,
            approved_by = ? WHERE device_code_hash = ?`,
        )
        .run(tenantId, hostId, token, userId, row.device_code_hash);
    })();
  } catch (err) {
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
  userId: string,
  userCode: string,
): boolean {
  const code = normalizeCode(userCode);
  const result = sqlite
    .prepare(
      `UPDATE device_sessions SET status = 'denied', approved_by = ?
       WHERE replace(user_code, '-', '') = ? AND status = 'pending'`,
    )
    .run(userId, code);
  return result.changes > 0;
}
