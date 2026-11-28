import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { decideApproval, listApprovalHistory, listApprovals } from '../services/approvals.js';
import { recordAudit } from '../services/audit.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerApprovalRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/approvals', { preHandler: requireUser(app) }, async (req) => {
    const tenantId = tenantOf(app, req);
    return {
      approvals: listApprovals(app.sqlite, tenantId),
      history: listApprovalHistory(app.sqlite, tenantId),
    };
  });

  app.post('/api/v1/approvals/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = z
      .object({ decision: z.enum(['approve', 'deny']) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const result = decideApproval(
      app.sqlite,
      tenantOf(app, req),
      (req.params as { id: string }).id,
      parsed.data.decision,
      req.user!.id,
    );
    if (!result) return reply.code(404).send({ error: 'approval not found' });
    recordAudit(app.sqlite, {
      tenantId: tenantOf(app, req),
      actor: req.user!.id,
      action: 'approval.decide',
      target: (req.params as { id: string }).id,
      detail: { decision: parsed.data.decision, status: result.status },
    });
    return result;
  });
}
