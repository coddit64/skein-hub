import type Database from 'better-sqlite3';
import { existsSync, unlinkSync } from 'node:fs';
import { newId } from '@skein/shared';
import type { HubConfig } from '../config.js';
import { artifactLimits, artifactPath } from './artifacts.js';
import { hashToken, newToken } from './tokens.js';
import { cancelTenantTasks, closeTenantHosts, revokeTenantHosts } from './tenants.js';

type DeletionRow = {
  id: string;
  tenant_id: string;
  user_id: string;
  scope: 'user' | 'tenant';
  confirm_hash: string;
  cancel_hash: string | null;
  status: string;
  created_at: string;
  confirmed_at: string | null;
  purge_after: string | null;
};

export type ConfirmDeletionResult =
  | { status: 'scheduled'; cancelToken: string; scope: 'tenant' }
  | { status: 'deleted'; scope: 'user' }
  | { status: 'invalid' };

export function requestAccountDeletion(
  sqlite: Database.Database,
  user: { id: string; tenantId: string; tenantAdmin: boolean; email: string },
  now: Date = new Date(),
): { token: string; scope: 'user' | 'tenant' } {
  const token = newToken();
  const scope: 'user' | 'tenant' = user.tenantAdmin ? 'tenant' : 'user';
  sqlite
    .prepare(
      `UPDATE account_deletions SET status = 'canceled'
       WHERE user_id = ? AND status = 'pending_confirmation'`,
    )
    .run(user.id);
  sqlite
    .prepare(
      `INSERT INTO account_deletions
         (id, tenant_id, user_id, scope, confirm_hash, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending_confirmation', ?)`,
    )
    .run(newId(), user.tenantId, user.id, scope, hashToken(token), now.toISOString());
  return { token, scope };
}

export function confirmAccountDeletion(
  sqlite: Database.Database,
  token: string,
  now: Date = new Date(),
): ConfirmDeletionResult {
  const row = sqlite
    .prepare(
      `SELECT * FROM account_deletions
       WHERE confirm_hash = ? AND status = 'pending_confirmation'`,
    )
    .get(hashToken(token)) as DeletionRow | undefined;
  if (!row) return { status: 'invalid' };
  if (new Date(row.created_at).getTime() + 24 * 60 * 60 * 1000 < now.getTime()) {
    sqlite
      .prepare("UPDATE account_deletions SET status = 'canceled' WHERE id = ?")
      .run(row.id);
    return { status: 'invalid' };
  }

  const nowIso = now.toISOString();
  if (row.scope === 'user') {
    const lastUser = sqlite
      .prepare('SELECT COUNT(*) AS c FROM users WHERE tenant_id = ?')
      .get(row.tenant_id) as { c: number };
    sqlite.transaction(() => {
      sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
      sqlite.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(row.user_id);
      sqlite.prepare('DELETE FROM users WHERE id = ?').run(row.user_id);
      if (lastUser.c <= 1) {
        sqlite
          .prepare(
            `UPDATE tenants SET status = 'pending_deletion', deletion_requested_at = ?,
             purge_after = ? WHERE id = ?`,
          )
          .run(nowIso, nowIso, row.tenant_id);
      }
      sqlite
        .prepare("UPDATE account_deletions SET status = 'completed', confirmed_at = ? WHERE id = ?")
        .run(nowIso, row.id);
    })();
    return { status: 'deleted', scope: 'user' };
  }

  const cancelToken = newToken();
  const purgeAfter = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE tenants SET status = 'pending_deletion', deletion_requested_at = ?,
         purge_after = ? WHERE id = ?`,
      )
      .run(nowIso, purgeAfter, row.tenant_id);
    sqlite
      .prepare(
        'DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id = ?)',
      )
      .run(row.tenant_id);
    sqlite
      .prepare(
        `UPDATE account_deletions SET status = 'scheduled', confirmed_at = ?,
         cancel_hash = ?, purge_after = ? WHERE id = ?`,
      )
      .run(nowIso, hashToken(cancelToken), purgeAfter, row.id);
  })();

  revokeTenantHosts(sqlite, row.tenant_id, now);
  closeTenantHosts(sqlite, row.tenant_id);
  cancelTenantTasks(sqlite, row.tenant_id, now);
  return { status: 'scheduled', cancelToken, scope: 'tenant' };
}

export function cancelAccountDeletion(
  sqlite: Database.Database,
  token: string,
): { status: 'active' } | { status: 'invalid' } {
  const row = sqlite
    .prepare(
      `SELECT * FROM account_deletions
       WHERE cancel_hash = ? AND status = 'scheduled'`,
    )
    .get(hashToken(token)) as DeletionRow | undefined;
  if (!row) return { status: 'invalid' };
  if (row.purge_after && row.purge_after <= new Date().toISOString()) {
    return { status: 'invalid' };
  }
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE tenants SET status = 'active', deletion_requested_at = NULL,
         purge_after = NULL, suspended_at = NULL, suspended_by = NULL,
         suspended_reason = NULL WHERE id = ?`,
      )
      .run(row.tenant_id);
    sqlite.prepare("UPDATE account_deletions SET status = 'canceled' WHERE id = ?").run(row.id);
  })();
  return { status: 'active' };
}

