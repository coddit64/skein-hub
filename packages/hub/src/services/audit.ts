import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';

export function recordAudit(
  sqlite: Database.Database,
  entry: { tenantId: string; actor: string; action: string; target?: string; detail?: unknown },
): void {
  sqlite
    .prepare(
      'INSERT INTO audit_log (id, tenant_id, actor, action, target, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      newId(),
      entry.tenantId,
      entry.actor,
      entry.action,
      entry.target ?? null,
      JSON.stringify(entry.detail ?? {}),
      new Date().toISOString(),
    );
}
