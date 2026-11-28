import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import {
  DelegatePayload,
  TaskEventPayload,
  TaskResultPayload,
  makeEnvelope,
  parseEnvelope,
  type Envelope,
} from '@skein/shared';
import { hashToken } from '../services/tokens.js';
import { ackOutbox, enqueueOutbox, pendingAfter } from '../services/outbox.js';
import { applyKeyReport } from '../services/keys.js';
import { appendTaskEvent, applyTaskResult, nextSeq, setTaskState } from '../services/tasks.js';
import { createQuestion } from '../services/questions.js';
import { delegateInfo, handleDelegate } from '../services/delegation.js';
import { recordAudit } from '../services/audit.js';
import { notifyTenant } from '../services/notifications.js';
import { reportMcpHealth, reportMcpResults } from '../services/mcp.js';
import { reportSkillResults } from '../services/skills.js';
import { registerHost, unregisterHost } from './registry.js';

export type HostRow = {
  id: string;
  tenant_id: string;
  name: string;
  status: string;
  last_seen: string | null;
  pubkey: string;
  pubkey_verified_at: string | null;
  labels: string;
  max_policy: string;
  delegation_policy: string;
  default_agent: string | null;
  default_project: string | null;
  active_key_ids: string;
  setup_completed_at: string | null;
  revoked_at: string | null;
  friendly_name: string | null;
  skein_version: string | null;
  token_hash: string;
};

export function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}

export function hostFromToken(app: FastifyInstance, token: string | null): HostRow | null {
  if (!token) return null;
  const row = app.sqlite
    .prepare(
      `SELECT h.* FROM hosts h JOIN tenants t ON t.id = h.tenant_id
       WHERE h.token_hash = ? AND h.revoked_at IS NULL AND t.status = 'active'`,
    )
    .get(hashToken(token)) as HostRow | undefined;
  return row ?? null;
}

export function authenticateHost(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const host = hostFromToken(app, bearerToken(req));
    if (!host) return reply.code(401).send({ error: 'unauthorized' });
    req.hostRow = host;
  };
}

export function serializeHost(host: HostRow) {
  return {
    id: host.id,
    name: host.name,
    status: host.status,
    lastSeen: host.last_seen,
    pubkey: host.pubkey,
    pubkeyVerifiedAt: host.pubkey_verified_at,
    labels: JSON.parse(host.labels) as Record<string, string>,
    maxPolicy: host.max_policy,
    delegationPolicy: host.delegation_policy,
    defaultAgent: host.default_agent,
    defaultProject: host.default_project,
    skeinVersion: host.skein_version ?? null,
  };
}

export function buildHostsList(sqlite: Database.Database, tenantId: string) {
  const hosts = sqlite
    .prepare('SELECT id, name, status, labels FROM hosts WHERE tenant_id = ? ORDER BY name')
    .all(tenantId) as { id: string; name: string; status: string; labels: string }[];
  return {
    hosts: hosts.map((host) => ({
      id: host.id,
      name: host.name,
      status: host.status === 'online' ? ('online' as const) : ('offline' as const),
      agents: (
        sqlite
          .prepare('SELECT agent FROM host_agents WHERE host_id = ? AND enabled = 1 ORDER BY agent')
          .all(host.id) as { agent: string }[]
      ).map((row) => row.agent),
      labels: JSON.parse(host.labels) as Record<string, string>,
    })),
  };
}

export function sendHostsList(sqlite: Database.Database, tenantId: string): void {
  const payload = buildHostsList(sqlite, tenantId);
  const hosts = sqlite
    .prepare('SELECT id FROM hosts WHERE tenant_id = ?')
    .all(tenantId) as { id: string }[];
  for (const host of hosts) {
    enqueueOutbox(sqlite, host.id, 'hosts.list', payload);
  }
}

