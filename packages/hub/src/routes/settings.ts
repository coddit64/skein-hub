import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import {
  RETENTION_DEFAULTS,
  getSetting,
  seedSettings,
  setSetting,
  type RetentionKey,
} from '../ops/retention.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const Keys = Object.keys(RETENTION_DEFAULTS) as RetentionKey[];
const Body = z.object({
  retention_days: z.number().int().min(1).max(3650).optional(),
  question_days: z.number().int().min(1).max(365).optional(),
  outbox_days: z.number().int().min(1).max(365).optional(),
});

export async function registerSettingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/settings', { preHandler: requireUser(app) }, async (req) => {
    const tenantId = tenantOf(app, req);
    seedSettings(app.sqlite, tenantId);
    return Object.fromEntries(Keys.map((key) => [key, getSetting(app.sqlite, tenantId, key)]));
  });

  app.put('/api/v1/settings', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const tenantId = tenantOf(app, req);
    for (const [key, value] of Object.entries(parsed.data)) {
      if (typeof value === 'number') setSetting(app.sqlite, tenantId, key as RetentionKey, value);
    }
    return Object.fromEntries(Keys.map((key) => [key, getSetting(app.sqlite, tenantId, key)]));
  });
}
