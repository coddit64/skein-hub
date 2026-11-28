import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';

function requireMcpAdmin(app: FastifyInstance) {
  const auth = requireUser(app);
  return async (req: FastifyRequest, reply: Parameters<typeof auth>[1]) => {
    await auth(req, reply);
    if (reply.sent) return;
    const row = app.sqlite
      .prepare('SELECT platform_admin, tenant_admin FROM users WHERE id = ?')
      .get(req.user!.id) as { platform_admin: number; tenant_admin: number };
    if (row.platform_admin !== 1 && row.tenant_admin !== 1) {
      return reply.code(403).send({ error: 'admin access required' });
    }
  };
}
import { authenticateHost } from '../ws/handler.js';
import { MCP_CATALOG } from '../catalog/mcp.js';
import {
  createMcpServer,
  deleteMcpServer,
  enqueueMcpCheck,
  listMcpServers,
  reapplyMcp,
  reportMcpResults,
  rotateMcpConfigs,
  setMcpAssignments,
  setMcpEnabled,
  updateMcpServer,
} from '../services/mcp.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const Agent = z.enum(['claude', 'opencode', 'pi']);

const CreateBody = z.object({
  name: z.string().min(1).max(80),
  transport: z.enum(['stdio', 'http']),
  command: z.string().max(500).nullable().optional(),
  args: z.array(z.string().max(500)).max(50).optional(),
  cwd: z.string().max(500).nullable().optional(),
  url: z.string().url().nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  targets: z
    .array(z.object({ hostId: z.string().min(1), agent: Agent }))
    .min(1)
    .max(100),
  sealedConfigs: z
    .array(z.object({ hostId: z.string().min(1), sealedBlob: z.string().min(1) }))
    .max(50)
    .optional(),
});

const UpdateBody = z.object({
  name: z.string().min(1).max(80).optional(),
  transport: z.enum(['stdio', 'http']).optional(),
  command: z.string().max(500).nullable().optional(),
  args: z.array(z.string().max(500)).max(50).optional(),
  cwd: z.string().max(500).nullable().optional(),
  url: z.string().url().nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  enabled: z.boolean().optional(),
});

const SealBody = z.object({
  sealedConfigs: z
    .array(z.object({ hostId: z.string().min(1), sealedBlob: z.string().min(1) }))
    .min(1)
    .max(50),
});

const AssignBody = z.object({
  targets: z
    .array(z.object({ hostId: z.string().min(1), agent: Agent }))
    .min(1)
    .max(100),
  sealedConfigs: z
    .array(z.object({ hostId: z.string().min(1), sealedBlob: z.string().min(1) }))
    .max(50)
    .optional(),
});

const ReportBody = z.object({
  results: z
    .array(
      z.object({
        serverId: z.string().min(1),
        agent: Agent,
        status: z.enum(['applied', 'failed']),
        error: z.string().max(500).optional(),
      }),
    )
    .max(500),
});

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/mcp-catalog', { preHandler: requireMcpAdmin(app) }, async () => ({
    entries: MCP_CATALOG,
  }));

  app.get('/api/v1/mcp-servers', { preHandler: requireMcpAdmin(app) }, async (req) => ({
    servers: listMcpServers(app.sqlite, tenantOf(app, req)),
  }));

  app.post('/api/v1/mcp-servers', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const body = parsed.data;
    if (body.transport === 'stdio' && !body.command) {
      return reply.code(400).send({ error: 'command is required for stdio servers' });
    }
    if (body.transport === 'http' && !body.url) {
      return reply.code(400).send({ error: 'url is required for HTTP servers' });
    }
    const tenantId = tenantOf(app, req);
    try {
      const result = createMcpServer(app.sqlite, {
        tenantId,
        name: body.name,
        transport: body.transport,
        command: body.command ?? null,
        args: body.args ?? [],
        cwd: body.cwd ?? null,
        url: body.url ?? null,
        description: body.description ?? null,
        targets: body.targets,
        sealedConfigs: body.sealedConfigs ?? [],
        createdBy: req.user!.id,
      });
      return reply.code(201).send(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'could not create MCP server';
      return reply.code(message.includes('UNIQUE') ? 409 : 400).send({
        error: message.includes('UNIQUE') ? 'MCP server name already exists' : message,
      });
    }
  });

  app.patch('/api/v1/mcp-servers/:id', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    const parsed = UpdateBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const id = (req.params as { id: string }).id;
    const tenantId = tenantOf(app, req);
    try {
      if (!updateMcpServer(app.sqlite, tenantId, id, parsed.data, req.user!.id)) {
        return reply.code(404).send({ error: 'MCP server not found' });
      }
      if (parsed.data.enabled !== undefined) {
        setMcpEnabled(app.sqlite, tenantId, id, parsed.data.enabled, req.user!.id);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'could not update MCP server';
      return reply.code(message.includes('UNIQUE') ? 409 : 400).send({
        error: message.includes('UNIQUE') ? 'MCP server name already exists' : message,
      });
    }
    return { ok: true };
  });

  app.put('/api/v1/mcp-servers/:id/secrets', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    const parsed = SealBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    try {
      if (
        !rotateMcpConfigs(
          app.sqlite,
          tenantOf(app, req),
          (req.params as { id: string }).id,
          parsed.data.sealedConfigs,
          req.user!.id,
        )
      ) {
        return reply.code(404).send({ error: 'MCP server not found' });
      }
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not rotate config' });
    }
    return { ok: true };
  });

  app.put('/api/v1/mcp-servers/:id/assignments', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    const parsed = AssignBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    try {
      if (
        !setMcpAssignments(
          app.sqlite,
          tenantOf(app, req),
          (req.params as { id: string }).id,
          parsed.data.targets,
          parsed.data.sealedConfigs ?? [],
          req.user!.id,
        )
      ) {
        return reply.code(404).send({ error: 'MCP server not found' });
      }
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not update assignments' });
    }
    return { ok: true };
  });

  app.post('/api/v1/mcp-servers/:id/check', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    if (!enqueueMcpCheck(app.sqlite, tenantOf(app, req), (req.params as { id: string }).id)) {
      return reply.code(404).send({ error: 'MCP server not found' });
    }
    return { ok: true };
  });

  app.post('/api/v1/mcp-servers/:id/reapply', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    if (!reapplyMcp(app.sqlite, tenantOf(app, req), (req.params as { id: string }).id)) {
      return reply.code(404).send({ error: 'MCP server not found' });
    }
    return { ok: true };
  });

  app.delete('/api/v1/mcp-servers/:id', { preHandler: requireMcpAdmin(app) }, async (req, reply) => {
    if (
      !deleteMcpServer(
        app.sqlite,
        tenantOf(app, req),
        (req.params as { id: string }).id,
        req.user!.id,
      )
    ) {
      return reply.code(404).send({ error: 'MCP server not found' });
    }
    return { ok: true };
  });

  app.post('/api/v1/host/mcp/report', { preHandler: authenticateHost(app) }, async (req, reply) => {
    const parsed = ReportBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    reportMcpResults(app.sqlite, req.hostRow!.id, parsed.data.results);
    return { ok: true };
  });
}
