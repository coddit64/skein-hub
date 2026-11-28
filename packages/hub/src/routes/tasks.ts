import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import {
  appendTaskEvent,
  createTask,
  getTask,
  listTasks,
  nextSeq,
  onTaskFinished,
  resolveCwd,
} from '../services/tasks.js';
import {
  answerQuestion,
  listAnsweredQuestions,
  pendingQuestionFor,
} from '../services/questions.js';
import { enqueueOutbox } from '../services/outbox.js';
import { recordAudit } from '../services/audit.js';

const CreateBody = z.object({
  hostId: z.string().min(1),
  agent: z.enum(['claude', 'opencode', 'pi']).default('claude'),
  projectId: z.string().nullable().optional(),
  path: z.string().nullable().optional(),
  prompt: z.string().min(1).max(20000),
  model: z
    .object({ provider: z.enum(['openrouter', 'opencode-go', 'opencode']), modelId: z.string().min(1) })
    .nullable()
    .optional(),
  policy: z.enum(['read_only', 'workspace', 'full']).default('workspace'),
  timeoutS: z.number().int().positive().max(86_400).optional(),
  maxBudgetUsd: z.number().positive().nullable().optional(),
  artifactIds: z.array(z.string().min(1)).max(10).optional(),
});

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

function summary(task: ReturnType<typeof listTasks>[number]) {
  return {
    id: task.id,
    hostId: task.hostId,
    agent: task.agent,
    projectId: task.projectId,
    promptPreview: task.prompt.slice(0, 80),
    state: task.state,
    origin: task.origin,
    parentTaskId: task.parentTaskId,
    depth: task.depth,
    createdAt: task.createdAt,
    finishedAt: task.finishedAt,
  };
}

