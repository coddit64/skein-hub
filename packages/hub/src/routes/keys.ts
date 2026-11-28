import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hostFingerprint } from '@skein/shared';
import { requireUser } from './auth.js';
import {
  addGrant,
  createProviderKey,
  listProviderKeys,
  revokeGrant,
} from '../services/keys.js';

const GrantBody = z.strictObject({
  provider: z.enum(['openrouter', 'opencode-go', 'opencode']),
  label: z.string().min(1).max(64),
  fingerprint: z.string().min(1).max(64),
  grants: z
    .array(z.strictObject({ hostId: z.string().min(1), sealedBlob: z.string().min(1) }))
    .max(50),
  confirmedFingerprints: z.record(z.string()).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

const AddGrantBody = z.strictObject({
  hostId: z.string().min(1),
  sealedBlob: z.string().min(1),
  confirmedFingerprints: z.record(z.string()).optional(),
});

function fingerprintConfirmed(
  app: FastifyInstance,
  hostId: string,
  confirmed: Record<string, string>,
): boolean {
  const host = app.sqlite
    .prepare('SELECT pubkey, pubkey_verified_at FROM hosts WHERE id = ?')
    .get(hostId) as { pubkey: string; pubkey_verified_at: string | null } | undefined;
  if (!host) return false;
  if (host.pubkey_verified_at) return true;
  return confirmed[hostId] === hostFingerprint(host.pubkey);
}

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

function hostBelongsToTenant(
  app: FastifyInstance,
  tenantId: string,
  hostId: string,
): boolean {
  const row = app.sqlite.prepare('SELECT tenant_id FROM hosts WHERE id = ?').get(hostId) as
    | { tenant_id: string }
    | undefined;
  return !!row && row.tenant_id === tenantId;
}

export async function registerKeyRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/provider-keys', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = GrantBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const tenantId = tenantOf(app, req);
    const confirmed = parsed.data.confirmedFingerprints ?? {};
    for (const grant of parsed.data.grants) {
      if (!hostBelongsToTenant(app, tenantId, grant.hostId)) {
        return reply.code(400).send({ error: 'unknown host' });
      }
      if (!fingerprintConfirmed(app, grant.hostId, confirmed)) {
        return reply.code(400).send({ error: 'host fingerprint not confirmed' });
      }
    }

    if (
      parsed.data.expiresAt &&
      new Date(parsed.data.expiresAt).getTime() <= Date.now()
    ) {
      return reply.code(400).send({ error: 'expiry must be in the future' });
    }
    const { keyId } = createProviderKey(app.sqlite, {
      tenantId,
      provider: parsed.data.provider,
      label: parsed.data.label,
      fingerprint: parsed.data.fingerprint,
      createdBy: req.user!.id,
      grants: parsed.data.grants,
      expiresAt: parsed.data.expiresAt ?? null,
    });
    return { keyId };
  });

  app.get('/api/v1/provider-keys', { preHandler: requireUser(app) }, async (req) => ({
    keys: listProviderKeys(app.sqlite, tenantOf(app, req)),
  }));

  app.post(
    '/api/v1/provider-keys/:id/grants',
    { preHandler: requireUser(app) },
    async (req, reply) => {
      const parsed = AddGrantBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

      const tenantId = tenantOf(app, req);
      const key = app.sqlite
        .prepare('SELECT provider FROM provider_keys WHERE id = ? AND tenant_id = ?')
        .get((req.params as { id: string }).id, tenantId) as { provider: 'openrouter' | 'opencode-go' | 'opencode' } | undefined;
      if (!key) return reply.code(404).send({ error: 'key not found' });
      if (!hostBelongsToTenant(app, tenantId, parsed.data.hostId)) {
        return reply.code(400).send({ error: 'unknown host' });
      }
      if (
        !fingerprintConfirmed(
          app,
          parsed.data.hostId,
          parsed.data.confirmedFingerprints ?? {},
        )
      ) {
        return reply.code(400).send({ error: 'host fingerprint not confirmed' });
      }

      try {
        addGrant(app.sqlite, {
          keyId: (req.params as { id: string }).id,
          provider: key.provider,
          hostId: parsed.data.hostId,
          sealedBlob: parsed.data.sealedBlob,
        });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not grant key' });
      }
      return { ok: true };
    },
  );

  app.delete(
    '/api/v1/provider-keys/:id/grants/:hostId',
    { preHandler: requireUser(app) },
    async (req, reply) => {
      const params = req.params as { id: string; hostId: string };
      const tenantId = tenantOf(app, req);
      const key = app.sqlite
        .prepare('SELECT id FROM provider_keys WHERE id = ? AND tenant_id = ?')
        .get(params.id, tenantId);
      if (!key) return reply.code(404).send({ error: 'key not found' });
      if (!hostBelongsToTenant(app, tenantId, params.hostId)) {
        return reply.code(400).send({ error: 'unknown host' });
      }
      revokeGrant(app.sqlite, {
        tenantId,
        keyId: params.id,
        hostId: params.hostId,
        actor: req.user!.id,
      });
      return { ok: true };
    },
  );
}
