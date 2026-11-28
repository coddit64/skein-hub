import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEnvelope, type Envelope, type TaskRunPayload } from '@skein/shared';
import { createExecutor, type ExecutorIpc } from '../src/executor.js';
import type { AdapterContext, AgentAdapter, RunRequest } from '../src/adapters/types.js';

const ipc: ExecutorIpc = {
  path: '/tmp/skein-test.sock',
  registerTaskToken: () => {},
  unregisterTaskToken: () => {},
  ask: async () => 'yes',
};

function deps(sent: Envelope[]) {
  return {
    cfg: {
      hubUrl: 'http://x',
      hostId: 'h1',
      hostToken: 't',
      publicKey: 'p',
      privateKey: 's',
    },
    adapters: [] as AgentAdapter[],
    send: async (env: Envelope) => {
      sent.push(env);
    },
    ipc,
    configDir: mkdtempSync(join(tmpdir(), 'cfg-')),
    desired: () => null,
  };
}

function task(id: string): TaskRunPayload {
  return {
    taskId: id,
    hostId: 'h1',
    agent: 'claude',
    projectId: null,
    cwd: process.cwd(),
    prompt: 'go',
    model: null,
    policy: 'workspace',
    timeoutS: 10,
    maxBudgetUsd: null,
    parentTaskId: null,
    depth: 0,
  };
}

function fakeAgent(script: string): AgentAdapter {
  return {
    id: 'claude',
    buildRunCommand: () => ({ cmd: process.execPath, args: ['-e', script], env: process.env }),
    parseRunLine: (line: string) => {
      const parsed = JSON.parse(line) as { text?: string; final?: boolean };
      return parsed.text
        ? [{ type: 'text' as const, data: { text: parsed.text }, final: parsed.final }]
        : [];
    },
  } as unknown as AgentAdapter;
}

