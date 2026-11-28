import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import {
  getNotificationConfig,
  notifyTenant,
  setNotificationConfig,
  validateNotificationUrl,
} from '../services/notifications.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const Body = z.object({
  webhook: z.string().url().or(z.literal('')).optional(),
  slack: z.string().url().or(z.literal('')).optional(),
  telegramToken: z.string().max(200).optional(),
  telegramChat: z.string().max(100).optional(),
});

export async function registerNotificationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/notifications', { preHandler: requireUser(app) }, async (req) => {
    const config = getNotificationConfig(app.sqlite, tenantOf(app, req));
    return { ...config, telegramToken: config.telegramToken ? '***' : '' };
  });

  app.put('/api/v1/notifications', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const current = getNotificationConfig(app.sqlite, tenantOf(app, req));
    const next = { ...parsed.data };
    if (next.telegramToken === '***') next.telegramToken = current.telegramToken;
    for (const url of [next.webhook, next.slack]) {
      if (!url) continue;
      const error = await validateNotificationUrl(url);
      if (error) return reply.code(400).send({ error });
    }
    const saved = setNotificationConfig(app.sqlite, tenantOf(app, req), next);
    return { ...saved, telegramToken: saved.telegramToken ? '***' : '' };
  });

  app.post('/api/v1/notifications/test', { preHandler: requireUser(app) }, async (req) => {
    const tenantId = tenantOf(app, req);
    await notifyTenant(app.sqlite, tenantId, {
      type: 'test',
      title: 'Skein test notification',
      text: 'Notifications are configured correctly.',
    });
    return { ok: true };
  });
}
