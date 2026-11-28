import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { authenticateHost } from '../ws/handler.js';
import { SKILL_CATALOG } from '../catalog/skill-catalog.js';
import {
  createSkill,
  deleteSkill,
  listSkills,
  reapplySkill,
  reportSkillResults,
  setSkillAssignments,
  setSkillEnabled,
} from '../services/skills.js';

function requireSkillAdmin(app: FastifyInstance) {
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

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

const Agent = z.enum(['claude', 'opencode', 'pi']);
const Target = z.object({ hostId: z.string().min(1), agent: Agent });
const FileBody = z.object({ path: z.string().min(1).max(200), content: z.string().max(262144) });

const CreateBody = z.object({
  name: z.string().min(1).max(64),
  description: z.string().min(1).max(1024),
  body: z.string().max(200000),
  files: z.array(FileBody).max(50).optional(),
  targets: z.array(Target).min(1).max(100),
});

const AssignmentBody = z.object({ targets: z.array(Target).min(1).max(100) });
const EnabledBody = z.object({ enabled: z.boolean() });
const CatalogInstallBody = z.object({
  targets: z.array(Target).min(1).max(100),
});

const ReportBody = z.object({
  results: z
    .array(
      z.object({
        skillId: z.string().min(1),
        agent: Agent,
        status: z.enum(['applied', 'failed']),
        error: z.string().max(500).optional(),
      }),
    )
    .max(500),
});

export async function registerSkillRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/skills', { preHandler: requireSkillAdmin(app) }, async (req) => ({
    skills: listSkills(app.sqlite, tenantOf(app, req)),
  }));

  app.get('/api/v1/skills/catalog', { preHandler: requireSkillAdmin(app) }, async () => ({
    entries: SKILL_CATALOG.map((entry) => ({
      id: entry.id,
      name: entry.name,
      title: entry.title,
      description: entry.description,
      category: entry.category,
      source: entry.source,
      license: entry.license,
      author: entry.author,
      fileCount: entry.files.length,
    })),
  }));

  app.post('/api/v1/skills/catalog/:id/install', { preHandler: requireSkillAdmin(app) }, async (req, reply) => {
    const parsed = CatalogInstallBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const entry = SKILL_CATALOG.find((row) => row.id === (req.params as { id: string }).id);
    if (!entry) return reply.code(404).send({ error: 'catalog skill not found' });
    try {
      const result = createSkill(app.sqlite, {
        tenantId: tenantOf(app, req),
        name: entry.name,
        description: entry.description,
        body: entry.body,
        files: entry.files,
        targets: parsed.data.targets,
        createdBy: req.user!.id,
      });
      return reply.code(201).send(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'could not install catalog skill';
      return reply.code(message.includes('UNIQUE') ? 409 : 400).send({
        error: message.includes('UNIQUE') ? 'skill name already exists' : message,
      });
    }
  });

  app.post('/api/v1/skills', { preHandler: requireSkillAdmin(app) }, async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    try {
      const result = createSkill(app.sqlite, {
        tenantId: tenantOf(app, req),
        name: parsed.data.name,
        description: parsed.data.description,
        body: parsed.data.body,
        files: parsed.data.files ?? [],
        targets: parsed.data.targets,
        createdBy: req.user!.id,
      });
      return reply.code(201).send(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'could not create skill';
      return reply.code(message.includes('UNIQUE') ? 409 : 400).send({
        error: message.includes('UNIQUE') ? 'skill name already exists' : message,
      });
    }
  });

  app.patch('/api/v1/skills/:id', { preHandler: requireSkillAdmin(app) }, async (req, reply) => {
    const parsed = EnabledBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    if (
      !setSkillEnabled(
        app.sqlite,
        tenantOf(app, req),
        (req.params as { id: string }).id,
        parsed.data.enabled,
        req.user!.id,
      )
    ) {
      return reply.code(404).send({ error: 'skill not found' });
    }
    return { ok: true };
  });

  app.put('/api/v1/skills/:id/assignments', { preHandler: requireSkillAdmin(app) }, async (req, reply) => {
    const parsed = AssignmentBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    try {
      if (
        !setSkillAssignments(
          app.sqlite,
          tenantOf(app, req),
          (req.params as { id: string }).id,
          parsed.data.targets,
          req.user!.id,
        )
      ) {
        return reply.code(404).send({ error: 'skill not found' });
      }
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not assign skill' });
    }
    return { ok: true };
  });

  app.post('/api/v1/skills/:id/reapply', { preHandler: requireSkillAdmin(app) }, async (req, reply) => {
    if (!reapplySkill(app.sqlite, tenantOf(app, req), (req.params as { id: string }).id)) {
      return reply.code(404).send({ error: 'skill not found' });
    }
    return { ok: true };
  });

  app.delete('/api/v1/skills/:id', { preHandler: requireSkillAdmin(app) }, async (req, reply) => {
    if (
      !deleteSkill(
        app.sqlite,
        tenantOf(app, req),
        (req.params as { id: string }).id,
        req.user!.id,
      )
    ) {
      return reply.code(404).send({ error: 'skill not found' });
    }
    return { ok: true };
  });

  app.post('/api/v1/host/skills/report', { preHandler: authenticateHost(app) }, async (req, reply) => {
    const parsed = ReportBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    reportSkillResults(app.sqlite, req.hostRow!.id, parsed.data.results);
    return { ok: true };
  });
}
