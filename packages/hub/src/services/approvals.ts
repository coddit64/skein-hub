import type Database from 'better-sqlite3';
import { approveDelegation } from './delegation.js';
import { enqueueOutbox } from './outbox.js';

export function listApprovals(sqlite: Database.Database, tenantId: string) {
  return sqlite
    .prepare(
      `SELECT id, parent_task_id, host_id, agent, project_id, prompt, status, created_at
       FROM approvals WHERE tenant_id = ? AND status = 'pending' ORDER BY created_at`,
    )
    .all(tenantId);
}

export function listApprovalHistory(sqlite: Database.Database, tenantId: string, limit = 50) {
  return sqlite
    .prepare(
      `SELECT id, parent_task_id, host_id, agent, project_id, prompt, status,
        created_at, decided_at, decided_by, child_task_id
       FROM approvals
       WHERE tenant_id = ? AND status IN ('approved', 'denied')
       ORDER BY decided_at DESC LIMIT ?`,
    )
    .all(tenantId, limit);
}

export function decideApproval(
  sqlite: Database.Database,
  tenantId: string,
  approvalId: string,
  decision: 'approve' | 'deny',
  userId: string,
): { status: 'accepted'; taskId: string } | { status: 'denied' } | null {
  const approval = sqlite
    .prepare("SELECT * FROM approvals WHERE id = ? AND tenant_id = ? AND status = 'pending'")
    .get(approvalId, tenantId) as
    | { id: string; parent_task_id: string; delegate_id: string; host_id: string }
    | undefined;
  if (!approval) return null;

  if (decision === 'approve') return approveDelegation(sqlite, approvalId, userId);

  sqlite
    .prepare("UPDATE approvals SET status = 'denied', decided_at = ?, decided_by = ? WHERE id = ?")
    .run(new Date().toISOString(), userId, approvalId);
  const parent = sqlite
    .prepare('SELECT host_id FROM tasks WHERE id = ?')
    .get(approval.parent_task_id) as { host_id: string } | undefined;
  enqueueOutbox(sqlite, parent?.host_id ?? approval.host_id, 'delegate.denied', {
    delegateId: approval.delegate_id,
    reason: 'delegation request was denied',
  });
  return { status: 'denied' };
}
