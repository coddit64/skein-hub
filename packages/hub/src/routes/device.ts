import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import {
  approveDevice,
  denyDevice,
  pendingDevices,
  pollDevice,
  startDevice,
} from '../services/device.js';

const StartBody = z.object({
  name: z.string().min(1).max(64),
  hostname: z.string().min(1).max(255),
  os: z.string().min(1).max(64),
  arch: z.string().min(1).max(64),
  pubkey: z.string(),
});

const attempts = new Map<string, number[]>();

function limited(ip: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 30) return true;
  recent.push(now);
  attempts.set(ip, recent);
  while (attempts.size > 10_000) {
    const oldest = attempts.keys().next().value;
    if (oldest === undefined) break;
    attempts.delete(oldest);
  }
  return false;
}

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerDeviceRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/device/start', async (req, reply) => {
    if (limited(req.ip)) return reply.code(429).send({ error: 'too many attempts' });
    const parsed = StartBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    if (Buffer.from(parsed.data.pubkey, 'base64').length !== 32) {
      return reply.code(400).send({ error: 'invalid pubkey' });
    }
    return startDevice(app.sqlite, parsed.data, app.cfg.publicUrl);
  });

  app.post('/api/v1/device/poll', async (req, reply) => {
    if (limited(req.ip)) return reply.code(429).send({ error: 'too many attempts' });
    const parsed = z.object({ deviceCode: z.string().min(10) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    return pollDevice(app.sqlite, parsed.data.deviceCode);
  });

  app.get('/api/v1/device/pending', { preHandler: requireUser(app) }, async () => ({
    devices: pendingDevices(app.sqlite),
  }));

  app.post('/api/v1/device/:userCode/approve', { preHandler: requireUser(app) }, async (req, reply) => {
    const result = approveDevice(
      app.sqlite,
      tenantOf(app, req),
      req.user!.id,
      (req.params as { userCode: string }).userCode,
    );
    if (result.status === 'not-found') return reply.code(404).send({ error: 'no pending device with that code' });
    if (result.status === 'conflict') return reply.code(409).send({ error: 'host name already exists' });
    return { ok: true, hostId: result.hostId };
  });

  app.post('/api/v1/device/:userCode/deny', { preHandler: requireUser(app) }, async (req, reply) => {
    const ok = denyDevice(app.sqlite, req.user!.id, (req.params as { userCode: string }).userCode);
    if (!ok) return reply.code(404).send({ error: 'no pending device with that code' });
    return { ok: true };
  });
}
