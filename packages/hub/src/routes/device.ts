import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireTenantAdmin } from './auth.js';
import { approveDevice, denyDevice, pollDevice, startDevice } from '../services/device.js';

const StartBody = z.object({
  name: z.string().min(1).max(64),
  hostname: z.string().min(1).max(255),
  os: z.string().min(1).max(64),
  arch: z.string().min(1).max(64),
  pubkey: z.string(),
});

const CodeParams = z.object({
  userCode: z.string().min(6).max(40),
});

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerDeviceRoutes(app: FastifyInstance): Promise<void> {
  // Per-app buckets so tests and multiple app instances do not share counters.
  const attempts = new Map<string, number[]>();
  function limited(bucket: string, ip: string, max: number): boolean {
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const recent = (attempts.get(key) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= max) return true;
    recent.push(now);
    attempts.set(key, recent);
    while (attempts.size > 20_000) {
      const oldest = attempts.keys().next().value;
      if (oldest === undefined) break;
      attempts.delete(oldest);
    }
    return false;
  }

  app.post('/api/v1/device/start', async (req, reply) => {
    if (limited('start', req.ip, 30)) return reply.code(429).send({ error: 'too many attempts' });
    const parsed = StartBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    if (Buffer.from(parsed.data.pubkey, 'base64').length !== 32) {
      return reply.code(400).send({ error: 'invalid pubkey' });
    }
    return startDevice(app.sqlite, parsed.data, app.cfg.publicUrl);
  });

  app.post('/api/v1/device/poll', async (req, reply) => {
    // The daemon polls every 2s; allow headroom but keep an unauthenticated cap.
    if (limited('poll', req.ip, 600)) return reply.code(429).send({ error: 'too many attempts' });
    const parsed = z.object({ deviceCode: z.string().min(10) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    return pollDevice(app.sqlite, parsed.data.deviceCode);
  });

  // Approval is a tenant-admin action. There is deliberately no global pending list: the host
  // prints a one-time code, and the admin enters it here. That keeps the code secret from other
  // tenants and makes the code the capability for this device flow.
  app.post('/api/v1/device/:userCode/approve', { preHandler: requireTenantAdmin(app) }, async (req, reply) => {
    if (limited('decide', req.ip, 20)) return reply.code(429).send({ error: 'too many attempts' });
    const params = CodeParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'invalid code' });
    const result = approveDevice(
      app.sqlite,
      tenantOf(app, req),
      req.user!.id,
      params.data.userCode,
    );
    if (result.status === 'not-found') return reply.code(404).send({ error: 'no pending device with that code' });
    if (result.status === 'conflict') return reply.code(409).send({ error: 'host name already exists' });
    return { ok: true, hostId: result.hostId };
  });

  app.post('/api/v1/device/:userCode/deny', { preHandler: requireTenantAdmin(app) }, async (req, reply) => {
    if (limited('decide', req.ip, 20)) return reply.code(429).send({ error: 'too many attempts' });
    const params = CodeParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'invalid code' });
    const ok = denyDevice(
      app.sqlite,
      tenantOf(app, req),
      req.user!.id,
      params.data.userCode,
    );
    if (!ok) return reply.code(404).send({ error: 'no pending device with that code' });
    return { ok: true };
  });
}
