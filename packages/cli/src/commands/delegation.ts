import { ipcRequest } from '../ipc.js';
import { readConfig } from '../config.js';
import { uploadArtifact } from '../artifacts.js';

function connection(env: NodeJS.ProcessEnv = process.env): { socket: string; token: string } {
  const socket = env.SKEIN_SOCKET;
  const token = env.SKEIN_TASK_TOKEN;
  if (!socket || !token) throw new Error('not running inside a Skein task');
  return { socket, token };
}

export async function runHosts(
  opts: { env?: NodeJS.ProcessEnv; json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
  const { socket, token } = connection(opts.env);
  const res = (await ipcRequest(
    socket,
    { op: 'hosts', token },
    opts.timeoutMs ?? 10_000,
  )) as { ok?: boolean; hosts?: unknown[]; error?: string };
  if (!res.ok) throw new Error(res.error ?? 'hosts request failed');

  const hosts = (res.hosts ?? []) as {
    name: string;
    status: string;
    agents?: string[];
    labels?: Record<string, string>;
  }[];
  if (opts.json) return JSON.stringify(hosts);
  return hosts
    .map(
      (host) =>
        `${host.name}\t${host.status}\t${(host.agents ?? []).join(',')}\t${Object.entries(
          host.labels ?? {},
        )
          .map(([k, v]) => `${k}=${v}`)
          .join(',')}`,
    )
    .join('\n');
}

export async function runAsk(opts: {
  env?: NodeJS.ProcessEnv;
  targetHost: string;
  agent?: string | null;
  project?: string | null;
  prompt: string;
  attachments?: string[];
  timeoutMs?: number;
}): Promise<string> {
  const { socket, token } = connection(opts.env);
  let prompt = opts.prompt;
  if (opts.attachments?.length) {
    const uploaded: string[] = [];
    for (const path of opts.attachments) {
      const result = await uploadArtifact(readConfig(), path, { shareTo: opts.targetHost });
      uploaded.push(
        `- ${result.artifact.name} (${result.artifact.id}) — pull with: skein artifact pull ${result.artifact.id} --to .`,
      );
    }
    prompt = `${prompt}\n\nAttached artifacts shared to ${opts.targetHost}:\n${uploaded.join('\n')}`;
  }
  const res = (await ipcRequest(
    socket,
    {
      op: 'delegate',
      token,
      targetHost: opts.targetHost,
      agent: opts.agent ?? null,
      project: opts.project ?? null,
      prompt,
    },
    opts.timeoutMs ?? 30 * 60 * 1000,
  )) as { ok?: boolean; text?: string; error?: string };
  if (!res.ok) throw new Error(res.error ?? 'delegation failed');
  return res.text ?? '';
}

export async function runFanout(opts: {
  env?: NodeJS.ProcessEnv;
  targets: string;
  project?: string | null;
  prompt: string;
  timeoutMs?: number;
}): Promise<string> {
  const targets = opts.targets
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [host, agent] = entry.split(':');
      return { host, agent: agent || null };
    });

  const results = await Promise.allSettled(
    targets.map((target) =>
      runAsk({
        env: opts.env,
        targetHost: target.host,
        agent: target.agent,
        project: opts.project ?? null,
        prompt: opts.prompt,
        timeoutMs: opts.timeoutMs,
      }),
    ),
  );

  return results
    .map((result, index) => {
      const target = targets[index];
      const body =
        result.status === 'fulfilled'
          ? result.value
          : `error: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`;
      return `== ${target.host} (${target.agent ?? 'default'}) ==\n${body}`;
    })
    .join('\n\n');
}
