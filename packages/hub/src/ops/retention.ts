import type Database from 'better-sqlite3';

export const RETENTION_DEFAULTS = {
  retention_days: 30,
  question_days: 30,
  outbox_days: 7,
} as const;

export type RetentionKey = keyof typeof RETENTION_DEFAULTS;

export function getSetting(
  sqlite: Database.Database,
  tenantId: string,
  key: RetentionKey,
): number {
  const row = sqlite
    .prepare('SELECT value FROM settings WHERE tenant_id = ? AND key = ?')
    .get(tenantId, key) as { value: string } | undefined;
  if (!row) return RETENTION_DEFAULTS[key];
  const parsed = Number(JSON.parse(row.value));
  return Number.isFinite(parsed) ? parsed : RETENTION_DEFAULTS[key];
}

export function setSetting(
  sqlite: Database.Database,
  tenantId: string,
  key: RetentionKey,
  value: number,
): void {
  sqlite
    .prepare(
      `INSERT INTO settings (tenant_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value`,
    )
    .run(tenantId, key, JSON.stringify(value));
}

export function seedSettings(sqlite: Database.Database, tenantId: string): void {
  for (const key of Object.keys(RETENTION_DEFAULTS) as RetentionKey[]) {
    if (
      !sqlite.prepare('SELECT 1 FROM settings WHERE tenant_id = ? AND key = ?').get(tenantId, key)
    ) {
      setSetting(sqlite, tenantId, key, RETENTION_DEFAULTS[key]);
    }
  }
}

export function prune(
  sqlite: Database.Database,
  now: Date = new Date(),
): { events: number; questions: number; outbox: number } {
  const tenants = sqlite.prepare('SELECT id FROM tenants').all() as { id: string }[];
  let events = 0;
  let questions = 0;
  let outbox = 0;

  for (const tenant of tenants) {
    seedSettings(sqlite, tenant.id);
    const days = {
      retention: getSetting(sqlite, tenant.id, 'retention_days'),
      questions: getSetting(sqlite, tenant.id, 'question_days'),
      outbox: getSetting(sqlite, tenant.id, 'outbox_days'),
    };
    const cut = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

    events += sqlite
      .prepare(
        `DELETE FROM task_events
         WHERE at < ? AND task_id IN (
           SELECT id FROM tasks WHERE tenant_id = ?
           AND state IN ('succeeded', 'failed', 'canceled', 'expired')
         )`,
      )
      .run(cut(days.retention), tenant.id).changes;

    questions += sqlite
      .prepare(
        `DELETE FROM questions
         WHERE task_id IN (
           SELECT id FROM tasks WHERE tenant_id = ?
           AND state IN ('succeeded', 'failed', 'canceled', 'expired')
         )
         AND ((status = 'answered' AND answered_at < ?) OR (status = 'pending' AND expires_at < ?))`,
      )
      .run(tenant.id, cut(days.questions), now.toISOString()).changes;

    outbox += sqlite
      .prepare(
        `DELETE FROM outbox
         WHERE state IN ('acked', 'delivered') AND created_at < ?
         AND host_id IN (SELECT id FROM hosts WHERE tenant_id = ?)`,
      )
      .run(cut(days.outbox), tenant.id).changes;
  }

  return { events, questions, outbox };
}
