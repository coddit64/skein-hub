import { isAbsolute, relative, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import {
  newId,
  type AgentId,
  type ModelRef,
  type Policy,
  type TaskOrigin,
  type TaskRunPayload,
  type TaskState,
} from '@skein/shared';
import { enqueueOutbox } from './outbox.js';

const POLICY_RANK: Record<Policy, number> = {
  read_only: 0,
  workspace: 1,
  full: 2,
};

export function effectivePolicy(
  requested: Policy,
  hostMax: Policy,
  parent?: Policy | null,
): Policy {
  const rank = Math.min(
    POLICY_RANK[requested],
    POLICY_RANK[hostMax],
    parent ? POLICY_RANK[parent] : 2,
  );
  return (Object.keys(POLICY_RANK) as Policy[]).find((p) => POLICY_RANK[p] === rank) as Policy;
}

function lockKeyFor(
  sqlite: Database.Database,
  hostId: string,
  projectId: string | null,
  cwd: string | null,
): string | null {
  if (projectId) {
    const project = sqlite
      .prepare('SELECT path FROM projects WHERE id = ? AND host_id = ?')
      .get(projectId, hostId) as { path: string } | undefined;
    return project?.path ?? null;
  }
  if (!cwd) return null;
  const roots = sqlite
    .prepare('SELECT path FROM projects WHERE host_id = ?')
    .all(hostId) as { path: string }[];
  const candidate = resolve(cwd);
  let best: string | null = null;
  for (const root of roots) {
    const rel = relative(resolve(root.path), candidate);
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
      if (!best || root.path.length > best.length) best = root.path;
    }
  }
  return best ?? candidate;
}

export type TaskRow = {
  id: string;
  tenantId: string;
  hostId: string;
  agent: AgentId;
  projectId: string | null;
  cwd: string | null;
  prompt: string;
  model: ModelRef | null;
  policy: Policy;
  origin: TaskOrigin;
  parentTaskId: string | null;
  depth: number;
  delegateId: string | null;
  requestedByHost: string | null;
  lockKey: string | null;
  state: TaskState;
  timeoutS: number;
  maxBudgetUsd: number | null;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  resultSummary: string | null;
};

export function resolveCwd(
  sqlite: Database.Database,
  hostId: string,
  projectId: string | null,
  path: string | null,
): { cwd: string | null; error?: string } {
  if (projectId) {
    const project = sqlite
      .prepare('SELECT path FROM projects WHERE id = ? AND host_id = ?')
      .get(projectId, hostId) as { path: string } | undefined;
    if (!project) return { cwd: null, error: 'unknown project' };
    return { cwd: project.path };
  }
  if (!path) return { cwd: null };
  if (!isAbsolute(path)) return { cwd: null, error: 'path must be absolute' };

  const roots = sqlite
    .prepare('SELECT path FROM projects WHERE host_id = ?')
    .all(hostId) as { path: string }[];
  const candidate = resolve(path);
  const inside = roots.some((root) => {
    const rel = relative(resolve(root.path), candidate);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  });
  return inside ? { cwd: candidate } : { cwd: null, error: 'outside project roots' };
}

export type TaskInput = {
  tenantId: string;
  hostId: string;
  agent: AgentId;
  projectId: string | null;
  path: string | null;
  prompt: string;
  model: ModelRef | null;
  policy: Policy;
  timeoutS?: number;
  maxBudgetUsd?: number | null;
  artifactIds?: string[];
  origin: TaskOrigin;
  parentTaskId?: string | null;
  depth?: number;
  delegateId?: string | null;
  requestedByHost?: string | null;
  createdBy: string;
};

type RawTask = {
  id: string;
  tenant_id: string;
  host_id: string;
  agent: string;
  project_id: string | null;
  cwd: string | null;
  prompt: string;
  model: string | null;
  policy: string;
  origin: string;
  parent_task_id: string | null;
  depth: number;
  delegate_id: string | null;
  requested_by_host: string | null;
  lock_key: string | null;
  state: string;
  timeout_s: number;
  max_budget_usd: number | null;
  created_by: string;
  created_at: string;
  finished_at: string | null;
  exit_code: number | null;
  result_summary: string | null;
};

