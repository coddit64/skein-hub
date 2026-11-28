import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { newId } from '@skein/shared';
import { requireUser } from './auth.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const Body = z.object({
  name: z.string().min(1).max(120),
  hostId: z.string().nullable().optional(),
  agent: z.enum(['claude', 'opencode', 'pi']),
  path: z.string().nullable().optional(),
  prompt: z.string().min(1).max(20000),
  model: z
    .object({ provider: z.enum(['openrouter', 'opencode-go', 'opencode']), modelId: z.string() })
    .nullable()
    .optional(),
  policy: z.enum(['read_only', 'workspace', 'full']),
});

export async function registerTemplateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/templates', { preHandler: requireUser(app) }, async (req) => {
    const tenantId = tenantOf(app, req);
    const rows = app.sqlite
      .prepare('SELECT * FROM task_templates WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(tenantId) as {
      id: string;
      name: string;
      host_id: string | null;
      agent: string;
      path: string | null;
      prompt: string;
      model: string | null;
      policy: string;
    }[];
    return {
      templates: rows.map((row) => ({
        id: row.id,
        name: row.name,
        hostId: row.host_id,
        agent: row.agent,
        path: row.path,
        prompt: row.prompt,
        model: row.model ? JSON.parse(row.model) : null,
        policy: row.policy,
      })),
    };
  });

  app.post('/api/v1/templates', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const tenantId = tenantOf(app, req);
    const id = newId();
    app.sqlite
      .prepare(
        `INSERT INTO task_templates (id, tenant_id, name, host_id, agent, path, prompt, model, policy, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        tenantId,
        parsed.data.name,
        parsed.data.hostId ?? null,
        parsed.data.agent,
        parsed.data.path ?? null,
        parsed.data.prompt,
        parsed.data.model ? JSON.stringify(parsed.data.model) : null,
        parsed.data.policy,
        req.user!.id,
        new Date().toISOString(),
      );
    return { id };
  });

  app.delete('/api/v1/templates/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const result = app.sqlite
      .prepare('DELETE FROM task_templates WHERE id = ? AND tenant_id = ?')
      .run((req.params as { id: string }).id, tenantOf(app, req));
    if (result.changes === 0) return reply.code(404).send({ error: 'template not found' });
    return { ok: true };
  });
}
