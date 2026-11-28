import type Database from 'better-sqlite3';
import { closeHost } from '../ws/registry.js';
import { hashToken, newToken } from './tokens.js';

export function closeTenantHosts(
  sqlite: Database.Database,
  tenantId: string,
): string[] {
  const rows = sqlite
    .prepare('SELECT id FROM hosts WHERE tenant_id = ?')
    .all(tenantId) as { id: string }[];
  for (const row of rows) closeHost(row.id);
  sqlite.prepare("UPDATE hosts SET status = 'offline' WHERE tenant_id = ?").run(tenantId);
  return rows.map((row) => row.id);
}

export function revokeTenantHosts(
  sqlite: Database.Database,
  tenantId: string,
  now: Date = new Date(),
): number {
  const rows = sqlite
    .prepare('SELECT id FROM hosts WHERE tenant_id = ?')
    .all(tenantId) as { id: string }[];
  const nowIso = now.toISOString();
  const update = sqlite.prepare(
    "UPDATE hosts SET revoked_at = ?, status = 'offline', token_hash = ? WHERE id = ?",
  );
  sqlite.transaction(() => {
    for (const row of rows) update.run(nowIso, hashToken(newToken()), row.id);
  })();
  return rows.length;
}

export function cancelTenantTasks(
  sqlite: Database.Database,
  tenantId: string,
  now: Date = new Date(),
): number {
  const nowIso = now.toISOString();
  const canceled = sqlite
    .prepare(
      `UPDATE tasks SET state = 'canceled', finished_at = ?
       WHERE tenant_id = ? AND state IN ('queued', 'dispatched', 'running', 'question_pending')`,
    )
    .run(nowIso, tenantId).changes;
  sqlite
    .prepare(
      `UPDATE questions SET status = 'expired'
       WHERE status = 'pending' AND task_id IN (SELECT id FROM tasks WHERE tenant_id = ?)`,
    )
    .run(tenantId);
  sqlite
    .prepare(
      `DELETE FROM outbox
       WHERE state = 'pending' AND host_id IN (SELECT id FROM hosts WHERE tenant_id = ?)`,
    )
    .run(tenantId);
  return canceled;
}

export function suspendTenant(
  sqlite: Database.Database,
  tenantId: string,
  actorId: string,
  reason?: string,
  now: Date = new Date(),
): boolean {
  const exists = sqlite.prepare('SELECT 1 FROM tenants WHERE id = ?').get(tenantId);
  if (!exists) return false;
  sqlite
    .prepare(
      `UPDATE tenants SET status = 'suspended', suspended_at = ?, suspended_by = ?,
       suspended_reason = ? WHERE id = ?`,
    )
    .run(now.toISOString(), actorId, reason ?? null, tenantId);
  closeTenantHosts(sqlite, tenantId);
  cancelTenantTasks(sqlite, tenantId, now);
  return true;
}

export function reactivateTenant(
  sqlite: Database.Database,
  tenantId: string,
  now: Date = new Date(),
): boolean {
  const exists = sqlite.prepare('SELECT 1 FROM tenants WHERE id = ?').get(tenantId);
  if (!exists) return false;
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE tenants SET status = 'active', suspended_at = NULL, suspended_by = NULL,
         suspended_reason = NULL, deletion_requested_at = NULL, purge_after = NULL
         WHERE id = ?`,
      )
      .run(tenantId);
    sqlite
      .prepare(
        "UPDATE account_deletions SET status = 'canceled' WHERE tenant_id = ? AND status = 'scheduled'",
      )
      .run(tenantId);
  })();
  return true;
}
