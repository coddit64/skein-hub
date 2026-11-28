import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createReadStream } from 'node:fs';
import { requireUser } from './auth.js';
import { authenticateHost } from '../ws/handler.js';
import {
  artifactAccessibleToHost,
  artifactLimits,
  artifactMeta,
  artifactOwned,
  artifactPath,
  listArtifactsForHost,
  listArtifactsForTenant,
  saveArtifact,
  shareArtifact,
} from '../services/artifacts.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

function header(req: FastifyRequest, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function decodeHeader(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function registerArtifactRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
    done(null, payload);
  });
  const limits = artifactLimits(app.cfg);

  app.post(
    '/api/v1/host/artifacts',
    {
      onRequest: authenticateHost(app),
      bodyLimit: limits.maxBytes + 1,
    },
    async (req, reply) => {
      const host = req.hostRow!;
      const name = decodeHeader(header(req, 'x-skein-name'));
      if (!name) return reply.code(400).send({ error: 'x-skein-name is required' });
      const declared = Number(header(req, 'content-length') || 0);
      if (declared > limits.maxBytes) {
        return reply.code(413).send({ error: `artifact exceeds ${limits.maxBytes} bytes` });
      }
      const shareName = decodeHeader(header(req, 'x-skein-share-to'));
      let shareHostIds: string[] = [];
      if (shareName) {
        const target = app.sqlite
          .prepare('SELECT id FROM hosts WHERE tenant_id = ? AND name = ? AND revoked_at IS NULL')
          .get(host.tenant_id, shareName) as { id: string } | undefined;
        if (!target) return reply.code(400).send({ error: 'unknown share target' });
        shareHostIds = [target.id];
      }
      try {
        const result = await saveArtifact(app.sqlite, app.cfg, host, {
          name,
          mime: header(req, 'x-skein-mime') || 'application/octet-stream',
          taskId: header(req, 'x-skein-task-id') || null,
          expectedSha256: header(req, 'x-skein-sha256') || null,
          shareHostIds,
          origin: 'host',
          stream: req.body as NodeJS.ReadableStream,
        });
        return reply.code(201).send(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'could not store artifact';
        const status = message.includes('exceeds') ? 413 : 400;
        return reply.code(status).send({ error: message });
      }
    },
  );

  app.post(
    '/api/v1/artifacts',
    {
      onRequest: requireUser(app),
      bodyLimit: limits.maxBytes + 1,
    },
    async (req: FastifyRequest, reply) => {
      const targetIds = String(header(req, 'x-skein-targets') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (targetIds.length === 0 || targetIds.length > 20) {
        return reply.code(400).send({ error: 'select at least one target host' });
      }
      const name = decodeHeader(header(req, 'x-skein-name'));
      if (!name) return reply.code(400).send({ error: 'x-skein-name is required' });
      const tenantId = tenantOf(app, req);
      const hosts = targetIds.map(
        (id) =>
          app.sqlite
            .prepare('SELECT id, tenant_id FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
            .get(id, tenantId) as { id: string; tenant_id: string } | undefined,
      );
      if (hosts.some((host) => !host)) {
        return reply.code(400).send({ error: 'unknown target host' });
      }
      const owner = hosts[0]!;
      const declared = Number(header(req, 'content-length') || 0);
      if (declared > limits.maxBytes) {
        return reply.code(413).send({ error: `artifact exceeds ${limits.maxBytes} bytes` });
      }
      try {
        const result = await saveArtifact(app.sqlite, app.cfg, owner, {
          name,
          mime: header(req, 'x-skein-mime') || 'application/octet-stream',
          taskId: null,
          expectedSha256: header(req, 'x-skein-sha256') || null,
          shareHostIds: targetIds,
          origin: 'portal',
          stream: req.body as NodeJS.ReadableStream,
        });
        return reply.code(201).send(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'could not store artifact';
        return reply.code(message.includes('exceeds') ? 413 : 400).send({ error: message });
      }
    },
  );

  app.get('/api/v1/host/artifacts', { preHandler: authenticateHost(app) }, async (req) => ({
    artifacts: listArtifactsForHost(app.sqlite, req.hostRow!.id).map(artifactMeta),
  }));

  app.get('/api/v1/host/artifacts/:id', { preHandler: authenticateHost(app) }, async (req, reply) => {
    const artifact = artifactAccessibleToHost(
      app.sqlite,
      req.hostRow!.id,
      (req.params as { id: string }).id,
    );
    if (!artifact) return reply.code(404).send({ error: 'artifact not found' });
    reply
      .header('content-type', artifact.mime)
      .header('content-length', String(artifact.size))
      .header('x-skein-sha256', artifact.sha256)
      .header(
        'content-disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(artifact.name)}`,
      );
    return reply.send(createReadStream(artifactPath(limits, artifact.sha256)));
  });

  app.post('/api/v1/host/artifacts/:id/share', { preHandler: authenticateHost(app) }, async (req, reply) => {
    const parsed = z.object({ targetHost: z.string().min(1).max(64) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    try {
      return shareArtifact(
        app.sqlite,
        req.hostRow!,
        (req.params as { id: string }).id,
        parsed.data.targetHost,
      );
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not share' });
    }
  });

  app.get('/api/v1/artifacts', { preHandler: requireUser(app) }, async (req) => ({
    artifacts: listArtifactsForTenant(app.sqlite, tenantOf(app, req)).map(artifactMeta),
  }));

  app.get('/api/v1/artifacts/:id/download', { preHandler: requireUser(app) }, async (req, reply) => {
    const artifact = artifactOwned(
      app.sqlite,
      tenantOf(app, req),
      (req.params as { id: string }).id,
    );
    if (!artifact) return reply.code(404).send({ error: 'artifact not found' });
    reply
      .header('content-type', artifact.mime)
      .header('content-length', String(artifact.size))
      .header('x-skein-sha256', artifact.sha256)
      .header(
        'content-disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(artifact.name)}`,
      );
    return reply.send(createReadStream(artifactPath(limits, artifact.sha256)));
  });
}
