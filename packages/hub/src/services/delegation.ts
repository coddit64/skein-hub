import type Database from 'better-sqlite3';
import { newId, type DelegatePayload } from '@skein/shared';
import { createTask, effectivePolicy } from './tasks.js';
import { enqueueOutbox } from './outbox.js';
import { notifyTenant } from './notifications.js';

const ACTIVE = `('dispatched', 'running', 'question_pending')`;
const MAX_DEPTH = 3;
const MAX_CHILDREN = 5;

type ParentRow = {
  id: string;
  tenant_id: string;
  host_id: string;
  policy: 'read_only' | 'workspace' | 'full';
  depth: number;
  parent_task_id: string | null;
  state: string;
};

type TargetRow = {
  id: string;
  tenant_id: string;
  name: string;
  status: string;
  max_policy: 'read_only' | 'workspace' | 'full';
  delegation_policy: 'auto' | 'ask';
  default_agent: string | null;
  default_project: string | null;
  revoked_at: string | null;
};

export type DelegateOutcome =
  | { status: 'accepted'; taskId: string }
  | { status: 'pending'; approvalId: string }
  | { status: 'denied'; reason: string };

function deny(
  sqlite: Database.Database,
  fromHostId: string,
  delegateId: string,
  reason: string,
): DelegateOutcome {
  enqueueOutbox(sqlite, fromHostId, 'delegate.denied', { delegateId, reason });
  return { status: 'denied', reason };
}

function createChild(
  sqlite: Database.Database,
  parent: ParentRow,
  target: TargetRow,
  agent: string,
  projectId: string,
  prompt: string,
  delegateId: string,
): string {
  const { taskId } = createTask(sqlite, {
    tenantId: target.tenant_id,
    hostId: target.id,
    agent: agent as 'claude' | 'opencode' | 'pi',
    projectId,
    path: null,
    prompt,
    model: null,
    policy: effectivePolicy(parent.policy, target.max_policy),
    timeoutS: 1800,
    origin: 'agent',
    parentTaskId: parent.id,
    depth: parent.depth + 1,
    delegateId,
    requestedByHost: parent.host_id,
    createdBy: 'agent',
  });
  enqueueOutbox(sqlite, parent.host_id, 'delegate.accepted', { delegateId, taskId });
  return taskId;
}

export function handleDelegate(
  sqlite: Database.Database,
  fromHostId: string,
  payload: DelegatePayload,
): DelegateOutcome {
  const parent = sqlite
    .prepare('SELECT * FROM tasks WHERE id = ?')
    .get(payload.parentTaskId) as ParentRow | undefined;
  if (
    !parent ||
    parent.host_id !== fromHostId ||
    !ACTIVE.includes(`'${parent.state}'`)
  ) {
    return deny(sqlite, fromHostId, payload.delegateId, 'parent task is not active');
  }
  if (parent.depth + 1 > MAX_DEPTH) {
    return deny(sqlite, fromHostId, payload.delegateId, 'max delegation depth reached');
  }
  const duplicate =
    sqlite.prepare('SELECT 1 FROM tasks WHERE delegate_id = ?').get(payload.delegateId) ??
    sqlite.prepare('SELECT 1 FROM approvals WHERE delegate_id = ?').get(payload.delegateId);
  if (duplicate) {
    return deny(sqlite, fromHostId, payload.delegateId, 'duplicate delegation');
  }
  const activeChildren = (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS c FROM tasks WHERE parent_task_id = ?
         AND state IN ('dispatched', 'running', 'question_pending')`,
      )
      .get(parent.id) as { c: number }
  ).c;
  if (activeChildren >= 2) {
    return deny(sqlite, fromHostId, payload.delegateId, 'too many parallel delegations');
  }
  const childCount = (
    sqlite
      .prepare('SELECT COUNT(*) AS c FROM tasks WHERE parent_task_id = ? AND delegate_id IS NOT NULL')
      .get(parent.id) as { c: number }
  ).c;
  if (childCount >= MAX_CHILDREN) {
    return deny(sqlite, fromHostId, payload.delegateId, 'delegation budget exhausted');
  }

  const target = sqlite
    .prepare(
      'SELECT * FROM hosts WHERE tenant_id = ? AND (name = ? OR id = ?) LIMIT 1',
    )
    .get(parent.tenant_id, payload.targetHost, payload.targetHost) as TargetRow | undefined;
  if (!target || target.revoked_at || target.status !== 'online') {
    return deny(sqlite, fromHostId, payload.delegateId, 'target host is offline');
  }

  const ancestors = new Set<string>();
  let cursor: ParentRow | undefined = parent;
  while (cursor) {
    ancestors.add(cursor.host_id);
    cursor = cursor.parent_task_id
      ? (sqlite
          .prepare('SELECT * FROM tasks WHERE id = ?')
          .get(cursor.parent_task_id) as ParentRow | undefined)
      : undefined;
  }
  if (ancestors.has(target.id)) {
    return deny(sqlite, fromHostId, payload.delegateId, 'delegation cycle detected');
  }

  const agent = payload.agent ?? target.default_agent;
  if (!agent) {
    return deny(sqlite, fromHostId, payload.delegateId, 'no enabled agent on the target');
  }
  const enabled = sqlite
    .prepare('SELECT 1 FROM host_agents WHERE host_id = ? AND agent = ? AND enabled = 1')
    .get(target.id, agent);
  if (!enabled) {
    return deny(sqlite, fromHostId, payload.delegateId, 'agent is not enabled on the target');
  }

  const projectName = payload.project ?? target.default_project;
  const project = projectName
    ? (sqlite
        .prepare(
          'SELECT id FROM projects WHERE host_id = ? AND (name = ? OR path = ?) LIMIT 1',
        )
        .get(target.id, projectName, projectName) as { id: string } | undefined)
    : undefined;
  if (!project) {
    return deny(sqlite, fromHostId, payload.delegateId, 'unknown project');
  }

  if (target.delegation_policy === 'ask') {
    const approvalId = newId();
    sqlite
      .prepare(
        `INSERT INTO approvals (id, tenant_id, parent_task_id, host_id, agent, project_id, prompt,
          delegate_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        approvalId,
        parent.tenant_id,
        parent.id,
        target.id,
        agent,
        project.id,
        payload.prompt,
        payload.delegateId,
        new Date().toISOString(),
      );
    void notifyTenant(sqlite, parent.tenant_id, {
      type: 'approval',
      title: 'Delegation approval needed',
      text: `${agent} on ${target.name} wants to run: ${payload.prompt}`,
      link: '/approvals',
    });
    return { status: 'pending', approvalId };
  }

  const taskId = createChild(
    sqlite,
    parent,
    target,
    agent,
    project.id,
    payload.prompt,
    payload.delegateId,
  );
  return { status: 'accepted', taskId };
}