describe('executor', () => {
  it('runs a task, streams events, and reports the result', async () => {
    const sent: Envelope[] = [];
    const executor = createExecutor({
      ...deps(sent),
      adapters: [
        fakeAgent(
          `console.log(JSON.stringify({text:'one'})); console.log(JSON.stringify({text:'two',final:true}))`,
        ),
      ],
    });
    await executor.runTask(task('t1'));

    const eventTypes = sent
      .filter((e) => e.type === 'task.event')
      .map((e) => (e.payload as { event: { type: string } }).event.type);
    expect(eventTypes[0]).toBe('run.started');
    expect(eventTypes).toEqual(expect.arrayContaining(['text.delta', 'text.final', 'run.finished']));
    const result = sent.find((e) => e.type === 'task.result')!;
    expect(result.payload).toMatchObject({ state: 'succeeded', finalText: 'two' });
  });

  it('serializes tasks in the same cwd', async () => {
    const sent: Envelope[] = [];
    const executor = createExecutor({
      ...deps(sent),
      adapters: [fakeAgent('setTimeout(()=>{},200)')],
    });
    const first = executor.runTask(task('t1'));
    const second = executor.runTask(task('t2'));
    await new Promise((r) => setTimeout(r, 50));
    expect(executor.running()).toEqual(['t1']);
    await first;
    await second;
    expect(sent.filter((e) => e.type === 'task.result')).toHaveLength(2);
  });

  it('cancels a queued task before it starts', async () => {
    const sent: Envelope[] = [];
    const executor = createExecutor({
      ...deps(sent),
      adapters: [fakeAgent('setTimeout(()=>{},200)')],
      maxConcurrent: 1,
    });
    const first = executor.runTask(task('t1'));
    const second = executor.runTask(task('t2'));
    await new Promise((r) => setTimeout(r, 50));
    executor.cancel('t2');
    await first;
    await second;
    const results = sent
      .filter((e) => e.type === 'task.result')
      .map((e) => e.payload as { taskId: string; state: string });
    expect(results.find((r) => r.taskId === 't2')).toMatchObject({ state: 'canceled' });
  });

  it('removes a scratch workspace after the task', async () => {
    const sent: Envelope[] = [];
    const base = deps(sent);
    const executor = createExecutor({ ...base, adapters: [fakeAgent('console.log("x")')] });
    const payload = { ...task('t1'), cwd: null };
    await executor.runTask(payload);
    expect(
      (await import('node:fs')).existsSync(join(base.configDir, 'workspaces', payload.taskId)),
    ).toBe(false);
  });

  it('refuses agents that are disabled on the host', async () => {
    const sent: Envelope[] = [];
    const executor = createExecutor({
      ...deps(sent),
      adapters: [fakeAgent('console.log("x")')],
      desired: () => ({
        agents: [{ id: 'claude', enabled: false, defaultModel: null }],
        defaultAgent: null,
        defaultProject: null,
        projects: [],
        labels: {},
        maxPolicy: 'workspace',
        delegationPolicy: 'auto',
      }),
    });
    await executor.runTask(task('t1'));
    expect(sent.find((e) => e.type === 'task.result')!.payload).toMatchObject({
      state: 'failed',
      error: 'agent is not enabled on this host',
    });
    expect(sent.some((e) => e.type === 'task.event')).toBe(false);
  });

  it('cancels a running task and reports canceled', async () => {
    const sent: Envelope[] = [];
    const executor = createExecutor({
      ...deps(sent),
      adapters: [fakeAgent('setInterval(()=>{},1000)')],
    });
    const running = executor.runTask(task('t1'));
    await new Promise((r) => setTimeout(r, 100));
    executor.cancel('t1');
    await running;
    const result = sent.find((e) => e.type === 'task.result')!;
    expect(result.payload).toMatchObject({ state: 'canceled' });
  });

  it('downloads task attachments into the workspace before running', async () => {
    const body = Buffer.from('attached content');
    const sha = createHash('sha256').update(body).digest('hex');
    const server = createServer((req, res) => {
      if (req.url?.endsWith('/att-art')) {
        res.setHeader('content-type', 'text/plain');
        res.setHeader('x-skein-sha256', sha);
        res.setHeader('content-disposition', "attachment; filename*=UTF-8''notes.txt");
        res.end(body);
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const sent: Envelope[] = [];
    const cwd = mkdtempSync(join(tmpdir(), 'work-'));
    const base = deps(sent);
    const executor = createExecutor({
      ...base,
      cfg: { ...base.cfg, hubUrl: `http://127.0.0.1:${address.port}` },
      adapters: [
        {
          id: 'claude',
          buildRunCommand: (_ctx: AdapterContext, req: RunRequest) => ({
            cmd: process.execPath,
            args: [
              '-e',
              `const fs=require('fs'),p=require('path');const root=process.env.SKEIN_ARTIFACTS;const id=fs.readdirSync(root)[0];const f=fs.readdirSync(p.join(root,id))[0];console.log(JSON.stringify({text:fs.readFileSync(p.join(root,id,f),'utf8'),final:true}))`,
            ],
            env: { ...process.env, ...req.env },
          }),
          parseRunLine: (line: string) => {
            const parsed = JSON.parse(line) as { text?: string; final?: boolean };
            return parsed.text
              ? [{ type: 'text' as const, data: { text: parsed.text }, final: parsed.final }]
              : [];
          },
        } as unknown as AgentAdapter,
      ],
    });
    await executor.runTask({
      ...task('t-att'),
      cwd,
      attachments: [{ artifactId: 'att-art', name: 'notes.txt', size: body.length, sha256: sha }],
    });
    expect(readFileSync(join(cwd, 'skein-attachments', 'att-art', 'notes.txt'), 'utf8')).toBe(
      'attached content',
    );
    const result = sent.find((e) => e.type === 'task.result')!;
    expect(result.payload).toMatchObject({ state: 'succeeded', finalText: 'attached content' });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
