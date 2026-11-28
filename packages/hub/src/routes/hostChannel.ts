import type { FastifyInstance } from 'fastify';
import { isAbsolute } from 'node:path';
import { newId } from '@skein/shared';
import { z } from 'zod';
import { pendingAfter } from '../services/outbox.js';
import { buildDesiredState } from '../services/desiredState.js';
import { listModels } from '../catalog/service.js';
import { enqueueOutbox } from '../services/outbox.js';
import { applyInbound, authenticateHost, serializeHost } from '../ws/handler.js';
import { revokeHost } from './hosts.js';

const SetupBody = z.object({
  agents: z
    .array(
      z.object({
        id: z.enum(['claude', 'opencode', 'pi']),
        enabled: z.boolean(),
        defaultModel: z
          .object({
            provider: z.enum(['openrouter', 'opencode-go', 'opencode']),
            modelId: z.string().min(1),
          })
          .nullable()
          .optional(),
      }),
    )
    .max(3),
  projects: z
    .array(z.object({ name: z.string().min(1).max(64), path: z.string().min(1) }))
    .max(20),
  defaultAgent: z.enum(['claude', 'opencode', 'pi']).nullable(),
  defaultProject: z.string().max(64).nullable(),
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function registerHostChannelRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/host/me', { preHandler: authenticateHost(app) }, async (req) => ({
    host: serializeHost(req.hostRow!),
  }));

  app.post('/api/v1/host/logout', { preHandler: authenticateHost(app) }, async (req) => {
    const host = req.hostRow!;
    revokeHost(app, host.id, host.tenant_id, 'host', 'host.logout');
    return { ok: true };
  });

  app.get('/api/v1/host/models', { preHandler: authenticateHost(app) }, async () => ({
    models: listModels(app.sqlite),
  }));

  app.post('/api/v1/host/setup', { preHandler: authenticateHost(app) }, async (req, reply) => {
    const host = req.hostRow!;
    if (host.setup_completed_at) {
      return reply.code(409).send({ error: 'setup already completed' });
    }

    const parsed = SetupBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const body = parsed.data;

    for (const project of body.projects) {
      if (!isAbsolute(project.path)) {
        return reply.code(400).send({ error: 'project path must be absolute' });
      }
    }
    if (body.defaultProject && !body.projects.some((p) => p.name === body.defaultProject)) {
      return reply.code(400).send({ error: 'default project does not exist' });
    }
    if (
      body.defaultAgent &&
      !body.agents.some((a) => a.id === body.defaultAgent && a.enabled)
    ) {
      return reply.code(400).send({ error: 'default agent is not enabled' });
    }
    for (const agent of body.agents) {
      if (!agent.defaultModel) continue;
      const known = app.sqlite
        .prepare('SELECT 1 FROM model_catalog WHERE provider = ? AND model_id = ?')
        .get(agent.defaultModel.provider, agent.defaultModel.modelId);
      if (!known) return reply.code(400).send({ error: 'unknown model' });
    }

    const now = new Date().toISOString();
    app.sqlite.transaction(() => {
      for (const agent of body.agents) {
        app.sqlite
          .prepare(
            `INSERT INTO host_agents (host_id, agent, enabled, default_model)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (host_id, agent) DO UPDATE SET
               enabled = excluded.enabled, default_model = excluded.default_model`,
          )
          .run(
            host.id,
            agent.id,
            agent.enabled ? 1 : 0,
            agent.defaultModel ? JSON.stringify(agent.defaultModel) : null,
          );
      }
      for (const project of body.projects) {
        const exists = app.sqlite
          .prepare('SELECT 1 FROM projects WHERE host_id = ? AND name = ?')
          .get(host.id, project.name);
        if (!exists) {
          app.sqlite
            .prepare(
              'INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)',
            )
            .run(newId(), host.id, project.name, project.path, now);
        }
      }
      app.sqlite
        .prepare(
          'UPDATE hosts SET default_agent = ?, default_project = ?, setup_completed_at = ? WHERE id = ?',
        )
        .run(body.defaultAgent, body.defaultProject, now, host.id);
      enqueueOutbox(app.sqlite, host.id, 'config.apply', buildDesiredState(app.sqlite, host.id));
    })();

    return { ok: true, desired: buildDesiredState(app.sqlite, host.id) };
  });

  app.get('/api/v1/host/poll', { preHandler: authenticateHost(app) }, async (req) => {
    const query = req.query as { after?: string; timeout?: string };
    const after = !query.after || query.after === 'null' ? null : query.after;
    const seconds = Math.min(Math.max(Number(query.timeout ?? 30) || 30, 1), 60);
    const deadline = Date.now() + seconds * 1000;

    for (;;) {
      const messages = pendingAfter(app.sqlite, req.hostRow!.id, after);
      if (messages.length > 0 || Date.now() >= deadline) return { messages };
      await sleep(100);
    }
  });

  app.post('/api/v1/host/events', { preHandler: authenticateHost(app) }, async (req) => {
    const body = req.body as { messages?: unknown[] } | null;
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    let ack = '';
    for (const message of messages) {
      if (!message || typeof message !== 'object') continue;
      const env = message as { id: string; type: string };
      if (typeof env.id !== 'string' || typeof env.type !== 'string') continue;
      await applyInbound(app, req.hostRow!.id, env as never);
      ack = env.id;
    }
    return { ack };
  });
}
