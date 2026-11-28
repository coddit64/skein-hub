import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireUser } from './auth.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerAuditRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/audit', { preHandler: requireUser(app) }, async (req) => {
    const limit = Math.min(
      Math.max(Number((req.query as { limit?: string }).limit ?? 100) || 100, 1),
      500,
    );
    const entries = app.sqlite
      .prepare(
        `SELECT id, actor, action, target, at FROM audit_log
         WHERE tenant_id = ? ORDER BY at DESC LIMIT ?`,
      )
      .all(tenantOf(app, req), limit);
    return { entries };
  });
}