export function approveDelegation(
  sqlite: Database.Database,
  approvalId: string,
  userId: string,
): { status: 'accepted'; taskId: string } | { status: 'denied' } | null {
  const approval = sqlite
    .prepare("SELECT * FROM approvals WHERE id = ? AND status = 'pending'")
    .get(approvalId) as
    | {
        id: string;
        parent_task_id: string;
        host_id: string;
        agent: string | null;
        project_id: string | null;
        prompt: string;
        delegate_id: string;
      }
    | undefined;
  if (!approval) return null;

  const parent = sqlite
    .prepare('SELECT * FROM tasks WHERE id = ?')
    .get(approval.parent_task_id) as ParentRow | undefined;
  const target = sqlite
    .prepare('SELECT * FROM hosts WHERE id = ?')
    .get(approval.host_id) as TargetRow | undefined;
  const project = approval.project_id
    ? (sqlite
        .prepare('SELECT id FROM projects WHERE id = ?')
        .get(approval.project_id) as { id: string } | undefined)
    : undefined;

  if (!parent || !target || !approval.agent || !project) {
    sqlite
      .prepare("UPDATE approvals SET status = 'denied', decided_at = ?, decided_by = ? WHERE id = ?")
      .run(new Date().toISOString(), userId, approvalId);
    enqueueOutbox(sqlite, parent?.host_id ?? approval.host_id, 'delegate.denied', {
      delegateId: approval.delegate_id,
      reason: 'delegation request could not be fulfilled',
    });
    return { status: 'denied' };
  }

  const taskId = createChild(
    sqlite,
    parent,
    target,
    approval.agent,
    project.id,
    approval.prompt,
    approval.delegate_id,
  );
  sqlite
    .prepare(
      "UPDATE approvals SET status = 'approved', decided_at = ?, decided_by = ?, child_task_id = ? WHERE id = ?",
    )
    .run(new Date().toISOString(), userId, taskId, approvalId);
  return { status: 'accepted', taskId };
}

export function delegateInfo(
  sqlite: Database.Database,
  taskId: string,
): { delegateId: string; requestedByHost: string; parentTaskId: string } | null {
  const row = sqlite
    .prepare('SELECT delegate_id, requested_by_host, parent_task_id FROM tasks WHERE id = ?')
    .get(taskId) as
    | { delegate_id: string | null; requested_by_host: string | null; parent_task_id: string | null }
    | undefined;
  if (!row?.delegate_id || !row.requested_by_host || !row.parent_task_id) return null;
  return {
    delegateId: row.delegate_id,
    requestedByHost: row.requested_by_host,
    parentTaskId: row.parent_task_id,
  };
}
