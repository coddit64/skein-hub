import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import {
  createSchedule,
  listSchedules,
  runSchedule,
  tickSchedules,
  webhookSchedule,
} from '../services/schedules.js';
import { recordAudit } from '../services/audit.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const ModelRefBody = z.object({
  provider: z.enum(['openrouter', 'opencode-go', 'opencode']),
  modelId: z.string().min(1),
});

const CreateBody = z.object({
  hostId: z.string().min(1),
  agent: z.enum(['claude', 'opencode', 'pi']),
  name: z.string().min(1).max(120),
  path: z.string().nullable().optional(),
  prompt: z.string().min(1).max(20000),
  model: ModelRefBody.nullable().optional(),
  policy: z.enum(['read_only', 'workspace', 'full']),
  kind: z.enum(['interval', 'webhook']),
  intervalSeconds: z.number().int().min(60).max(30 * 86_400).nullable().optional(),
});

export async function registerScheduleRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/schedules', { preHandler: requireUser(app) }, async (req) => ({
    schedules: listSchedules(app.sqlite, tenantOf(app, req)),
  }));

  app.post('/api/v1/schedules', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const tenantId = tenantOf(app, req);
    const host = app.sqlite
      .prepare('SELECT id FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
      .get(parsed.data.hostId, tenantId);
    if (!host) return reply.code(400).send({ error: 'unknown host' });
    if (parsed.data.kind === 'interval' && !parsed.data.intervalSeconds) {
      return reply.code(400).send({ error: 'intervalSeconds is required for interval schedules' });
    }
    let result: { id: string; token: string | null };
    try {
      result = createSchedule(app.sqlite, {
      tenantId,
      hostId: parsed.data.hostId,
      agent: parsed.data.agent,
      name: parsed.data.name,
      path: parsed.data.path ?? null,
      prompt: parsed.data.prompt,
      model: parsed.data.model ?? null,
      policy: parsed.data.policy,
      kind: parsed.data.kind,
      intervalSeconds: parsed.data.intervalSeconds ?? null,
      createdBy: req.user!.id,
      });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not create schedule' });
    }
    recordAudit(app.sqlite, {
      tenantId,
      actor: req.user!.id,
      action: 'schedule.create',
      target: result.id,
      detail: { name: parsed.data.name, kind: parsed.data.kind },
    });
    return result;
  });

  app.patch('/api/v1/schedules/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const tenantId = tenantOf(app, req);
    const id = (req.params as { id: string }).id;
    const result = app.sqlite
      .prepare('UPDATE schedules SET enabled = ? WHERE id = ? AND tenant_id = ?')
      .run(parsed.data.enabled ? 1 : 0, id, tenantId);
    if (result.changes === 0) return reply.code(404).send({ error: 'schedule not found' });
    return { ok: true };
  });

  app.delete('/api/v1/schedules/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const result = app.sqlite
      .prepare('DELETE FROM schedules WHERE id = ? AND tenant_id = ?')
      .run((req.params as { id: string }).id, tenantOf(app, req));
    if (result.changes === 0) return reply.code(404).send({ error: 'schedule not found' });
    return { ok: true };
  });

  app.post('/api/v1/schedules/:id/run', { preHandler: requireUser(app) }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const tenant = app.sqlite
      .prepare('SELECT tenant_id FROM schedules WHERE id = ?')
      .get(id) as { tenant_id: string } | undefined;
    if (!tenant || tenant.tenant_id !== tenantOf(app, req)) {
      return reply.code(404).send({ error: 'schedule not found' });
    }
    const result = runSchedule(app.sqlite, id, 'manual');
    if ('error' in result) return reply.code(400).send({ error: result.error });
    return result;
  });

  app.post('/api/v1/hooks/:id', async (req, reply) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return reply.code(401).send({ error: 'token required' });
    const result = webhookSchedule(app.sqlite, (req.params as { id: string }).id, token);
    if ('status' in result) return reply.code(401).send({ error: 'invalid token' });
    if ('error' in result) return reply.code(400).send({ error: result.error });
    return result;
  });

  const timer = setInterval(() => {
    try {
      tickSchedules(app.sqlite);
    } catch {
      // the next tick retries
    }
  }, 30_000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));
}