const COLUMNS = `id, tenant_id, host_id, agent, project_id, cwd, prompt, model, policy, origin,
  parent_task_id, depth, delegate_id, requested_by_host, lock_key, state, timeout_s,
  max_budget_usd, created_by, created_at, finished_at, exit_code, result_summary`;

function toTask(row: RawTask): TaskRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    hostId: row.host_id,
    agent: row.agent as AgentId,
    projectId: row.project_id,
    cwd: row.cwd,
    prompt: row.prompt,
    model: row.model ? (JSON.parse(row.model) as ModelRef) : null,
    policy: row.policy as Policy,
    origin: row.origin as TaskOrigin,
    parentTaskId: row.parent_task_id,
    depth: row.depth,
    delegateId: row.delegate_id,
    requestedByHost: row.requested_by_host,
    lockKey: row.lock_key,
    state: row.state as TaskState,
    timeoutS: row.timeout_s,
    maxBudgetUsd: row.max_budget_usd,
    createdBy: row.created_by,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    exitCode: row.exit_code,
    resultSummary: row.result_summary,
  };
}

function getRaw(sqlite: Database.Database, id: string): RawTask | undefined {
  return sqlite.prepare(`SELECT ${COLUMNS} FROM tasks WHERE id = ?`).get(id) as RawTask | undefined;
}

const ACTIVE_STATES = `('dispatched', 'running', 'question_pending')`;

function lockKeyClause(task: RawTask): { clause: string; value: string | null } {
  if (task.lock_key) return { clause: 'lock_key = ?', value: task.lock_key };
  return { clause: '', value: null };
}

export function dispatchTask(sqlite: Database.Database, taskId: string): boolean {
  const task = getRaw(sqlite, taskId);
  if (!task || task.state !== 'queued') return false;

  const key = lockKeyClause(task);
  if (key.clause) {
    const active = sqlite
      .prepare(
        `SELECT 1 FROM tasks WHERE host_id = ? AND id <> ? AND state IN ${ACTIVE_STATES} AND ${key.clause}`,
      )
      .get(task.host_id, task.id, key.value);
    if (active) return false;
  }

  const now = new Date().toISOString();
  sqlite
    .prepare("UPDATE tasks SET state = 'dispatched', dispatched_at = ? WHERE id = ?")
    .run(now, task.id);

  const attachments = sqlite
    .prepare(
      'SELECT artifact_id, name, size, sha256 FROM task_artifacts WHERE task_id = ? ORDER BY name',
    )
    .all(task.id) as { artifact_id: string; name: string; size: number; sha256: string }[];
  const payload: TaskRunPayload = {
    taskId: task.id,
    hostId: task.host_id,
    agent: task.agent as AgentId,
    projectId: task.project_id,
    cwd: task.cwd,
    prompt: task.prompt,
    model: task.model ? (JSON.parse(task.model) as ModelRef) : null,
    policy: task.policy as Policy,
    timeoutS: task.timeout_s,
    maxBudgetUsd: task.max_budget_usd,
    parentTaskId: task.parent_task_id,
    depth: task.depth,
    attachments: attachments.map((row) => ({
      artifactId: row.artifact_id,
      name: row.name,
      size: row.size,
      sha256: row.sha256,
    })),
  };
  enqueueOutbox(sqlite, task.host_id, 'task.run', payload);
  return true;
}

