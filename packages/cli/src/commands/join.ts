import { hostname as osHostname } from 'node:os';
import { generateHostKeypair } from '@skein/shared';
import { resolveConfigPath, resolveHubUrl, writeConfig, type DaemonConfig } from '../config.js';

function resolveEnv(homeDir?: string, extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...process.env, ...(extra ?? {}) };
  if (homeDir) env.HOME = homeDir;
  return env;
}

export async function runJoin(opts: {
  hubUrl?: string;
  code: string;
  name?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ hostId: string }> {
  const env = resolveEnv(opts.homeDir, opts.env);
  const hubUrl = resolveHubUrl({ hubUrl: opts.hubUrl, env });
  if (!hubUrl) throw new Error('no hub configured; pass --hub or run the installer');
  const hostName = opts.name ?? osHostname();
  const { publicKey, privateKey } = generateHostKeypair();
  const doFetch = opts.fetchImpl ?? fetch;

  const res = await doFetch(new URL('/api/v1/join', hubUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code: opts.code,
      name: hostName,
      hostname: osHostname(),
      os: process.platform,
      arch: process.arch,
      pubkey: publicKey,
    }),
  });

  if (!res.ok) {
    throw new Error(`join failed: ${res.status} ${await res.text()}`);
  }

  const body = (await res.json()) as { hostId: string; token: string };
  const cfg: DaemonConfig = {
    hubUrl: hubUrl.replace(/\/+$/, ''),
    hostId: body.hostId,
    hostName,
    hostToken: body.token,
    publicKey,
    privateKey,
  };
  writeConfig(resolveConfigPath(env), cfg);
  return { hostId: body.hostId };
}