export function attachHostSocket(app: FastifyInstance, host: HostRow, socket: WebSocket): void {
  const fresh = app.sqlite
    .prepare(
      `SELECT h.revoked_at, h.token_hash, t.status AS tenant_status
       FROM hosts h JOIN tenants t ON t.id = h.tenant_id WHERE h.id = ?`,
    )
    .get(host.id) as
    | { revoked_at: string | null; token_hash: string; tenant_status: string }
    | undefined;
  if (
    !fresh ||
    fresh.revoked_at ||
    fresh.tenant_status !== 'active' ||
    fresh.token_hash !== host.token_hash
  ) {
    socket.close(1008, 'revoked');
    return;
  }
  registerHost(host.id, socket);
  app.sqlite
    .prepare("UPDATE hosts SET status = 'online', last_seen = ? WHERE id = ?")
    .run(new Date().toISOString(), host.id);

  socket.on('message', (data) => {
    void handleFrame(app, host, socket, String(data));
  });
  socket.on('close', () => {
    unregisterHost(host.id, socket);
  });
}

async function handleFrame(
  app: FastifyInstance,
  host: HostRow,
  socket: WebSocket,
  raw: string,
): Promise<void> {
  let env: Envelope;
  try {
    env = parseEnvelope(raw);
  } catch {
    return;
  }

  if (env.type === 'hello') {
    const payload = env.payload as { cursor?: string | null; version?: unknown } | null;
    const cursor = payload?.cursor ?? null;
    if (typeof payload?.version === 'string') {
      const version = payload.version.trim().slice(0, 32);
      if (version) {
        app.sqlite
          .prepare('UPDATE hosts SET skein_version = ? WHERE id = ?')
          .run(version, host.id);
      }
    }
    socket.send(JSON.stringify(makeEnvelope('hello.ok', {}, { hostId: host.id })));
    socket.send(
      JSON.stringify(
        makeEnvelope('hosts.list', buildHostsList(app.sqlite, host.tenant_id), {
          hostId: host.id,
        }),
      ),
    );
    for (const message of pendingAfter(app.sqlite, host.id, cursor)) {
      socket.send(JSON.stringify(message));
    }
    return;
  }

  await applyInbound(app, host.id, env);
}

function taskOwnedBy(sqlite: Database.Database, taskId: string, hostId: string): boolean {
  return !!sqlite
    .prepare('SELECT 1 FROM tasks WHERE id = ? AND host_id = ?')
    .get(taskId, hostId);
}

