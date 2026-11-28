import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isAbsolute } from 'node:path';
import { newId, hostFingerprint } from '@skein/shared';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { buildDesiredState } from '../services/desiredState.js';
import { enqueueOutbox } from '../services/outbox.js';

const AgentInput = z.object({
  id: z.enum(['claude', 'opencode', 'pi']),
  enabled: z.boolean(),
  defaultModel: z
    .object({ provider: z.enum(['openrouter', 'opencode-go', 'opencode']), modelId: z.string().min(1) })
    .nullable()
    .optional(),
});

const PatchBody = z.object({
  agents: z.array(AgentInput).max(3).optional(),
  defaultAgent: z.enum(['claude', 'opencode', 'pi']).nullable().optional(),
  defaultProject: z.string().max(64).nullable().optional(),
  labels: z.record(z.string().max(64)).optional(),
  maxPolicy: z.enum(['read_only', 'workspace', 'full']).optional(),
  delegationPolicy: z.enum(['auto', 'ask']).optional(),
  friendlyName: z.string().max(64).nullable().optional(),
  maintenance: z.boolean().optional(),
  updateRing: z.enum(['stable', 'beta']).optional(),
});

const ProjectBody = z.object({
  name: z.string().min(1).max(64),
  path: z.string().min(1),
});

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

function hostOf(app: FastifyInstance, tenantId: string, hostId: string) {
  const row = app.sqlite
    .prepare('SELECT * FROM hosts WHERE id = ? AND tenant_id = ?')
    .get(hostId, tenantId) as Record<string, unknown> | undefined;
  return row ?? null;
}

function hostDetail(app: FastifyInstance, host: Record<string, unknown>) {
  const agents = app.sqlite
    .prepare('SELECT agent, version, path, enabled, default_model FROM host_agents WHERE host_id = ? ORDER BY agent')
    .all(host.id as string) as {
    agent: string;
    version: string | null;
    path: string | null;
    enabled: number;
    default_model: string | null;
  }[];
  return {
    id: host.id,
    name: host.name,
    friendlyName: host.friendly_name ?? null,
    maintenance: host.maintenance === 1,
    updateRing: host.update_ring ?? 'stable',
    skeinVersion: host.skein_version ?? null,
    status: host.status,
    os: host.os,
    arch: host.arch,
    lastSeen: host.last_seen,
    pubkey: host.pubkey,
    fingerprint: hostFingerprint(host.pubkey as string),
    pubkeyVerifiedAt: host.pubkey_verified_at,
    labels: JSON.parse(host.labels as string),
    maxPolicy: host.max_policy,
    delegationPolicy: host.delegation_policy,
    defaultAgent: host.default_agent,
    defaultProject: host.default_project,
    agents: agents.map((a) => ({
      id: a.agent,
      installed: !!(a.version || a.path),
      enabled: a.enabled === 1,
      version: a.version,
      path: a.path,
      defaultModel: a.default_model ? JSON.parse(a.default_model) : null,
    })),
    projects: app.sqlite
      .prepare('SELECT id, name, path FROM projects WHERE host_id = ? ORDER BY name')
      .all(host.id as string),
  };
}

