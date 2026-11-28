import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { createTask, resolveCwd } from '../services/tasks.js';
import { recordAudit } from '../services/audit.js';

const Body = z.object({
  targets: z
    .array(
      z.object({
        hostId: z.string().min(1),
        agent: z.enum(['claude', 'opencode', 'pi']).optional(),
      }),
    )
    .min(1)
    .max(20),
  path: z.string().nullable().optional(),
  prompt: z.string().min(1).max(20000),
  policy: z.enum(['read_only', 'workspace', 'full']).optional(),
  artifactIds: z.array(z.string().min(1)).max(10).optional(),
  model: z
    .object({ provider: z.enum(['openrouter', 'opencode-go', 'opencode']), modelId: z.string() })
    .nullable()
    .optional(),
});

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerFanoutRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/fanout', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const tenantId = tenantOf(app, req);
    const taskIds: string[] = [];
    const errors: { hostId: string; error: string }[] = [];

    for (const target of parsed.data.targets) {
      const host = app.sqlite
        .prepare('SELECT id, default_agent FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
        .get(target.hostId, tenantId) as { id: string; default_agent: string | null } | undefined;
      if (!host) {
        errors.push({ hostId: target.hostId, error: 'unknown host' });
        continue;
      }
      const agent = (target.agent ?? host.default_agent) as
        | 'claude'
        | 'opencode'
        | 'pi'
        | null;
      if (!agent) {
        errors.push({ hostId: target.hostId, error: 'no default agent' });
        continue;
      }
      const cwd = resolveCwd(app.sqlite, host.id, null, parsed.data.path ?? null);
      if (cwd.error) {
        errors.push({ hostId: target.hostId, error: cwd.error });
        continue;
      }
      let created: { taskId: string };
      try {
        created = createTask(app.sqlite, {
        tenantId,
        hostId: host.id,
        agent,
        projectId: null,
        path: cwd.cwd,
        prompt: parsed.data.prompt,
        model: parsed.data.model ?? null,
        policy: parsed.data.policy ?? 'workspace',
        artifactIds: parsed.data.artifactIds,
        origin: 'human',
          createdBy: req.user!.id,
        });
      } catch (err) {
        errors.push({
          hostId: target.hostId,
          error: err instanceof Error ? err.message : 'could not create task',
        });
        continue;
      }
      taskIds.push(created.taskId);
    }

    recordAudit(app.sqlite, {
      tenantId,
      actor: req.user!.id,
      action: 'task.fanout',
      detail: { tasks: taskIds.length, errors: errors.length },
    });
    return { taskIds, errors };
  });
}
