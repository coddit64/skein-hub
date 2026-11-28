import { createInterface } from 'node:readline';
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { resolveInstallCommand, type AgentId, type DesiredState, type ModelRef, type Toolchains } from '@skein/shared';
import type { AdapterContext, AgentAdapter } from '../adapters/types.js';

export type Question = { id: string; label: string; options?: string[]; optional?: boolean };

export type CatalogModel = {
  provider: 'openrouter' | 'opencode-go' | 'opencode';
  modelId: string;
  displayName: string;
};

export function createConsolePrompt(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): (questions: Question[]) => Promise<Record<string, string>> {
  return async (questions) => {
    const rl = createInterface({ input, output });
    const lines: string[] = [];
    let waiter: ((line: string) => void) | null = null;
    let closed = false;

    // readline can emit every buffered line in one tick when stdin is a pipe.
    // Queue lines so each question receives the next one instead of dropping them.
    rl.on('line', (line) => {
      if (waiter) {
        const resolve = waiter;
        waiter = null;
        resolve(line);
      } else {
        lines.push(line);
      }
    });
    rl.on('close', () => {
      closed = true;
      if (waiter) {
        const resolve = waiter;
        waiter = null;
        resolve('');
      }
    });

    const nextLine = (): Promise<string> => {
      if (lines.length > 0) return Promise.resolve(lines.shift() as string);
      if (closed) return Promise.resolve('');
      return new Promise((resolve) => {
        waiter = resolve;
      });
    };

    const answers: Record<string, string> = {};
    try {
      for (const question of questions) {
        const options = question.options?.length ? ` [${question.options.join(', ')}]` : '';
        const optional = question.optional ? ' (optional)' : '';
        output.write(`${question.label}${options}${optional}: `);
        answers[question.id] = (await nextLine()).trim();
      }
    } finally {
      rl.close();
    }
    return answers;
  };
}

export const consolePrompt = createConsolePrompt();

export async function runSetup(opts: {
  homeDir: string;
  hostName?: string;
  hubUrl: string;
  hostToken: string;
  adapters: AgentAdapter[];
  prompt: (questions: Question[]) => Promise<Record<string, string>>;
  installMissing?: boolean;
  runCommand?: (command: string) => number;
  fetchImpl?: typeof fetch;
}): Promise<DesiredState> {
  const ctx: AdapterContext = {
    homeDir: opts.homeDir,
    hostName: opts.hostName ?? 'host',
    configHome: process.env.XDG_CONFIG_HOME,
  };
  const doFetch = opts.fetchImpl ?? fetch;
  const headers = { authorization: `Bearer ${opts.hostToken}` };

  const detectAll = async () => {
    const found = [];
    for (const adapter of opts.adapters) {
      const result = await adapter.detect(ctx);
      if (result.installed) found.push({ adapter, result });
    }
    return found;
  };

  let detected = await detectAll();

  const toolchainsRes = await doFetch(new URL('/api/v1/host/toolchains', opts.hubUrl).toString(), {
    headers,
  });
  const toolchains = toolchainsRes.ok
    ? ((await toolchainsRes.json()) as Toolchains)
    : null;
  const commandFor = (agent: AgentId): string =>
    resolveInstallCommand(toolchains, agent, process.arch);
  const missing = opts.adapters.filter(
    (adapter) => !detected.some((entry) => entry.adapter.id === adapter.id),
  );
  const installable = missing.filter((adapter) => commandFor(adapter.id).trim() !== '');

  const toInstall: string[] = [];
  if (installable.length > 0) {
    if (opts.installMissing) {
      toInstall.push(...installable.map((adapter) => adapter.id));
    } else {
      const answers = await opts.prompt(
        installable.map((adapter) => ({
          id: `install_${adapter.id}`,
          label: `${adapter.id} is not installed. Run: ${commandFor(adapter.id)}`,
          options: ['yes', 'no'],
        })),
      );
      toInstall.push(
        ...installable
          .filter((adapter) => (answers[`install_${adapter.id}`] ?? '').toLowerCase() === 'yes')
          .map((adapter) => adapter.id),
      );
    }
  }

  if (toInstall.length > 0) {
    const runCommand =
      opts.runCommand ??
      ((command: string) => spawnSync('/bin/bash', ['-lc', command], { stdio: 'inherit' }).status ?? 1);
    for (const id of toInstall) {
      const command = commandFor(id as AgentId);
      if (!command.trim()) continue;
      console.log(`Installing ${id}: ${command}`);
      const code = runCommand(command);
      console.log(code === 0 ? `${id} installed` : `${id} install failed (exit ${code})`);
    }
    detected = await detectAll();
  }

  const modelsRes = await doFetch(new URL('/api/v1/host/models', opts.hubUrl).toString(), {
    headers,
  });
  if (!modelsRes.ok) throw new Error(`could not load models: ${modelsRes.status}`);
  const { models } = (await modelsRes.json()) as { models: CatalogModel[] };

  const questions: Question[] = [];
  for (const { result } of detected) {
    questions.push({ id: `${result.id}_enabled`, label: `Enable ${result.id}?`, options: ['yes', 'no'] });
    questions.push({
      id: `${result.id}_model`,
      label: `Default model for ${result.id}`,
      options: models.map((m) => m.modelId),
      optional: true,
    });
  }
  questions.push({ id: 'project_path', label: 'Project path to register', optional: true });

  const answers = await opts.prompt(questions);

  const agents = detected.map(({ result }) => {
    const enabled = (answers[`${result.id}_enabled`] ?? '').toLowerCase() === 'yes';
    const chosen = models.find((m) => m.modelId === answers[`${result.id}_model`]);
    const defaultModel: ModelRef | null = chosen
      ? { provider: chosen.provider, modelId: chosen.modelId }
      : null;
    return { id: result.id as AgentId, enabled, defaultModel };
  });

  const projectPath = (answers.project_path ?? '').trim();
  const projects = projectPath
    ? [{ name: basename(projectPath), path: projectPath }]
    : [];

  const defaultAgent = agents.find((agent) => agent.enabled)?.id ?? null;
  const desired: DesiredState = {
    agents,
    defaultAgent,
    defaultProject: projects[0]?.name ?? null,
    projects,
    labels: {},
    maxPolicy: 'workspace',
    delegationPolicy: 'auto',
  };

  const res = await doFetch(new URL('/api/v1/host/setup', opts.hubUrl).toString(), {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      agents: desired.agents,
      projects: desired.projects,
      defaultAgent: desired.defaultAgent,
      defaultProject: desired.defaultProject,
    }),
  });
  if (!res.ok) throw new Error(`setup failed: ${res.status} ${await res.text()}`);

  await res.json().catch(() => ({}));
  return desired;
}