export function purgeDeletedTenants(
  sqlite: Database.Database,
  cfg: HubConfig,
  now: Date = new Date(),
): number {
  const nowIso = now.toISOString();
  const rows = sqlite
    .prepare(
      `SELECT id FROM tenants
       WHERE status = 'pending_deletion' AND purge_after IS NOT NULL AND purge_after <= ?`,
    )
    .all(nowIso) as { id: string }[];
  const limits = artifactLimits(cfg);

  for (const tenant of rows) {
    const tenantId = tenant.id;
    const blobs = sqlite
      .prepare('SELECT sha256 FROM artifacts WHERE tenant_id = ?')
      .all(tenantId) as { sha256: string }[];

    sqlite.transaction(() => {
      sqlite.prepare('DELETE FROM outbox WHERE host_id IN (SELECT id FROM hosts WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM task_events WHERE task_id IN (SELECT id FROM tasks WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM questions WHERE task_id IN (SELECT id FROM tasks WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM task_artifacts WHERE task_id IN (SELECT id FROM tasks WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM artifact_shares WHERE artifact_id IN (SELECT id FROM artifacts WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM approvals WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM tasks WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM task_templates WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM schedules WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM key_grants WHERE key_id IN (SELECT id FROM provider_keys WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM provider_keys WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM host_agents WHERE host_id IN (SELECT id FROM hosts WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM projects WHERE host_id IN (SELECT id FROM hosts WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM artifacts WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM hosts WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM mcp_grants WHERE server_id IN (SELECT id FROM mcp_servers WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM mcp_assignments WHERE server_id IN (SELECT id FROM mcp_servers WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM mcp_servers WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM skill_assignments WHERE skill_id IN (SELECT id FROM skills WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM skill_files WHERE skill_id IN (SELECT id FROM skills WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM skills WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM context_versions WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM settings WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM join_codes WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM device_sessions WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM recovery_codes WHERE user_id IN (SELECT id FROM users WHERE tenant_id = ?)').run(tenantId);
      sqlite.prepare('DELETE FROM users WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM audit_log WHERE tenant_id = ?').run(tenantId);
      sqlite.prepare('DELETE FROM account_deletions WHERE tenant_id = ?').run(tenantId);
      sqlite
        .prepare(
          `INSERT INTO audit_log (id, tenant_id, actor, action, target, detail, at)
           VALUES (?, ?, 'system', 'tenant.purge', ?, '{}', ?)`,
        )
        .run(newId(), tenantId, tenantId, nowIso);
      sqlite.prepare('DELETE FROM tenants WHERE id = ?').run(tenantId);
    })();

    for (const blob of blobs) {
      const stillUsed = sqlite
        .prepare('SELECT 1 FROM artifacts WHERE sha256 = ? LIMIT 1')
        .get(blob.sha256);
      if (stillUsed) continue;
      try {
        const path = artifactPath(limits, blob.sha256);
        if (existsSync(path)) unlinkSync(path);
      } catch {
        // the next sweep retries
      }
    }
  }

  return rows.length;
}
