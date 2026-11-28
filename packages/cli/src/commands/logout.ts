import { existsSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { hubFetch } from '../api.js';
import { readConfig, resolveConfigPath } from '../config.js';
import { uninstallService } from '../service.js';

export async function runLogout(opts: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  force?: boolean;
  purge?: boolean;
  fetchImpl?: typeof fetch;
} = {}): Promise<void> {
  const env = { ...process.env, ...(opts.env ?? {}) };
  if (opts.homeDir) env.HOME = opts.homeDir;
  const configPath = resolveConfigPath(env);
  const stopped = (): void => {
    uninstallService({ homeDir: env.HOME ?? '', purge: opts.purge });
    if (existsSync(configPath)) rmSync(configPath);
    if (opts.purge) rmSync(dirname(configPath), { recursive: true, force: true });
  };

  if (!existsSync(configPath)) {
    stopped();
    console.log('not logged in; local state cleared');
    return;
  }

  const cfg = readConfig(configPath);
  let revoked = false;
  try {
    const res = await hubFetch(cfg, '/api/v1/host/logout', { method: 'POST' });
    revoked = res.ok || res.status === 401;
    if (!revoked && !opts.force) {
      throw new Error(`logout failed: ${res.status}; use --force to clear local state anyway`);
    }
  } catch (err) {
    if (!opts.force) throw err;
  }

  stopped();
  console.log(revoked ? 'logged out and revoked on the hub' : 'local state cleared (hub not reachable)');
}
