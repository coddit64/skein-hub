import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { authenticateHost } from '../ws/handler.js';
import { getToolchains, setToolchains } from '../ops/toolchains.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const Commands = z.object({
  claude: z.string().max(1000).optional(),
  opencode: z.string().max(1000).optional(),
  pi: z.string().max(1000).optional(),
});

const Body = z.object({
  commands: Commands.optional(),
  archCommands: z
    .object({ x64: Commands.optional(), arm64: Commands.optional() })
    .optional(),
});

export async function registerToolchainRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/toolchains', { preHandler: requireUser(app) }, async (req) => {
    return getToolchains(app.sqlite, tenantOf(app, req));
  });

  app.put('/api/v1/toolchains', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    return setToolchains(app.sqlite, tenantOf(app, req), parsed.data);
  });

  app.get('/api/v1/host/toolchains', { preHandler: authenticateHost(app) }, async (req) => {
    return getToolchains(app.sqlite, req.hostRow!.tenant_id);
  });
}
