import { hostname as osHostname } from 'node:os';
import { existsSync } from 'node:fs';
import { generateHostKeypair, hostFingerprint } from '@skein/shared';
import {
  resolveConfigPath,
  resolveHubUrl,
  writeConfig,
  type DaemonConfig,
} from '../config.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runLogin(opts: {
  hubUrl?: string;
  code?: string;
  name?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  force?: boolean;
} = {}): Promise<{ hostId: string }> {
  const env = { ...process.env, ...(opts.env ?? {}) };
  if (opts.homeDir) env.HOME = opts.homeDir;
  const configPath = resolveConfigPath(env);
  if (existsSync(configPath) && !opts.force) {
    throw new Error('this host is already logged in; run `skein logout` first');
  }

  const hubUrl = resolveHubUrl({ hubUrl: opts.hubUrl, env });
  if (!hubUrl) throw new Error('no hub configured; pass --hub or run the installer');

  const hostName = opts.name ?? osHostname();
  const { publicKey, privateKey } = generateHostKeypair();
  const fingerprint = hostFingerprint(publicKey);
  const doFetch = opts.fetchImpl ?? fetch;

  const save = (hostId: string, token: string): void => {
    const cfg: DaemonConfig = {
      hubUrl: hubUrl.replace(/\/+$/, ''),
      hostId,
      hostName,
      hostToken: token,
      publicKey,
      privateKey,
    };
    writeConfig(configPath, cfg);
  };

  if (opts.code) {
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
    if (!res.ok) throw new Error(`login failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { hostId: string; token: string };
    save(body.hostId, body.token);
    return { hostId: body.hostId };
  }

  const startRes = await doFetch(new URL('/api/v1/device/start', hubUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: hostName,
      hostname: osHostname(),
      os: process.platform,
      arch: process.arch,
      pubkey: publicKey,
    }),
  });
  if (!startRes.ok) throw new Error(`login failed: ${startRes.status} ${await startRes.text()}`);
  const start = (await startRes.json()) as {
    deviceCode: string;
    userCode: string;
    verificationUrl: string;
    interval: number;
  };

  console.log('Ask a Skein admin to approve this host in the portal:');
  console.log(`  ${start.verificationUrl}`);
  console.log(`  code: ${start.userCode}`);
  console.log(`  fingerprint: ${fingerprint}`);
  console.log('Waiting for approval…');

  const intervalMs = opts.pollMs ?? Math.max(1, start.interval) * 1000;
  for (;;) {
    await sleep(intervalMs);
    const res = await doFetch(new URL('/api/v1/device/poll', hubUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode: start.deviceCode }),
    });
    if (!res.ok) throw new Error(`login poll failed: ${res.status}`);
    const poll = (await res.json()) as {
      status: string;
      hostId?: string;
      token?: string;
    };
    if (poll.status === 'pending') continue;
    if (poll.status === 'denied') throw new Error('login was denied in the portal');
    if (poll.status === 'expired') throw new Error('login request expired; run `skein login` again');
    if (poll.status === 'approved' && poll.hostId && poll.token) {
      save(poll.hostId, poll.token);
      console.log(`logged in as ${hostName} (${poll.hostId})`);
      return { hostId: poll.hostId };
    }
    throw new Error('login approval was already claimed; run `skein login` again');
  }
}
