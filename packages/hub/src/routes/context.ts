import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { getPlaybook, setPlaybook } from '../services/context.js';
import { recordAudit } from '../services/audit.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerContextRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/context', { preHandler: requireUser(app) }, async (req) => ({
    playbook: getPlaybook(app.sqlite, tenantOf(app, req)),
  }));

  app.put('/api/v1/context', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = z
      .object({ playbook: z.string().min(1).max(10000) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const tenantId = tenantOf(app, req);
    setPlaybook(app.sqlite, tenantId, parsed.data.playbook, req.user!.id);
    recordAudit(app.sqlite, {
      tenantId,
      actor: req.user!.id,
      action: 'context.update',
    });
    return { playbook: getPlaybook(app.sqlite, tenantId) };
  });
}