export function createTask(
  sqlite: Database.Database,
  input: TaskInput,
): { taskId: string; dispatched: boolean } {
  const host = sqlite
    .prepare('SELECT max_policy, maintenance FROM hosts WHERE id = ? AND tenant_id = ?')
    .get(input.hostId, input.tenantId) as { max_policy: Policy; maintenance: number } | undefined;
  if (!host) throw new Error('host not found');
  if (host.maintenance === 1) throw new Error('host is in maintenance');

  let parentPolicy: Policy | null = null;
  if (input.parentTaskId) {
    const parent = sqlite
      .prepare('SELECT policy FROM tasks WHERE id = ?')
      .get(input.parentTaskId) as { policy: Policy } | undefined;
    parentPolicy = parent?.policy ?? null;
  }

  const attachmentIds = input.artifactIds ?? [];
  const attachments: { id: string; name: string; size: number; sha256: string }[] = [];
  for (const artifactId of [...new Set(attachmentIds)]) {
    const row = sqlite
      .prepare(
        `SELECT a.id, a.name, a.size, a.sha256 FROM artifacts a
         WHERE a.id = ? AND a.tenant_id = ? AND a.expires_at > ?
           AND (a.host_id = ? OR EXISTS (
             SELECT 1 FROM artifact_shares s
             WHERE s.artifact_id = a.id AND s.target_host_id = ?
               AND s.state = 'available' AND s.expires_at > ?
           ))`,
      )
      .get(artifactId, input.tenantId, new Date().toISOString(), input.hostId, input.hostId, new Date().toISOString()) as
      | { id: string; name: string; size: number; sha256: string }
      | undefined;
    if (!row) throw new Error('artifact not available to host');
    attachments.push(row);
  }

  let model = input.model;
  if (!model) {
    const agentRow = sqlite
      .prepare('SELECT default_model FROM host_agents WHERE host_id = ? AND agent = ?')
      .get(input.hostId, input.agent) as { default_model: string | null } | undefined;
    if (agentRow?.default_model) model = JSON.parse(agentRow.default_model) as ModelRef;
  }

  const resolved = resolveCwd(sqlite, input.hostId, input.projectId, input.path);
  if (resolved.error) throw new Error(resolved.error);
  const cwd = resolved.cwd;

  const policy = effectivePolicy(input.policy, host.max_policy, parentPolicy);
  if (input.agent === 'pi' && policy !== 'full') {
    throw new Error('pi requires full policy; raise the host max policy to full');
  }

  const taskId = newId();
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO tasks (id, tenant_id, host_id, agent, project_id, cwd, prompt, model, policy,
        origin, parent_task_id, depth, delegate_id, requested_by_host, lock_key, state, timeout_s,
        max_budget_usd, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
    )
    .run(
      taskId,
      input.tenantId,
      input.hostId,
      input.agent,
      input.projectId,
      cwd,
      input.prompt,
      model ? JSON.stringify(model) : null,
      policy,
      input.origin,
      input.parentTaskId ?? null,
      input.depth ?? 0,
      input.delegateId ?? null,
      input.requestedByHost ?? null,
      lockKeyFor(sqlite, input.hostId, input.projectId, cwd),
      input.timeoutS ?? 3600,
      input.maxBudgetUsd ?? null,
      input.createdBy,
      now,
    );

  const insertAttachment = sqlite.prepare(
    'INSERT OR REPLACE INTO task_artifacts (task_id, artifact_id, name, size, sha256) VALUES (?, ?, ?, ?, ?)',
  );
  for (const attachment of attachments) {
    insertAttachment.run(taskId, attachment.id, attachment.name, attachment.size, attachment.sha256);
  }

  return { taskId, dispatched: dispatchTask(sqlite, taskId) };
}

export function onTaskFinished(
  sqlite: Database.Database,
  taskId: string,
  state: 'succeeded' | 'failed' | 'canceled',
  opts: { exitCode?: number | null; summary?: string } = {},
): void {
  const task = getRaw(sqlite, taskId);
  if (!task) return;
  sqlite
    .prepare(
      `UPDATE tasks SET state = ?, finished_at = ?, exit_code = ?, result_summary = ? WHERE id = ?`,
    )
    .run(state, new Date().toISOString(), opts.exitCode ?? null, opts.summary ?? null, taskId);

  const key = lockKeyClause(task);
  const where = key.clause ? `AND ${key.clause}` : '';
  const next = sqlite
    .prepare(
      `SELECT id FROM tasks WHERE host_id = ? AND state = 'queued' ${where}
       ORDER BY created_at, id LIMIT 1`,
    )
    .get(task.host_id, ...(key.value ? [key.value] : [])) as { id: string } | undefined;
  if (next) dispatchTask(sqlite, next.id);
}

