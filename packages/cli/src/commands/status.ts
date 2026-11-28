import { hostFingerprint } from '@skein/shared';
import { readConfig, resolveConfigPath, type DaemonConfig } from '../config.js';

function resolveEnv(homeDir?: string, extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...process.env, ...(extra ?? {}) };
  if (homeDir) env.HOME = homeDir;
  return env;
}

export async function runStatus(opts: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  fetchImpl?: typeof fetch;
} = {}): Promise<string> {
  const env = resolveEnv(opts.homeDir, opts.env);
  const cfg: DaemonConfig = readConfig(resolveConfigPath(env));
  const res = await (opts.fetchImpl ?? fetch)(new URL('/api/v1/host/me', cfg.hubUrl), {
    headers: { authorization: `Bearer ${cfg.hostToken}` },
  });
  if (!res.ok) throw new Error(`status failed: ${res.status}`);
  const body = (await res.json()) as {
    host: { name: string; status: string; lastSeen: string | null };
  };
  const seen = body.host.lastSeen ? `, last seen ${body.host.lastSeen}` : '';
  const fingerprint = hostFingerprint(cfg.publicKey);
  return `host ${body.host.name} (${body.host.status}) — hub ${cfg.hubUrl}${seen} · fingerprint ${fingerprint}`;
}
