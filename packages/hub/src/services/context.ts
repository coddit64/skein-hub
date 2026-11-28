import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';

export const DEFAULT_PLAYBOOK = `Delegate only when the task genuinely needs another machine.
Use the human for decisions and approvals; never ask peers for secrets.`;

export function getPlaybook(sqlite: Database.Database, tenantId: string): string {
  const row = sqlite
    .prepare(
      'SELECT playbook FROM context_versions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1',
    )
    .get(tenantId) as { playbook: string } | undefined;
  return row?.playbook ?? DEFAULT_PLAYBOOK;
}

export function setPlaybook(
  sqlite: Database.Database,
  tenantId: string,
  playbook: string,
  userId: string,
): void {
  sqlite
    .prepare(
      'INSERT INTO context_versions (id, tenant_id, playbook, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(newId(), tenantId, playbook, userId, new Date().toISOString());
}
