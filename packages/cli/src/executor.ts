import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import {
  makeEnvelope,
  type DesiredState,
  type Envelope,
  type TaskRunPayload,
} from '@skein/shared';
import { isInside } from './adapters/fs-safe.js';
import { runProcess } from './adapters/process.js';
import type { AdapterContext, AgentAdapter, RunEvent } from './adapters/types.js';
import type { DaemonConfig } from './config.js';
import { downloadArtifact } from './artifacts.js';

export interface ExecutorIpc {
  path: string;
  registerTaskToken(token: string, taskId: string): void;
  unregisterTaskToken(token: string): void;
  ask?: (q: {
    token: string;
    prompt: string;
    timeoutMs: number;
    questionId?: string;
  }) => Promise<string>;
}

export type ExecutorDeps = {
  cfg: DaemonConfig;
  adapters: AgentAdapter[];
  send(env: Envelope): Promise<void>;
  ipc: ExecutorIpc;
  configDir: string;
  maxConcurrent?: number;
  desired?: () => DesiredState | null;
};

export type Executor = {
  runTask(payload: TaskRunPayload): Promise<void>;
  cancel(taskId: string): void;
  running(): string[];
  drain(): Promise<void>;
};

type Waiter = { payload: TaskRunPayload; resolve: () => void; cancelled: boolean };

function eventType(event: RunEvent): string {
  if (event.type === 'text') return event.final ? 'text.final' : 'text.delta';
  if (event.type === 'thinking') return 'thinking';
  if (event.type === 'tool_call') return 'tool.call';
  if (event.type === 'tool_result') return 'tool.result';
  if (event.type === 'usage') return 'usage';
  return 'run.error';
}