const MAX_EVENT_BYTES = 5 * 1024 * 1024;
const eventBytes = new Map<string, number>();
const truncatedTasks = new Set<string>();

export function nextSeq(sqlite: Database.Database, taskId: string): number {
  const row = sqlite
    .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM task_events WHERE task_id = ?')
    .get(taskId) as { seq: number };
  return row.seq + 1;
}

export function appendTaskEvent(
  sqlite: Database.Database,
  taskId: string,
  event: { seq: number; type: string; at: string; data: Record<string, unknown> },
): void {
  if (truncatedTasks.has(taskId)) return;

  const payload = JSON.stringify(event.data);
  let total = eventBytes.get(taskId);
  if (total === undefined) {
    total = (
      sqlite
        .prepare('SELECT COALESCE(SUM(LENGTH(payload)), 0) AS s FROM task_events WHERE task_id = ?')
        .get(taskId) as { s: number }
    ).s;
    eventBytes.set(taskId, total);
  }

  const insert = sqlite.prepare(
    'INSERT OR IGNORE INTO task_events (task_id, seq, type, payload, at) VALUES (?, ?, ?, ?, ?)',
  );

  if (total + payload.length > MAX_EVENT_BYTES) {
    insert.run(taskId, event.seq, 'run.error', JSON.stringify({ truncated: true }), new Date().toISOString());
    truncatedTasks.add(taskId);
    return;
  }
  insert.run(taskId, event.seq, event.type, payload, event.at || new Date().toISOString());
  eventBytes.set(taskId, total + payload.length);
}

export function applyTaskResult(
  sqlite: Database.Database,
  hostId: string,
  payload: {
    taskId: string;
    state: 'succeeded' | 'failed' | 'canceled';
    exitCode: number | null;
    finalText?: string;
    error?: string;
  },
): void {
  const task = sqlite
    .prepare('SELECT id FROM tasks WHERE id = ? AND host_id = ?')
    .get(payload.taskId, hostId) as { id: string } | undefined;
  if (!task) return;
  onTaskFinished(sqlite, task.id, payload.state, {
    exitCode: payload.exitCode,
    summary: (payload.finalText || payload.error || '').slice(0, 500),
  });
}

export function setTaskState(
  sqlite: Database.Database,
  taskId: string,
  state: TaskState,
): void {
  const extra = state === 'running' ? ', started_at = ?' : '';
  if (extra) {
    sqlite.prepare(`UPDATE tasks SET state = ?${extra} WHERE id = ?`).run(state, new Date().toISOString(), taskId);
  } else {
    sqlite.prepare('UPDATE tasks SET state = ? WHERE id = ?').run(state, taskId);
  }
}

export function listTasks(
  sqlite: Database.Database,
  tenantId: string,
  filter: { hostId?: string; state?: TaskState } = {},
): TaskRow[] {
  const clauses = ['tenant_id = ?'];
  const values: (string | number)[] = [tenantId];
  if (filter.hostId) {
    clauses.push('host_id = ?');
    values.push(filter.hostId);
  }
  if (filter.state) {
    clauses.push('state = ?');
    values.push(filter.state);
  }
  const rows = sqlite
    .prepare(`SELECT ${COLUMNS} FROM tasks WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`)
    .all(...values) as RawTask[];
  return rows.map(toTask);
}

export function getTask(
  sqlite: Database.Database,
  tenantId: string,
  id: string,
): TaskRow | null {
  const row = sqlite
    .prepare(`SELECT ${COLUMNS} FROM tasks WHERE id = ? AND tenant_id = ?`)
    .get(id, tenantId) as RawTask | undefined;
  return row ? toTask(row) : null;
}