export async function registerTaskRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/tasks', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const tenantId = tenantOf(app, req);
    const body = parsed.data;
    const host = app.sqlite
      .prepare('SELECT id FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
      .get(body.hostId, tenantId);
    if (!host) return reply.code(400).send({ error: 'unknown host' });
    if (body.projectId) {
      const project = app.sqlite
        .prepare('SELECT id FROM projects WHERE id = ? AND host_id = ?')
        .get(body.projectId, body.hostId);
      if (!project) return reply.code(400).send({ error: 'unknown project' });
    }
    const cwd = resolveCwd(app.sqlite, body.hostId, body.projectId ?? null, body.path ?? null);
    if (cwd.error) return reply.code(400).send({ error: cwd.error });

    let created: { taskId: string; dispatched: boolean };
    try {
      created = createTask(app.sqlite, {
      tenantId,
      hostId: body.hostId,
      agent: body.agent,
      projectId: body.projectId ?? null,
      path: body.path ?? null,
      prompt: body.prompt,
      model: body.model ?? null,
      policy: body.policy,
      timeoutS: body.timeoutS,
      maxBudgetUsd: body.maxBudgetUsd ?? null,
      artifactIds: body.artifactIds,
      origin: 'human',
        createdBy: req.user!.id,
      });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'could not create task' });
    }
    const { taskId, dispatched } = created;
    recordAudit(app.sqlite, {
      tenantId,
      actor: req.user!.id,
      action: 'task.create',
      target: taskId,
      detail: { hostId: body.hostId, agent: body.agent },
    });
    return { taskId, dispatched };
  });

  app.get('/api/v1/tasks', { preHandler: requireUser(app) }, async (req) => {
    const query = req.query as { host?: string; state?: string };
    const tasks = listTasks(app.sqlite, tenantOf(app, req), {
      hostId: query.host,
      state: query.state as never,
    });
    return { tasks: tasks.map(summary) };
  });

  app.get('/api/v1/tasks/:id/stream', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const id = (req.params as { id: string }).id;
    const task = getTask(app.sqlite, tenantId, id);
    if (!task) return reply.code(404).send({ error: 'task not found' });
    const after = Number((req.query as { after?: string }).after ?? 0) || 0;

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    reply.hijack();

    let cursor = after;
    const send = () => {
      const rows = app.sqlite
        .prepare(
          'SELECT seq, type, payload, at FROM task_events WHERE task_id = ? AND seq > ? ORDER BY seq LIMIT 200',
        )
        .all(id, cursor) as { seq: number; type: string; payload: string; at: string }[];
      for (const row of rows) {
        cursor = row.seq;
        reply.raw.write(
          `data: ${JSON.stringify({ seq: row.seq, type: row.type, at: row.at, data: JSON.parse(row.payload) })}\n\n`,
        );
      }
      const row = app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(id) as {
        state: string;
      };
      if (['succeeded', 'failed', 'canceled', 'expired'].includes(row.state)) {
        reply.raw.write(`event: done\ndata: ${JSON.stringify({ state: row.state })}\n\n`);
        reply.raw.end();
        clearInterval(timer);
      }
    };
    const timer = setInterval(send, 500);
    timer.unref();
    req.raw.on('close', () => {
      clearInterval(timer);
      try {
        reply.raw.end();
      } catch {
        // already closed
      }
    });
    send();
  });

  app.post('/api/v1/tasks/:id/retry', { preHandler: requireUser(app) }, async (req, reply) => {
    const tenantId = tenantOf(app, req);
    const id = (req.params as { id: string }).id;
    const row = app.sqlite
      .prepare(
        'SELECT host_id, agent, cwd, prompt, model, policy, timeout_s, max_budget_usd FROM tasks WHERE id = ? AND tenant_id = ?',
      )
      .get(id, tenantId) as
      | {
          host_id: string;
          agent: string;
          cwd: string | null;
          prompt: string;
          model: string | null;
          policy: string;
          timeout_s: number;
          max_budget_usd: number | null;
        }
      | undefined;
    if (!row) return reply.code(404).send({ error: 'task not found' });
    const { taskId } = createTask(app.sqlite, {
      tenantId,
      hostId: row.host_id,
      agent: row.agent as 'claude' | 'opencode' | 'pi',
      projectId: null,
      path: row.cwd,
      prompt: row.prompt,
      model: row.model ? JSON.parse(row.model) : null,
      policy: row.policy as 'read_only' | 'workspace' | 'full',
      origin: 'human',
      createdBy: req.user!.id,
      timeoutS: row.timeout_s,
      maxBudgetUsd: row.max_budget_usd,
    });
    return { taskId };
  });

  app.get('/api/v1/tasks/:id', { preHandler: requireUser(app) }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const task = getTask(app.sqlite, tenantOf(app, req), id);
    if (!task) return reply.code(404).send({ error: 'task not found' });
    const events = app.sqlite
      .prepare('SELECT seq, type, payload, at FROM task_events WHERE task_id = ? ORDER BY seq LIMIT 2000')
      .all(id) as { seq: number; type: string; payload: string; at: string }[];
    return {
      task: { ...summary(task), prompt: task.prompt },
      events: events.map((e) => ({ seq: e.seq, type: e.type, at: e.at, data: JSON.parse(e.payload) })),
      pendingQuestion: pendingQuestionFor(app.sqlite, id),
    };
  });

  app.get('/api/v1/tasks/:id/tree', { preHandler: requireUser(app) }, async (req, reply) => {
    const root = getTask(app.sqlite, tenantOf(app, req), (req.params as { id: string }).id);
    if (!root) return reply.code(404).send({ error: 'task not found' });

    const tasks = [summary(root)];
    const queue = [root.id];
    while (queue.length > 0 && tasks.length < 50) {
      const parentId = queue.shift()!;
      const rows = app.sqlite
        .prepare('SELECT id FROM tasks WHERE parent_task_id = ? ORDER BY created_at')
        .all(parentId) as { id: string }[];
      for (const row of rows) {
        const child = getTask(app.sqlite, root.tenantId, row.id);
        if (!child) continue;
        tasks.push(summary(child));
        queue.push(child.id);
      }
    }
    return { tasks };
  });

  app.get('/api/v1/tasks/:id/events', { preHandler: requireUser(app) }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const task = getTask(app.sqlite, tenantOf(app, req), id);
    if (!task) return reply.code(404).send({ error: 'task not found' });
    const after = Number((req.query as { after?: string }).after ?? 0) || 0;
    const events = app.sqlite
      .prepare(
        'SELECT seq, type, payload, at FROM task_events WHERE task_id = ? AND seq > ? ORDER BY seq LIMIT 500',
      )
      .all(id, after) as { seq: number; type: string; payload: string; at: string }[];
    return {
      events: events.map((e) => ({ seq: e.seq, type: e.type, at: e.at, data: JSON.parse(e.payload) })),
      state: task.state,
    };
  });

  app.post('/api/v1/tasks/:id/cancel', { preHandler: requireUser(app) }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const task = getTask(app.sqlite, tenantOf(app, req), id);
    if (!task) return reply.code(404).send({ error: 'task not found' });

    if (task.state === 'queued') {
      onTaskFinished(app.sqlite, id, 'canceled');
    } else if (task.state === 'dispatched' || task.state === 'running' || task.state === 'question_pending') {
      enqueueOutbox(app.sqlite, task.hostId, 'task.cancel', { taskId: id });
    }

    const children = app.sqlite
      .prepare(
        `SELECT id, host_id FROM tasks WHERE parent_task_id = ?
         AND state IN ('dispatched', 'running', 'question_pending')`,
      )
      .all(id) as { id: string; host_id: string }[];
    for (const child of children) {
      enqueueOutbox(app.sqlite, child.host_id, 'task.cancel', { taskId: child.id });
    }
    recordAudit(app.sqlite, {
      tenantId: tenantOf(app, req),
      actor: req.user!.id,
      action: 'task.cancel',
      target: id,
    });
    return { ok: true };
  });

  app.get('/api/v1/questions', { preHandler: requireUser(app) }, async (req) => {
    const tenantId = tenantOf(app, req);
    const rows = app.sqlite
      .prepare(
        `SELECT q.id, q.task_id, q.prompt, q.asked_at, t.host_id, t.agent
         FROM questions q JOIN tasks t ON t.id = q.task_id
         WHERE t.tenant_id = ? AND q.status = 'pending' AND q.expires_at > ?
         ORDER BY q.asked_at`,
      )
      .all(tenantId, new Date().toISOString());
    return {
      questions: rows,
      history: listAnsweredQuestions(app.sqlite, tenantId),
    };
  });

  app.post('/api/v1/questions/:id/answer', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = z.object({ answer: z.string().min(1).max(10000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const id = (req.params as { id: string }).id;
    const tenantId = tenantOf(app, req);
    const row = app.sqlite
      .prepare(
        `SELECT q.id, q.task_id, t.host_id FROM questions q JOIN tasks t ON t.id = q.task_id
         WHERE q.id = ? AND t.tenant_id = ?`,
      )
      .get(id, tenantId) as { id: string; task_id: string; host_id: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'question not found' });

    const answered = answerQuestion(app.sqlite, id, parsed.data.answer, req.user!.id);
    if (!answered) return reply.code(409).send({ error: 'question is not pending' });

    enqueueOutbox(app.sqlite, answered.hostId, 'question.answer', {
      taskId: answered.taskId,
      questionId: id,
      answer: parsed.data.answer,
      answeredBy: req.user!.id,
    });
    appendTaskEvent(app.sqlite, answered.taskId, {
      seq: nextSeq(app.sqlite, answered.taskId),
      type: 'question.answered',
      at: new Date().toISOString(),
      data: { questionId: id, answer: parsed.data.answer },
    });
    return { ok: true };
  });
}
