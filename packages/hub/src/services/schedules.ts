import type Database from 'better-sqlite3';
import { newId, type AgentId, type ModelRef, type Policy } from '@skein/shared';
import { createTask } from './tasks.js';
import { hashToken, newToken } from './tokens.js';

export type ScheduleKind = 'interval' | 'webhook';

export type ScheduleRow = {
  id: string;
  tenant_id: string;
  host_id: string;
  agent: string;
  name: string;
  path: string | null;
  prompt: string;
  model: string | null;
  policy: string;
  kind: ScheduleKind;
  interval_seconds: number | null;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string | null;
  created_by: string;
  created_at: string;
};

export function listSchedules(sqlite: Database.Database, tenantId: string) {
  return (
    sqlite
      .prepare('SELECT * FROM schedules WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(tenantId) as ScheduleRow[]
  ).map((row) => ({
    id: row.id,
    hostId: row.host_id,
    agent: row.agent,
    name: row.name,
    path: row.path,
    prompt: row.prompt,
    model: row.model ? (JSON.parse(row.model) as ModelRef) : null,
    policy: row.policy,
    kind: row.kind,
    intervalSeconds: row.interval_seconds,
    enabled: row.enabled === 1,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
  }));
}

export function createSchedule(
  sqlite: Database.Database,
  input: {
    tenantId: string;
    hostId: string;
    agent: AgentId;
    name: string;
    path: string | null;
    prompt: string;
    model: ModelRef | null;
    policy: Policy;
    kind: ScheduleKind;
    intervalSeconds: number | null;
    createdBy: string;
  },
): { id: string; token: string | null } {
  const id = newId();
  const token = input.kind === 'webhook' ? newToken() : null;
  const now = new Date();
  sqlite
    .prepare(
      `INSERT INTO schedules (id, tenant_id, host_id, agent, name, path, prompt, model, policy,
        kind, interval_seconds, token_hash, enabled, next_run_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .run(
      id,
      input.tenantId,
      input.hostId,
      input.agent,
      input.name,
      input.path,
      input.prompt,
      input.model ? JSON.stringify(input.model) : null,
      input.policy,
      input.kind,
      input.intervalSeconds,
      token ? hashToken(token) : null,
      input.kind === 'interval' && input.intervalSeconds
        ? new Date(now.getTime() + input.intervalSeconds * 1000).toISOString()
        : null,
      input.createdBy,
      now.toISOString(),
    );
  return { id, token };
}

export function runSchedule(
  sqlite: Database.Database,
  id: string,
  origin: 'schedule' | 'webhook' | 'manual' = 'manual',
): { taskId: string } | { error: string } {
  const row = sqlite.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as ScheduleRow | undefined;
  if (!row) return { error: 'schedule not found' };
  if (row.enabled !== 1) return { error: 'schedule disabled' };
  const tenant = sqlite
    .prepare('SELECT status FROM tenants WHERE id = ?')
    .get(row.tenant_id) as { status: string } | undefined;
  if (!tenant || tenant.status !== 'active') return { error: 'tenant is not active' };
  const now = new Date();
  try {
    const { taskId } = createTask(sqlite, {
      tenantId: row.tenant_id,
      hostId: row.host_id,
      agent: row.agent as AgentId,
      projectId: null,
      path: row.path,
      prompt: row.prompt,
      model: row.model ? (JSON.parse(row.model) as ModelRef) : null,
      policy: row.policy as Policy,
      origin: origin === 'manual' ? 'human' : origin,
      createdBy: row.created_by,
    });
    const next =
      row.kind === 'interval' && row.interval_seconds
        ? new Date(now.getTime() + row.interval_seconds * 1000).toISOString()
        : row.next_run_at;
    sqlite
      .prepare('UPDATE schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?')
      .run(now.toISOString(), next, id);
    return { taskId };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'could not run schedule' };
  }
}

export function tickSchedules(sqlite: Database.Database, now: Date = new Date()): number {
  const due = sqlite
    .prepare(
      `SELECT s.id FROM schedules s JOIN tenants t ON t.id = s.tenant_id
       WHERE s.enabled = 1 AND s.kind = 'interval' AND t.status = 'active'
       AND s.next_run_at IS NOT NULL AND s.next_run_at <= ?`,
    )
    .all(now.toISOString()) as { id: string }[];
  let started = 0;
  for (const row of due) {
    const result = runSchedule(sqlite, row.id, 'schedule');
    if ('taskId' in result) started += 1;
  }
  return started;
}

export function webhookSchedule(sqlite: Database.Database, id: string, token: string) {
  const row = sqlite
    .prepare(
      `SELECT s.token_hash FROM schedules s JOIN tenants t ON t.id = s.tenant_id
       WHERE s.id = ? AND s.kind = ? AND s.enabled = 1 AND t.status = 'active'`,
    )
    .get(id, 'webhook') as { token_hash: string } | undefined;
  if (!row || row.token_hash !== hashToken(token)) return { status: 401 as const };
  return runSchedule(sqlite, id, 'webhook');
}