export async function applyInbound(
  app: FastifyInstance,
  hostId: string,
  env: Envelope,
): Promise<void> {
  const now = new Date().toISOString();
  switch (env.type) {
    case 'heartbeat': {
      const before = app.sqlite
        .prepare('SELECT status, tenant_id FROM hosts WHERE id = ?')
        .get(hostId) as { status: string; tenant_id: string } | undefined;
      app.sqlite
        .prepare("UPDATE hosts SET status = 'online', last_seen = ? WHERE id = ?")
        .run(now, hostId);
      if (before && before.status !== 'online') sendHostsList(app.sqlite, before.tenant_id);
      return;
    }
    case 'ack': {
      const upTo = (env.payload as { upTo?: string } | null)?.upTo;
      if (typeof upTo === 'string') ackOutbox(app.sqlite, hostId, upTo);
      return;
    }
    case 'key.apply':
      applyKeyReport(app.sqlite, hostId, env.payload as { keyId?: string; results?: { status: string; error?: string }[] });
      return;
    case 'tool.install.result': {
      const payload = env.payload as { agent?: string; ok?: boolean } | null;
      const host = app.sqlite
        .prepare('SELECT tenant_id FROM hosts WHERE id = ?')
        .get(hostId) as { tenant_id: string } | undefined;
      if (host && payload?.agent) {
        recordAudit(app.sqlite, {
          tenantId: host.tenant_id,
          actor: 'host',
          action: 'host.agent.install.result',
          target: hostId,
          detail: { agent: payload.agent, ok: !!payload.ok },
        });
        sendHostsList(app.sqlite, host.tenant_id);
      }
      return;
    }
    case 'host.update.result': {
      const payload = env.payload as {
        ok?: boolean;
        from?: string;
        to?: string;
        error?: string;
      } | null;
      const host = app.sqlite
        .prepare('SELECT tenant_id FROM hosts WHERE id = ?')
        .get(hostId) as { tenant_id: string } | undefined;
      if (host) {
        recordAudit(app.sqlite, {
          tenantId: host.tenant_id,
          actor: 'host',
          action: 'host.update.result',
          target: hostId,
          detail: {
            ok: !!payload?.ok,
            from: payload?.from,
            to: payload?.to,
            error: payload?.error,
          },
        });
        sendHostsList(app.sqlite, host.tenant_id);
      }
      return;
    }
    case 'task.event': {
      const parsed = TaskEventPayload.safeParse(env.payload);
      if (!parsed.success) return;
      const { taskId, event } = parsed.data;
      if (!taskOwnedBy(app.sqlite, taskId, hostId)) return;
      // The hub is the single seq allocator: hub-generated events (questions)
      // and daemon events must not collide on (task_id, seq).
      const stored = { ...event, seq: nextSeq(app.sqlite, taskId) };
      appendTaskEvent(app.sqlite, taskId, stored);
      if (event.type === 'run.started') setTaskState(app.sqlite, taskId, 'running');
      const info = delegateInfo(app.sqlite, taskId);
      if (info) {
        enqueueOutbox(app.sqlite, info.requestedByHost, 'delegate.event', {
          delegateId: info.delegateId,
          taskId,
          event: stored,
        });
        appendTaskEvent(app.sqlite, info.parentTaskId, {
          seq: nextSeq(app.sqlite, info.parentTaskId),
          type: 'tool.result',
          at: now,
          data: { delegateId: info.delegateId, childTaskId: taskId, event: stored },
        });
      }
      return;
    }
    case 'task.result': {
      const parsed = TaskResultPayload.safeParse(env.payload);
      if (!parsed.success) return;
      const { taskId } = parsed.data;
      if (!taskOwnedBy(app.sqlite, taskId, hostId)) return;
      applyTaskResult(app.sqlite, hostId, parsed.data);
      if (parsed.data.state === 'failed') {
        const task = app.sqlite.prepare('SELECT tenant_id FROM tasks WHERE id = ?').get(taskId) as {
          tenant_id: string;
        } | undefined;
        if (task) {
          void notifyTenant(app.sqlite, task.tenant_id, {
            type: 'task.failed',
            title: 'Task failed',
            text: `Task ${taskId} failed on host ${hostId}`,
            link: `/tasks/${taskId}`,
          });
        }
      }
      const info = delegateInfo(app.sqlite, taskId);
      if (info) {
        enqueueOutbox(app.sqlite, info.requestedByHost, 'delegate.result', {
          delegateId: info.delegateId,
          taskId,
          state: parsed.data.state,
          text: parsed.data.finalText,
        });
        appendTaskEvent(app.sqlite, info.parentTaskId, {
          seq: nextSeq(app.sqlite, info.parentTaskId),
          type: 'tool.result',
          at: now,
          data: {
            delegateId: info.delegateId,
            childTaskId: taskId,
            state: parsed.data.state,
            text: parsed.data.finalText,
          },
        });
      }
      return;
    }
    case 'task.delegate': {
      const parsed = DelegatePayload.safeParse(env.payload);
      if (parsed.success) handleDelegate(app.sqlite, hostId, parsed.data);
      return;
    }
    case 'task.question': {
      const payload = env.payload as {
        taskId?: string;
        prompt?: string;
        questionId?: string;
      } | null;
      if (!payload?.taskId || !payload.prompt) return;
      if (!taskOwnedBy(app.sqlite, payload.taskId, hostId)) return;
      let questionId: string;
      try {
        ({ questionId } = createQuestion(app.sqlite, {
          taskId: payload.taskId,
          prompt: payload.prompt,
          ...(payload.questionId ? { id: payload.questionId } : {}),
        }));
      } catch {
        return; // duplicate question id
      }
      setTaskState(app.sqlite, payload.taskId, 'question_pending');
      const host = app.sqlite.prepare('SELECT tenant_id FROM hosts WHERE id = ?').get(hostId) as {
        tenant_id: string;
      } | undefined;
      if (host) {
        void notifyTenant(app.sqlite, host.tenant_id, {
          type: 'question',
          title: 'Agent question waiting',
          text: payload.prompt,
          link: `/tasks/${payload.taskId}`,
        });
      }
      appendTaskEvent(app.sqlite, payload.taskId, {
        seq: nextSeq(app.sqlite, payload.taskId),
        type: 'question.created',
        at: now,
        data: { questionId, prompt: payload.prompt },
      });
      return;
    }
    case 'config.report': {
      const payload = env.payload as {
        observed?: {
          agents?: { id: string; version?: string; path?: string }[];
        };
      };
      for (const agent of payload?.observed?.agents ?? []) {
        if (!agent?.id) continue;
        app.sqlite
          .prepare(
            `INSERT INTO host_agents (host_id, agent, version, path, enabled, default_model)
             VALUES (?, ?, ?, ?, 0, NULL)
             ON CONFLICT (host_id, agent) DO UPDATE SET
               version = excluded.version, path = excluded.path`,
          )
          .run(hostId, agent.id, agent.version ?? null, agent.path ?? null);
      }
      app.sqlite
        .prepare("UPDATE hosts SET last_seen = ?, status = 'online' WHERE id = ?")
        .run(now, hostId);
      const host = app.sqlite
        .prepare('SELECT tenant_id FROM hosts WHERE id = ?')
        .get(hostId) as { tenant_id: string } | undefined;
      if (host) sendHostsList(app.sqlite, host.tenant_id);
      return;
    }
    case 'mcp.report': {
      const payload = env.payload as {
        results?: {
          serverId?: string;
          agent?: 'claude' | 'opencode' | 'pi';
          status?: 'applied' | 'failed';
          error?: string;
        }[];
      };
      if (!Array.isArray(payload?.results)) return;
      reportMcpResults(
        app.sqlite,
        hostId,
        payload.results
          .filter(
            (result) =>
              result?.serverId &&
              result.agent &&
              (result.status === 'applied' || result.status === 'failed'),
          )
          .map((result) => ({
            serverId: result.serverId!,
            agent: result.agent!,
            status: result.status!,
            error: result.error,
          })),
      );
      return;
    }
    case 'mcp.status': {
      const payload = env.payload as {
        results?: {
          serverId?: string;
          agent?: 'claude' | 'opencode' | 'pi';
          health?: 'connected' | 'failed' | 'unknown';
          error?: string;
        }[];
      };
      if (!Array.isArray(payload?.results)) return;
      reportMcpHealth(
        app.sqlite,
        hostId,
        payload.results
          .filter(
            (result) =>
              result?.serverId &&
              result.agent &&
              (result.health === 'connected' ||
                result.health === 'failed' ||
                result.health === 'unknown'),
          )
          .map((result) => ({
            serverId: result.serverId!,
            agent: result.agent!,
            health: result.health!,
            error: result.error,
          })),
      );
      return;
    }
    case 'skill.report': {
      const payload = env.payload as {
        results?: {
          skillId?: string;
          agent?: 'claude' | 'opencode' | 'pi';
          status?: 'applied' | 'failed';
          error?: string;
        }[];
      };
      if (!Array.isArray(payload?.results)) return;
      reportSkillResults(
        app.sqlite,
        hostId,
        payload.results
          .filter(
            (result) =>
              result?.skillId &&
              result.agent &&
              (result.status === 'applied' || result.status === 'failed'),
          )
          .map((result) => ({
            skillId: result.skillId!,
            agent: result.agent!,
            status: result.status!,
            error: result.error,
          })),
      );
      return;
    }
    default:
      return;
  }
}
