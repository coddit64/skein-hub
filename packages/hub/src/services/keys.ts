import type Database from 'better-sqlite3';
import { newId, type ProviderId } from '@skein/shared';
import { recordAudit } from './audit.js';
import { enqueueOutbox } from './outbox.js';

function supersedeSiblings(
  sqlite: Database.Database,
  provider: ProviderId,
  hostId: string,
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE key_grants SET state = 'superseded', updated_at = ?
       WHERE host_id = ? AND state = 'active'
         AND key_id IN (SELECT id FROM provider_keys WHERE provider = ?)`,
    )
    .run(now, hostId, provider);
}

function activateKey(
  sqlite: Database.Database,
  provider: ProviderId,
  hostId: string,
  keyId: string,
  now: string,
): void {
  const host = sqlite
    .prepare('SELECT active_key_ids, pubkey_verified_at FROM hosts WHERE id = ?')
    .get(hostId) as { active_key_ids: string; pubkey_verified_at: string | null } | undefined;
  if (!host) throw new Error('host not found');

  const active = JSON.parse(host.active_key_ids) as Record<string, string>;
  active[provider] = keyId;
  sqlite
    .prepare('UPDATE hosts SET active_key_ids = ?, pubkey_verified_at = COALESCE(pubkey_verified_at, ?) WHERE id = ?')
    .run(JSON.stringify(active), now, hostId);
}

export function addGrant(
  sqlite: Database.Database,
  opts: { keyId: string; provider: ProviderId; hostId: string; sealedBlob: string },
): void {
  const now = new Date().toISOString();
  const key = sqlite
    .prepare('SELECT expires_at FROM provider_keys WHERE id = ?')
    .get(opts.keyId) as { expires_at: string | null } | undefined;
  if (key?.expires_at && key.expires_at <= now) throw new Error('key expired');
  sqlite.transaction(() => {
    supersedeSiblings(sqlite, opts.provider, opts.hostId, now);
    sqlite
      .prepare(
        `INSERT INTO key_grants (key_id, host_id, sealed_blob, state, updated_at)
         VALUES (?, ?, ?, 'active', ?)
         ON CONFLICT (key_id, host_id) DO UPDATE SET
           sealed_blob = excluded.sealed_blob, state = 'active', updated_at = excluded.updated_at`,
      )
      .run(opts.keyId, opts.hostId, opts.sealedBlob, now);
    activateKey(sqlite, opts.provider, opts.hostId, opts.keyId, now);
    enqueueOutbox(sqlite, opts.hostId, 'key.grant', {
      provider: opts.provider,
      keyId: opts.keyId,
      sealedBlob: opts.sealedBlob,
    });
  })();
}

export function createProviderKey(
  sqlite: Database.Database,
  opts: {
    tenantId: string;
    provider: ProviderId;
    label: string;
    fingerprint: string;
    createdBy: string;
    grants: { hostId: string; sealedBlob: string }[];
    expiresAt?: string | null;
  },
): { keyId: string } {
  const keyId = newId();
  const now = new Date().toISOString();
  sqlite.transaction(() => {
    sqlite
      .prepare(
        'INSERT INTO provider_keys (id, tenant_id, provider, label, fingerprint, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        keyId,
        opts.tenantId,
        opts.provider,
        opts.label,
        opts.fingerprint,
        opts.createdBy,
        now,
        opts.expiresAt ?? null,
      );
  })();

  for (const grant of opts.grants) {
    addGrant(sqlite, { keyId, provider: opts.provider, hostId: grant.hostId, sealedBlob: grant.sealedBlob });
  }

  recordAudit(sqlite, {
    tenantId: opts.tenantId,
    actor: opts.createdBy,
    action: 'provider_key.create',
    target: keyId,
    detail: { provider: opts.provider, label: opts.label, hosts: opts.grants.map((g) => g.hostId) },
  });

  return { keyId };
}

export function listProviderKeys(sqlite: Database.Database, tenantId: string) {
  const keys = sqlite
    .prepare('SELECT id, provider, label, fingerprint, created_at, expires_at FROM provider_keys WHERE tenant_id = ? ORDER BY created_at DESC')
    .all(tenantId) as {
    id: string;
    provider: string;
    label: string;
    fingerprint: string;
    created_at: string;
    expires_at: string | null;
  }[];

  const grants = sqlite
    .prepare(
      `SELECT g.key_id, g.host_id, g.state, g.last_error, g.updated_at
       FROM key_grants g JOIN provider_keys k ON k.id = g.key_id
       WHERE k.tenant_id = ?`,
    )
    .all(tenantId) as {
    key_id: string;
    host_id: string;
    state: string;
    last_error: string | null;
    updated_at: string;
  }[];

  return keys.map((key) => ({
    id: key.id,
    provider: key.provider,
    label: key.label,
    fingerprint: key.fingerprint,
    createdAt: key.created_at,
    expiresAt: key.expires_at,
    grants: grants
      .filter((g) => g.key_id === key.id)
      .map((g) => ({ hostId: g.host_id, state: g.state, lastError: g.last_error, updatedAt: g.updated_at })),
  }));
}

export function revokeGrant(
  sqlite: Database.Database,
  opts: { tenantId: string; keyId: string; hostId: string; actor: string },
): void {
  const now = new Date().toISOString();
  const key = sqlite
    .prepare('SELECT provider FROM provider_keys WHERE id = ? AND tenant_id = ?')
    .get(opts.keyId, opts.tenantId) as { provider: ProviderId } | undefined;
  if (!key) throw new Error('key not found');

  sqlite
    .prepare("UPDATE key_grants SET state = 'revoked', updated_at = ? WHERE key_id = ? AND host_id = ?")
    .run(now, opts.keyId, opts.hostId);

  const host = sqlite
    .prepare('SELECT active_key_ids FROM hosts WHERE id = ?')
    .get(opts.hostId) as { active_key_ids: string } | undefined;
  if (host) {
    const active = JSON.parse(host.active_key_ids) as Record<string, string>;
    if (active[key.provider] === opts.keyId) {
      delete active[key.provider];
      sqlite
        .prepare('UPDATE hosts SET active_key_ids = ? WHERE id = ?')
        .run(JSON.stringify(active), opts.hostId);
    }
  }

  enqueueOutbox(sqlite, opts.hostId, 'key.revoke', { provider: key.provider, keyId: opts.keyId });
  recordAudit(sqlite, {
    tenantId: opts.tenantId,
    actor: opts.actor,
    action: 'provider_key.revoke',
    target: opts.keyId,
    detail: { hostId: opts.hostId },
  });
}

export function expireKeys(sqlite: Database.Database, now: Date = new Date()): number {
  const rows = sqlite
    .prepare(
      `SELECT k.id, k.tenant_id, g.host_id
       FROM key_grants g JOIN provider_keys k ON k.id = g.key_id
       WHERE k.expires_at IS NOT NULL AND k.expires_at <= ?
         AND g.state IN ('active', 'applied')`,
    )
    .all(now.toISOString()) as { id: string; tenant_id: string; host_id: string }[];
  for (const row of rows) {
    revokeGrant(sqlite, {
      tenantId: row.tenant_id,
      keyId: row.id,
      hostId: row.host_id,
      actor: 'system:expiry',
    });
  }
  return rows.length;
}

export function applyKeyReport(
  sqlite: Database.Database,
  hostId: string,
  payload: { keyId?: string; results?: { status: string; error?: string }[] },
): void {
  if (typeof payload.keyId !== 'string' || !Array.isArray(payload.results)) return;
  const failed = payload.results.find((r) => r.status !== 'applied');
  const state = failed ? 'failed' : 'applied';
  const error = failed?.error
    ? failed.error.replace(/sk-[A-Za-z0-9_-]+|oc_sk_[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 200)
    : null;
  sqlite
    .prepare(
      `UPDATE key_grants SET state = ?, last_error = ?, updated_at = ?
       WHERE key_id = ? AND host_id = ? AND state <> 'revoked'`,
    )
    .run(state, error, new Date().toISOString(), payload.keyId, hostId);
}
