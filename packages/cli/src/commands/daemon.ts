import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DelegateAcceptedPayload,
  DelegateDeniedPayload,
  DelegateEventPayload,
  DelegateResultPayload,
  HostsListPayload,
  QuestionAnswerPayload,
  TaskRunPayload,
  makeEnvelope,
  newId,
  type DesiredState,
} from '@skein/shared';
import { createDelegateManager } from '../delegates.js';
import { createExecutor } from '../executor.js';
import { createIpcServer } from '../ipc.js';
import { createApplyHandler } from '../apply.js';
import { createClaudeAdapter } from '../adapters/claude.js';
import { createOpenCodeAdapter } from '../adapters/opencode.js';
import { createPiAdapter } from '../adapters/pi.js';
import { readConfig, resolveConfigPath } from '../config.js';
import { renderContextBlock } from '../context.js';
import { createTransport } from '../transport/index.js';

function readDesired(path: string): DesiredState | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as DesiredState;
  } catch {
    return null;
  }
}

function writeDesired(path: string, desired: DesiredState): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(desired, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600);
}

export async function runDaemon(opts: { configPath?: string } = {}): Promise<void> {
  const configPath = opts.configPath ?? resolveConfigPath();
  const cfg = readConfig(configPath);
  const configDir = dirname(configPath);
  const desiredPath = join(configDir, 'desired.json');

  let desired = readDesired(desiredPath);
  let handler: ((env: Parameters<ReturnType<typeof createApplyHandler>>[0]) => Promise<void>) | null =
    null;
  let ipc: ReturnType<typeof createIpcServer>;
  let executor: ReturnType<typeof createExecutor>;
  let hostsCache: { id: string; name: string; status: 'online' | 'offline'; agents: string[]; labels: Record<string, string> }[] = [];
  const delegates = createDelegateManager({
    send: (env) => transport.send(env),
    onEvent: () => {},
    hostId: cfg.hostId,
  });

  const transport = createTransport(cfg, {
    configDir,
    onMessage: async (env) => {
      if (env.type === 'hosts.list') {
        const parsed = HostsListPayload.safeParse(env.payload);
        if (parsed.success) hostsCache = parsed.data.hosts;
        return;
      }
      if (env.type === 'delegate.accepted') {
        delegates.accepted(env.payload as DelegateAcceptedPayload);
        return;
      }
      if (env.type === 'delegate.event') {
        delegates.event(env.payload as DelegateEventPayload);
        return;
      }
      if (env.type === 'delegate.result') {
        delegates.result(env.payload as DelegateResultPayload);
        return;
      }
      if (env.type === 'delegate.denied') {
        delegates.denied(env.payload as DelegateDeniedPayload);
        return;
      }
      if (env.type === 'task.cancel') {
        const taskId = (env.payload as { taskId?: string } | null)?.taskId;
        if (taskId) executor.cancel(taskId);
        return;
      }
      if (env.type === 'question.answer') {
        const parsed = QuestionAnswerPayload.safeParse(env.payload);
        if (parsed.success) ipc.deliverAnswer(parsed.data.questionId, parsed.data.answer);
        return;
      }
      if (handler) await handler(env);
    },
  });

  ipc = createIpcServer(join(configDir, 'skein.sock'), {
    sendQuestion: async ({ taskId, questionId, prompt }) => {
      await transport.send(
        makeEnvelope('task.question', { taskId, questionId, prompt }, { hostId: cfg.hostId }),
      );
    },
    getHosts: () => hostsCache,
    delegate: ({ parentTaskId, targetHost, agent, project, prompt }) =>
      delegates.start({
        delegateId: newId(),
        parentTaskId,
        targetHost,
        agent,
        project,
        prompt,
      }),
  });

  executor = createExecutor({
    cfg,
    adapters: [createClaudeAdapter(), createOpenCodeAdapter(), createPiAdapter()],
    send: (env) => transport.send(env),
    ipc,
    configDir,
    desired: () => desired,
  });

  handler = createApplyHandler({
    cfg,
    adapters: [createClaudeAdapter(), createOpenCodeAdapter(), createPiAdapter()],
    desired: () => desired,
    saveDesired: (state) => {
      desired = state;
      writeDesired(desiredPath, state);
    },
    buildContext: (state) =>
      renderContextBlock({
        hostName: cfg.hostName ?? cfg.hostId,
        os: process.platform,
        arch: process.arch,
        agents: state.agents
          .filter((agent) => agent.enabled)
          .map((agent) => ({ id: agent.id, defaultModel: agent.defaultModel })),
        labels: state.labels,
        playbook: state.playbook,
        features: { delegation: true },
      }),
    send: (env) => transport.send(env),
    stateDir: configDir,
    onTaskRun: (payload) => {
      // Do not await: a task can block on a question, and the channel must
      // stay free to deliver question.answer. Errors are reported via task.result.
      void executor.runTask(payload).catch(() => {});
    },
  });

  await ipc.start();
  await transport.start();
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    process.once('SIGINT', done);
    process.once('SIGTERM', done);
  });
  for (const taskId of executor.running()) executor.cancel(taskId);
  await executor.drain();
  await transport.stop();
  await ipc.stop();
}
