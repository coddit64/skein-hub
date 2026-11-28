import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireUser } from './auth.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

type UsageRow = { task_id: string; host_id: string; agent: string; at: string; payload: string };

export async function registerUsageRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/usage/summary', { preHandler: requireUser(app) }, async (req) => {
    const tenantId = tenantOf(app, req);
    const rows = app.sqlite
      .prepare(
        `SELECT e.task_id, t.host_id, t.agent, e.at, e.payload
         FROM task_events e JOIN tasks t ON t.id = e.task_id
         WHERE t.tenant_id = ? AND e.type = 'usage'`,
      )
      .all(tenantId) as UsageRow[];

    const totals = { costUsd: 0, inputTokens: 0, outputTokens: 0 };
    const byAgent: Record<string, { costUsd: number; inputTokens: number; outputTokens: number }> = {};
    const byHost: Record<string, { costUsd: number; inputTokens: number; outputTokens: number }> = {};
    const days: { date: string; costUsd: number }[] = [];
    const dayMap = new Map<string, number>();
    for (let i = 6; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const key = date.toISOString().slice(0, 10);
      dayMap.set(key, 0);
      days.push({ date: key, costUsd: 0 });
    }

    for (const row of rows) {
      let data: { costUsd?: number; inputTokens?: number; outputTokens?: number } = {};
      try {
        data = JSON.parse(row.payload) as typeof data;
      } catch {
        continue;
      }
      const cost = Number(data.costUsd ?? 0);
      const input = Number(data.inputTokens ?? 0);
      const output = Number(data.outputTokens ?? 0);
      totals.costUsd += cost;
      totals.inputTokens += input;
      totals.outputTokens += output;
      for (const target of [
        (byAgent[row.agent] ??= { costUsd: 0, inputTokens: 0, outputTokens: 0 }),
        (byHost[row.host_id] ??= { costUsd: 0, inputTokens: 0, outputTokens: 0 }),
      ]) {
        target.costUsd += cost;
        target.inputTokens += input;
        target.outputTokens += output;
      }
      const day = row.at.slice(0, 10);
      if (dayMap.has(day)) dayMap.set(day, (dayMap.get(day) ?? 0) + cost);
    }
    for (const day of days) day.costUsd = dayMap.get(day.date) ?? 0;
    return { totals, byAgent, byHost, days, reported: rows.length };
  });
}
