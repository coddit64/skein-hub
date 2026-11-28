import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { addUser, createTenantWithAdmin } from '../services/bootstrap.js';
import { recordAudit } from '../services/audit.js';
import { reactivateTenant, suspendTenant } from '../services/tenants.js';

export function requirePlatformAdmin(app: FastifyInstance) {
  const userGuard = requireUser(app);
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await userGuard(req, reply);
    if (reply.sent) return;
    const row = app.sqlite
      .prepare('SELECT platform_admin FROM users WHERE id = ?')
      .get(req.user!.id) as { platform_admin: number } | undefined;
    if (!row || row.platform_admin !== 1) {
      await reply.code(403).send({ error: 'platform admin required' });
    }
  };
}

const TenantBody = z.object({
  name: z.string().min(1).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(12).max(200),
});

const UserBody = z.object({
  tenantId: z.string().min(1),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(12).max(200),
});

const SuspendBody = z.object({
  reason: z.string().max(500).optional(),
});

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  const guards = { preHandler: requirePlatformAdmin(app) };

  app.get('/api/v1/admin/tenants', guards, async () => {
    const tenants = app.sqlite
      .prepare(
        'SELECT id, name, created_at, status, suspended_at, suspended_reason FROM tenants ORDER BY created_at',
      )
      .all() as {
      id: string;
      name: string;
      created_at: string;
      status: string;
      suspended_at: string | null;
      suspended_reason: string | null;
    }[];
    return {
      tenants: tenants.map((tenant) => ({
        id: tenant.id,
        name: tenant.name,
        createdAt: tenant.created_at,
        status: tenant.status,
        suspendedAt: tenant.suspended_at,
        suspendedReason: tenant.suspended_reason,
        hostCount: (
          app.sqlite.prepare('SELECT COUNT(*) AS c FROM hosts WHERE tenant_id = ?').get(tenant.id) as {
            c: number;
          }
        ).c,
        users: (
          app.sqlite
            .prepare('SELECT id, email, platform_admin, created_at FROM users WHERE tenant_id = ? ORDER BY created_at')
            .all(tenant.id) as { id: string; email: string; platform_admin: number; created_at: string }[]
        ).map((user) => ({
          id: user.id,
          email: user.email,
          platformAdmin: user.platform_admin === 1,
          createdAt: user.created_at,
        })),
      })),
    };
  });

  app.post(
    '/api/v1/admin/tenants',
    guards,
    async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    const parsed = TenantBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    try {
      const result = await createTenantWithAdmin(
        app.sqlite,
        parsed.data.name,
        parsed.data.email,
        parsed.data.password,
      );
      recordAudit(app.sqlite, {
        tenantId: result.tenantId,
        actor: req.user!.id,
        action: 'tenant.create',
        target: result.tenantId,
        detail: { name: parsed.data.name },
      });
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not create tenant' });
    }
    },
  );

  app.post(
    '/api/v1/admin/users',
    guards,
    async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    const parsed = UserBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const tenantId = parsed.data.tenantId;
    try {
      const result = await addUser(app.sqlite, tenantId, parsed.data.email, parsed.data.password);
      recordAudit(app.sqlite, {
        tenantId,
        actor: req.user!.id,
        action: 'user.create',
        target: result.userId,
        detail: { email: parsed.data.email },
      });
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not add user' });
    }
    },
  );

  app.post(
    '/api/v1/admin/tenants/:id/suspend',
    guards,
    async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
      const parsed = SuspendBody.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
      const tenantId = (req.params as { id: string }).id;
      if (!suspendTenant(app.sqlite, tenantId, req.user!.id, parsed.data.reason)) {
        return reply.code(404).send({ error: 'tenant not found' });
      }
      recordAudit(app.sqlite, {
        tenantId,
        actor: req.user!.id,
        action: 'tenant.suspend',
        target: tenantId,
        detail: { reason: parsed.data.reason ?? null },
      });
      return { ok: true };
    },
  );

  app.post(
    '/api/v1/admin/tenants/:id/reactivate',
    guards,
    async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
      const tenantId = (req.params as { id: string }).id;
      if (!reactivateTenant(app.sqlite, tenantId)) {
        return reply.code(404).send({ error: 'tenant not found' });
      }
      recordAudit(app.sqlite, {
        tenantId,
        actor: req.user!.id,
        action: 'tenant.reactivate',
        target: tenantId,
      });
      return { ok: true };
    },
  );
}