export async function registerHostConfigRoutes(app: FastifyInstance): Promise<void> {
  app.patch('/api/v1/hosts/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = PatchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const tenantId = tenantOf(app, req);
    const hostId = (req.params as { id: string }).id;
    const host = hostOf(app, tenantId, hostId);
    if (!host) return reply.code(404).send({ error: 'host not found' });

    const body = parsed.data;
    try {
      app.sqlite.transaction(() => {
        const next = {
          labels: body.labels !== undefined ? JSON.stringify(body.labels) : (host.labels as string),
          maxPolicy: body.maxPolicy ?? (host.max_policy as string),
          delegationPolicy: body.delegationPolicy ?? (host.delegation_policy as string),
          defaultAgent:
            body.defaultAgent !== undefined ? body.defaultAgent : (host.default_agent as string | null),
          defaultProject:
            body.defaultProject !== undefined
              ? body.defaultProject
              : (host.default_project as string | null),
          maintenance:
            body.maintenance !== undefined
              ? (body.maintenance ? 1 : 0)
              : (host.maintenance as number),
          updateRing: body.updateRing ?? (host.update_ring as string),
          friendlyName:
            body.friendlyName !== undefined
              ? body.friendlyName?.trim() || null
              : (host.friendly_name as string | null),
        };

        app.sqlite
          .prepare(
            'UPDATE hosts SET labels=?, max_policy=?, delegation_policy=?, default_agent=?, default_project=?, friendly_name=?, maintenance=?, update_ring=? WHERE id=?',
          )
          .run(
            next.labels,
            next.maxPolicy,
            next.delegationPolicy,
            next.defaultAgent,
            next.defaultProject,
            next.friendlyName,
            next.maintenance,
            next.updateRing,
            hostId,
          );

        for (const agent of body.agents ?? []) {
          app.sqlite
            .prepare(
              `INSERT INTO host_agents (host_id, agent, enabled, default_model)
               VALUES (?, ?, ?, ?)
               ON CONFLICT (host_id, agent) DO UPDATE SET
                 enabled = excluded.enabled, default_model = excluded.default_model`,
            )
            .run(
              hostId,
              agent.id,
              agent.enabled ? 1 : 0,
              agent.defaultModel ? JSON.stringify(agent.defaultModel) : null,
            );
        }

        const desired = buildDesiredState(app.sqlite, hostId);
        if (desired.defaultAgent) {
          const enabled = desired.agents.find(
            (a) => a.id === desired.defaultAgent && a.enabled,
          );
          if (!enabled) throw new Error('default agent is not enabled');
        }
        if (
          desired.defaultProject &&
          !desired.projects.some((p) => p.name === desired.defaultProject)
        ) {
          throw new Error('default project does not exist');
        }
        enqueueOutbox(app.sqlite, hostId, 'config.apply', desired);

        // A key may have been granted before this agent was enabled. Re-send
        // every active sealed grant so the newly enabled adapter gets it.
        if (body.agents?.some((agent) => agent.enabled)) {
          const grants = app.sqlite
            .prepare(
              `SELECT g.key_id, g.sealed_blob, k.provider
               FROM key_grants g JOIN provider_keys k ON k.id = g.key_id
               WHERE g.host_id = ? AND g.state IN ('active', 'applied')
                 AND (k.expires_at IS NULL OR k.expires_at > ?)`,
            )
            .all(hostId, new Date().toISOString()) as {
              key_id: string;
              sealed_blob: string;
              provider: string;
            }[];
          for (const grant of grants) {
            enqueueOutbox(app.sqlite, hostId, 'key.grant', {
              provider: grant.provider,
              keyId: grant.key_id,
              sealedBlob: grant.sealed_blob,
            });
          }
        }
      })();
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'invalid config' });
    }

    return { desired: buildDesiredState(app.sqlite, hostId) };
  });

  app.post(
    '/api/v1/hosts/:id/projects',
    { preHandler: requireUser(app) },
    async (req, reply) => {
      const parsed = ProjectBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
      if (!isAbsolute(parsed.data.path)) {
        return reply.code(400).send({ error: 'path must be absolute' });
      }

      const tenantId = tenantOf(app, req);
      const hostId = (req.params as { id: string }).id;
      if (!hostOf(app, tenantId, hostId)) return reply.code(404).send({ error: 'host not found' });

      const id = newId();
      try {
        app.sqlite.transaction(() => {
          app.sqlite
            .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(id, hostId, parsed.data.name, parsed.data.path, new Date().toISOString());
          enqueueOutbox(app.sqlite, hostId, 'config.apply', buildDesiredState(app.sqlite, hostId));
        })();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('UNIQUE')) return reply.code(409).send({ error: 'project name exists' });
        throw err;
      }
      return reply.code(201).send({ id, ...parsed.data });
    },
  );

  app.delete(
    '/api/v1/hosts/:id/projects/:projectId',
    { preHandler: requireUser(app) },
    async (req, reply) => {
      const tenantId = tenantOf(app, req);
      const params = req.params as { id: string; projectId: string };
      const host = hostOf(app, tenantId, params.id);
      if (!host) return reply.code(404).send({ error: 'host not found' });

      const project = app.sqlite
        .prepare('SELECT id, name FROM projects WHERE id = ? AND host_id = ?')
        .get(params.projectId, params.id) as { id: string; name: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'project not found' });
      if (host.default_project === project.name) {
        return reply.code(400).send({ error: 'cannot remove the default project' });
      }

      app.sqlite.transaction(() => {
        app.sqlite.prepare('DELETE FROM projects WHERE id = ?').run(project.id);
        enqueueOutbox(app.sqlite, params.id, 'config.apply', buildDesiredState(app.sqlite, params.id));
      })();
      return { ok: true };
    },
  );

  app.get('/api/v1/hosts/:id/config', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const hostId = (req.params as { id: string }).id;
    const host = hostOf(app, tenantId, hostId);
    if (!host) return reply.code(404).send({ error: 'host not found' });
    return {
      host: hostDetail(app, host),
      desired: buildDesiredState(app.sqlite, hostId),
      observed: {
        agents: hostDetail(app, host).agents,
        projects: hostDetail(app, host).projects,
      },
    };
  });

  app.get('/api/v1/hosts/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const host = hostOf(app, tenantId, (req.params as { id: string }).id);
    if (!host) return reply.code(404).send({ error: 'host not found' });
    return { host: hostDetail(app, host) };
  });
}
