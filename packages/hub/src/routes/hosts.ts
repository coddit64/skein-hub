import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hostFingerprint, newId, resolveInstallCommand } from '@skein/shared';
import { requireUser } from './auth.js';
import { hashToken, newToken } from '../services/tokens.js';
import { recordAudit } from '../services/audit.js';
import { closeHost } from '../ws/registry.js';
import { enqueueOutbox } from '../services/outbox.js';
import { getToolchains } from '../ops/toolchains.js';

export function revokeHost(
  app: FastifyInstance,
  hostId: string,
  tenantId: string,
  actor: string,
  action: string,
): void {
  const now = new Date().toISOString();
  app.sqlite
    .prepare("UPDATE hosts SET status = 'offline', revoked_at = ?, token_hash = ? WHERE id = ?")
    .run(now, `revoked-${hostId}-${Date.now()}`, hostId);
  closeHost(hostId);
  app.sqlite
    .prepare(
      `UPDATE tasks SET state = 'canceled', finished_at = ?
       WHERE host_id = ?
       AND state IN ('dispatched', 'running', 'question_pending', 'queued')`,
    )
    .run(now, hostId);
  app.sqlite
    .prepare("UPDATE outbox SET state = 'acked' WHERE host_id = ? AND state = 'pending'")
    .run(hostId);
  recordAudit(app.sqlite, { tenantId, actor, action, target: hostId });
}

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerHostRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/hosts', { preHandler: requireUser(app) }, async (req) => {
    const user = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
      tenant_id: string;
    };
    const rows = app.sqlite
      .prepare(
        `SELECT id, name, status, last_seen, labels, max_policy, delegation_policy, default_agent,
                pubkey, pubkey_verified_at, os, arch, friendly_name, maintenance, update_ring,
                skein_version
         FROM hosts WHERE tenant_id = ? AND revoked_at IS NULL ORDER BY name`,
      )
      .all(user.tenant_id) as {
      id: string;
      name: string;
      status: string;
      last_seen: string | null;
      labels: string;
      max_policy: string;
      delegation_policy: string;
      default_agent: string | null;
      pubkey: string;
      pubkey_verified_at: string | null;
      os: string;
      arch: string;
      friendly_name: string | null;
      maintenance: number;
      update_ring: string;
      skein_version: string | null;
    }[];

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      friendlyName: row.friendly_name,
      maintenance: row.maintenance === 1,
      updateRing: row.update_ring,
      skeinVersion: row.skein_version,
      status: row.status,
      lastSeen: row.last_seen,
      labels: JSON.parse(row.labels) as Record<string, string>,
      maxPolicy: row.max_policy,
      delegationPolicy: row.delegation_policy,
      defaultAgent: row.default_agent,
      pubkey: row.pubkey,
      fingerprint: hostFingerprint(row.pubkey),
      pubkeyVerifiedAt: row.pubkey_verified_at,
      os: row.os,
      arch: row.arch,
      agents: (
        app.sqlite
          .prepare('SELECT agent, version, path, enabled, default_model FROM host_agents WHERE host_id = ? ORDER BY agent')
          .all(row.id) as {
          agent: string;
          version: string | null;
          path: string | null;
          enabled: number;
          default_model: string | null;
        }[]
      ).map((a) => ({
        id: a.agent,
        installed: !!(a.version || a.path),
        version: a.version,
        enabled: a.enabled === 1,
        defaultModel: a.default_model ? JSON.parse(a.default_model) : null,
      })),
    }));
  });

  app.post(
    '/api/v1/hosts/:id/agents/:agent/install',
    { preHandler: requireUser(app) },
    async (req, reply) => {
      const tenantId = tenantOf(app, req);
      const { id: hostId, agent } = req.params as { id: string; agent: string };
      if (!['claude', 'opencode', 'pi'].includes(agent)) {
        return reply.code(400).send({ error: 'unknown agent' });
      }
      const host = app.sqlite
        .prepare(
          'SELECT id, arch FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL',
        )
        .get(hostId, tenantId) as { id: string; arch: string } | undefined;
      if (!host) return reply.code(404).send({ error: 'host not found' });
      const command = resolveInstallCommand(
        getToolchains(app.sqlite, tenantId),
        agent as 'claude' | 'opencode' | 'pi',
        host.arch,
      );
      if (!command.trim()) {
        return reply.code(400).send({ error: 'no install command configured for this agent' });
      }
      enqueueOutbox(app.sqlite, hostId, 'tool.install', {
        requestId: newId(),
        agent,
        command,
      });
      recordAudit(app.sqlite, {
        tenantId,
        actor: req.user!.id,
        action: 'host.agent.install',
        target: hostId,
        detail: { agent },
      });
      return { ok: true };
    },
  );

  app.post('/api/v1/hosts/:id/update', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const hostId = (req.params as { id: string }).id;
    const host = app.sqlite
      .prepare(
        'SELECT id, update_ring FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL',
      )
      .get(hostId, tenantId) as { id: string; update_ring: string } | undefined;
    if (!host) return reply.code(404).send({ error: 'host not found' });
    const ring = host.update_ring === 'beta' ? 'beta' : 'stable';
    enqueueOutbox(app.sqlite, hostId, 'host.update', { ring, restart: true });
    recordAudit(app.sqlite, {
      tenantId,
      actor: req.user!.id,
      action: 'host.update',
      target: hostId,
      detail: { ring },
    });
    return { ok: true, ring };
  });

  app.delete('/api/v1/hosts/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const hostId = (req.params as { id: string }).id;
    const host = app.sqlite
      .prepare('SELECT id FROM hosts WHERE id = ? AND tenant_id = ?')
      .get(hostId, tenantId) as { id: string } | undefined;
    if (!host) return reply.code(404).send({ error: 'host not found' });

    revokeHost(app, hostId, tenantId, req.user!.id, 'host.revoke');
    return { ok: true };
  });

  app.post('/api/v1/hosts/:id/token', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const hostId = (req.params as { id: string }).id;
    const host = app.sqlite
      .prepare('SELECT id FROM hosts WHERE id = ? AND tenant_id = ?')
      .get(hostId, tenantId) as { id: string } | undefined;
    if (!host) return reply.code(404).send({ error: 'host not found' });

    const token = newToken();
    app.sqlite
      .prepare('UPDATE hosts SET token_hash = ?, revoked_at = NULL WHERE id = ?')
      .run(hashToken(token), hostId);
    closeHost(hostId);
    recordAudit(app.sqlite, {
      tenantId,
      actor: req.user!.id,
      action: 'host.rotate',
      target: hostId,
    });
    return { token };
  });
}
