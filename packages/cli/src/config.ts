import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type DaemonConfig = {
  hubUrl: string;
  hostId: string;
  hostName?: string;
  hostToken: string;
  publicKey: string;
  privateKey: string;
};

export function resolveConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SKEIN_CONFIG) return env.SKEIN_CONFIG;
  const base = env.XDG_CONFIG_HOME ?? join(env.HOME ?? homedir(), '.config');
  return join(base, 'skein', 'config.json');
}

export function resolveHubUrl(opts: {
  hubUrl?: string;
  env?: NodeJS.ProcessEnv;
} = {}): string | null {
  const env = opts.env ?? process.env;
  if (opts.hubUrl) return opts.hubUrl;
  if (env.SKEIN_HUB) return env.SKEIN_HUB;
  const path = join(dirname(resolveConfigPath(env)), 'hub');
  try {
    return readFileSync(path, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export function writeHubHint(hubUrl: string, env: NodeJS.ProcessEnv = process.env): void {
  const path = join(dirname(resolveConfigPath(env)), 'hub');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${hubUrl.replace(/\/+$/, '')}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function readConfig(path: string = resolveConfigPath()): DaemonConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as DaemonConfig;
}

export function writeConfig(path: string, cfg: DaemonConfig): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  chmodSync(path, 0o600);
}