export function createExecutor(deps: ExecutorDeps): Executor {
  const maxConcurrent = deps.maxConcurrent ?? 2;
  const ctx: AdapterContext = {
    homeDir: process.env.HOME ?? homedir(),
    hostName: deps.cfg.hostName ?? deps.cfg.hostId,
    configHome: process.env.XDG_CONFIG_HOME,
  };

  const active = new Map<string, { controller: AbortController; lockKey: string | null }>();
  const locks = new Map<string, string>();
  const waiters: Waiter[] = [];

  const roots = (): string[] => deps.desired?.()?.projects.map((p) => p.path) ?? [];

  function lockKeyFor(cwd: string): string {
    let best: string | null = null;
    for (const root of roots()) {
      if (!isInside(root, cwd)) continue;
      if (!best || root.length > best.length) best = root;
    }
    return best ?? cwd;
  }

  const canStart = (payload: TaskRunPayload): boolean => {
    if (active.size >= maxConcurrent) return false;
    if (!payload.cwd) return true;
    return !locks.has(lockKeyFor(payload.cwd));
  };

  function pump(): void {
    for (;;) {
      const index = waiters.findIndex((w) => !w.cancelled && canStart(w.payload));
      if (index === -1) return;
      const [waiter] = waiters.splice(index, 1);
      waiter.resolve();
    }
  }

  async function sendResult(
    payload: TaskRunPayload,
    state: 'succeeded' | 'failed' | 'canceled',
    opts: { exitCode?: number | null; finalText?: string; error?: string } = {},
  ): Promise<void> {
    try {
      await deps.send(
        makeEnvelope(
          'task.result',
          {
            taskId: payload.taskId,
            state,
            exitCode: opts.exitCode ?? null,
            finalText: opts.finalText ?? '',
            ...(opts.error ? { error: opts.error } : {}),
          },
          { hostId: deps.cfg.hostId },
        ),
      );
    } catch {
      // Transport is down; the hub's unacked task.run will be replayed.
    }
  }

  async function execute(payload: TaskRunPayload): Promise<void> {
    const desired = deps.desired?.() ?? null;
    if (desired && !desired.agents.some((a) => a.id === payload.agent && a.enabled)) {
      await sendResult(payload, 'failed', { error: 'agent is not enabled on this host' });
      return;
    }

    if (payload.cwd) {
      const projectRoots = roots();
      if (
        !existsSync(payload.cwd) ||
        (projectRoots.length > 0 &&
          !projectRoots.some((root) => isInside(root, payload.cwd!)))
      ) {
        await sendResult(payload, 'failed', { error: 'cwd outside project roots' });
        return;
      }
    }

    const adapter = deps.adapters.find((a) => a.id === payload.agent);
    if (!adapter?.buildRunCommand || !adapter.parseRunLine) {
      await sendResult(payload, 'failed', {
        error: `adapter ${payload.agent} cannot run tasks`,
      });
      return;
    }

    const cwd = payload.cwd ?? join(deps.configDir, 'workspaces', payload.taskId);
    mkdirSync(cwd, { recursive: true, mode: 0o700 });

    const lockKey = payload.cwd ? lockKeyFor(payload.cwd) : null;
    const controller = new AbortController();
    active.set(payload.taskId, { controller, lockKey });
    if (lockKey) locks.set(lockKey, payload.taskId);

    let seq = 0;
    let chain: Promise<void> = Promise.resolve();
    const emit = (type: string, data: Record<string, unknown>): Promise<void> => {
      const next = ++seq;
      chain = chain
        .then(() =>
          deps.send(
            makeEnvelope(
              'task.event',
              {
                taskId: payload.taskId,
                seq: next,
                event: { seq: next, type, at: new Date().toISOString(), data },
              },
              { hostId: deps.cfg.hostId },
            ),
          ),
        )
        .catch(() => {});
      return chain;
    };

    const token = randomBytes(24).toString('base64url');
    deps.ipc.registerTaskToken(token, payload.taskId);
    let timedOut = false;

    try {
      await emit('run.started', { agent: payload.agent });
      let prompt = payload.prompt;
      const env: Record<string, string> = {
        SKEIN_TASK_ID: payload.taskId,
        SKEIN_TASK_TOKEN: token,
        SKEIN_SOCKET: deps.ipc.path,
      };
      if (payload.attachments?.length) {
        const root = join(cwd, 'skein-attachments');
        mkdirSync(root, { recursive: true, mode: 0o700 });
        const lines: string[] = [];
        for (const attachment of payload.attachments) {
          const path = await downloadArtifact(
            deps.cfg,
            attachment.artifactId,
            join(root, attachment.artifactId),
          );
          lines.push(`- ${attachment.name}: ${relative(cwd, path)}`);
        }
        env.SKEIN_ARTIFACTS = root;
        prompt = `${prompt}\n\nSkein downloaded these attached files into the task workspace:\n${lines.join('\n')}\nUse the files at those paths.`;
      }
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, payload.timeoutS * 1000);
      timer.unref();

      const result = await runProcess(
        adapter.buildRunCommand(ctx, {
          taskId: payload.taskId,
          prompt,
          cwd,
          model: payload.model,
          policy: payload.policy,
          maxBudgetUsd: payload.maxBudgetUsd,
          env,
        }),
        {
          cwd,
          signal: controller.signal,
          timeoutMs: payload.timeoutS * 1000,
          parseLine: adapter.parseRunLine,
          onEvent: (event) => {
            void emit(eventType(event), event.data);
          },
        },
      );
      clearTimeout(timer);

      const state = timedOut
        ? 'failed'
        : controller.signal.aborted
          ? 'canceled'
          : result.exitCode === 0
            ? 'succeeded'
            : 'failed';
      const error = timedOut ? 'timed out' : result.error;
      await emit('run.finished', { exitCode: result.exitCode });
      await chain;
      await sendResult(payload, state, {
        exitCode: result.exitCode,
        finalText: result.finalText,
        ...(error ? { error } : {}),
      });
    } catch (err) {
      await emit('run.error', { error: err instanceof Error ? err.message : String(err) });
      await chain;
      await sendResult(payload, 'failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      deps.ipc.unregisterTaskToken(token);
      active.delete(payload.taskId);
      if (lockKey) locks.delete(lockKey);
      if (!payload.cwd) {
        rmSync(join(deps.configDir, 'workspaces', payload.taskId), {
          recursive: true,
          force: true,
        });
      }
      pump();
    }
  }

  return {
    async runTask(payload: TaskRunPayload) {
      while (!canStart(payload)) {
        const waiter: Waiter = { payload, resolve: () => {}, cancelled: false };
        await new Promise<void>((resolve) => {
          waiter.resolve = resolve;
          waiters.push(waiter);
        });
        if (waiter.cancelled) {
          await sendResult(payload, 'canceled');
          return;
        }
      }
      await execute(payload);
    },
    cancel(taskId: string) {
      const running = active.get(taskId);
      if (running) {
        running.controller.abort();
        return;
      }
      const index = waiters.findIndex((w) => w.payload.taskId === taskId);
      if (index !== -1) {
        const [waiter] = waiters.splice(index, 1);
        waiter.cancelled = true;
        waiter.resolve();
      }
    },
    running(): string[] {
      return [...active.keys()];
    },
    async drain() {
      while (active.size > 0 || waiters.length > 0) {
        await new Promise((r) => setTimeout(r, 20));
      }
    },
  };
}
