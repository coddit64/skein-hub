import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveHubUrl } from '../config.js';
import { detectInstallPrefix, restartDaemonService } from '../service.js';
import { getVersion } from '../version.js';

export type UpdateRing = 'stable' | 'beta';

export type RunUpdateOptions = {
  check?: boolean;
  restart?: boolean;
  prefix?: string;
  ring?: UpdateRing;
  hubUrl?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  binPath?: string;
  currentVersion?: string;
  platform?: NodeJS.Platform;
  run?: (command: string, args: string[]) => number;
};

export type UpdateResult = {
  currentVersion: string;
  latestVersion: string;
  updated: boolean;
  restarted: boolean;
};

function updateFiles(platform: NodeJS.Platform): readonly string[] {
  return platform === 'darwin' ? ['skein'] : ['skein', 'skein-hub'];
}

export function serviceRestartCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin'
    ? 'skein install-service'
    : 'systemctl --user restart skein-daemon';
}

export function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

async function getText(doFetch: typeof fetch, url: URL): Promise<string> {
  const res = await doFetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`could not fetch ${url.pathname}: ${res.status}`);
  return res.text();
}

async function getBinary(doFetch: typeof fetch, url: URL): Promise<Buffer> {
  const res = await doFetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`could not fetch ${url.pathname}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function installFile(
  doFetch: typeof fetch,
  base: URL,
  ring: UpdateRing,
  lib: string,
  name: string,
): Promise<void> {
  const fileUrl = new URL(`/dl/${name}`, base);
  const sumUrl = new URL(`/dl/${name}.sha256`, base);
  if (ring === 'beta') {
    fileUrl.searchParams.set('ring', 'beta');
    sumUrl.searchParams.set('ring', 'beta');
  }
  const [body, sumText] = await Promise.all([
    getBinary(doFetch, fileUrl),
    getText(doFetch, sumUrl),
  ]);
  const expected = sumText.trim().split(/\s+/)[0] ?? '';
  const actual = createHash('sha256').update(body).digest('hex');
  if (!/^[0-9a-f]{64}$/.test(expected) || actual !== expected) {
    throw new Error(`checksum verification failed for ${name}`);
  }
  const dest = join(lib, name);
  const tmp = `${dest}.tmp-${process.pid}`;
  writeFileSync(tmp, body, { mode: 0o755 });
  renameSync(tmp, dest);
  chmodSync(dest, 0o755);
}

function installLauncher(prefix: string, lib: string, name: string): void {
  const binDir = join(prefix, 'bin');
  mkdirSync(binDir, { recursive: true, mode: 0o755 });
  const bin = join(binDir, name);
  const target = join(lib, name);
  try {
    unlinkSync(bin);
  } catch {
    // no previous launcher
  }
  const node = join(binDir, 'node');
  if (existsSync(node)) {
    writeFileSync(bin, `#!/bin/sh\nexec "${node}" "${target}" "$@"\n`, { mode: 0o755 });
    chmodSync(bin, 0o755);
    return;
  }
  symlinkSync(target, bin);
}

export async function runUpdate(opts: RunUpdateOptions = {}): Promise<UpdateResult> {
  const env = opts.env ?? process.env;
  const hubUrl = (opts.hubUrl ?? resolveHubUrl({ env }))?.replace(/\/+$/, '') ?? null;
  if (!hubUrl) throw new Error('no hub configured; pass --hub or run the installer');
  const prefix = opts.prefix
    ? resolve(opts.prefix)
    : detectInstallPrefix(opts.binPath ?? process.argv[1] ?? '');
  if (!prefix) throw new Error('could not locate the install prefix; pass --prefix <dir>');

  const currentVersion = opts.currentVersion ?? getVersion();
  const ring = opts.ring ?? 'stable';
  const platform = opts.platform ?? process.platform;
  const files = updateFiles(platform);
  const doFetch = opts.fetchImpl ?? fetch;
  const versionUrl = new URL('/dl/version', hubUrl);
  if (ring === 'beta') versionUrl.searchParams.set('ring', 'beta');
  const latestVersion = (await getText(doFetch, versionUrl)).trim();
  if (!/^\d+\.\d+\.\d+/.test(latestVersion)) {
    throw new Error(`hub returned an invalid version: ${latestVersion || '(empty)'}`);
  }

  const updated = compareVersions(latestVersion, currentVersion) > 0;
  if (!updated || opts.check) {
    return { currentVersion, latestVersion, updated, restarted: false };
  }

  const lib = join(prefix, 'lib', 'skein', latestVersion);
  mkdirSync(lib, { recursive: true, mode: 0o755 });
  for (const name of files) {
    await installFile(doFetch, new URL(hubUrl), ring, lib, name);
  }
  for (const name of files) installLauncher(prefix, lib, name);

  const restarted = opts.restart
    ? restartDaemonService({
        homeDir: env.HOME ?? homedir(),
        platform,
        run: opts.run,
      })
    : false;
  return { currentVersion, latestVersion, updated, restarted };
}
