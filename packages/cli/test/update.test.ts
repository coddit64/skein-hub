import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  compareVersions,
  runUpdate,
  serviceRestartCommand,
} from '../src/commands/update.js';

async function releaseServer(version: string, files: Record<string, string>, badSum = false) {
  const server = createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0];
    if (url === '/dl/version') return res.end(version);
    if (url.endsWith('.sha256')) {
      const name = url.split('/').pop()!.replace('.sha256', '');
      const body = files[name];
      if (body === undefined) {
        res.statusCode = 404;
        return res.end();
      }
      const hash = createHash('sha256').update(body).digest('hex');
      return res.end(`${badSum ? '0'.repeat(64) : hash}  ${name}\n`);
    }
    const name = url.split('/').pop()!;
    if (files[name] === undefined) {
      res.statusCode = 404;
      return res.end();
    }
    return res.end(files[name]);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function installedPrefix(version = '0.1.0'): string {
  const prefix = mkdtempSync(join(tmpdir(), 'update-prefix-'));
  mkdirSync(join(prefix, 'lib/skein', version), { recursive: true });
  writeFileSync(join(prefix, 'lib/skein', version, 'skein'), '#!/bin/sh\necho old\n', {
    mode: 0o755,
  });
  return prefix;
}

describe('serviceRestartCommand', () => {
  it('uses launchd instructions on macOS and systemd on Linux', () => {
    expect(serviceRestartCommand('darwin')).toBe('skein install-service');
    expect(serviceRestartCommand('linux')).toBe('systemctl --user restart skein-daemon');
  });
});

describe('compareVersions', () => {
  it('orders semantic versions numerically', () => {
    expect(compareVersions('0.2.0', '0.1.0')).toBe(1);
    expect(compareVersions('0.1.0', '0.2.0')).toBe(-1);
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1);
  });
});

describe('skein update', () => {
  it('reports an available update without installing in check mode', async () => {
    const server = await releaseServer('0.2.0', { skein: 'new', 'skein-hub': 'new-hub' });
    const prefix = installedPrefix();
    const result = await runUpdate({
      prefix,
      hubUrl: server.url,
      currentVersion: '0.1.0',
      check: true,
    });
    expect(result.updated).toBe(true);
    expect(result.latestVersion).toBe('0.2.0');
    expect(existsSync(join(prefix, 'lib/skein/0.2.0/skein'))).toBe(false);
    await server.close();
  });

  it('downloads, verifies and installs a new version', async () => {
    const server = await releaseServer('0.2.0', { skein: 'new', 'skein-hub': 'new-hub' });
    const prefix = installedPrefix();
    const result = await runUpdate({ prefix, hubUrl: server.url, currentVersion: '0.1.0' });
    expect(result).toMatchObject({
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      updated: true,
    });
    expect(readFileSync(join(prefix, 'lib/skein/0.2.0/skein'), 'utf8')).toBe('new');
    expect(readFileSync(join(prefix, 'lib/skein/0.2.0/skein-hub'), 'utf8')).toBe('new-hub');
    const bin = join(prefix, 'bin/skein');
    expect(lstatSync(bin).isSymbolicLink()).toBe(true);
    expect(readlinkSync(bin)).toBe(join(prefix, 'lib/skein/0.2.0/skein'));
    await server.close();
  });

  it('does nothing when already current', async () => {
    const server = await releaseServer('0.2.0', { skein: 'new', 'skein-hub': 'new-hub' });
    const prefix = installedPrefix('0.2.0');
    const result = await runUpdate({ prefix, hubUrl: server.url, currentVersion: '0.2.0' });
    expect(result.updated).toBe(false);
    await server.close();
  });

  it('refuses a bad checksum', async () => {
    const server = await releaseServer(
      '0.2.0',
      { skein: 'new', 'skein-hub': 'new-hub' },
      true,
    );
    const prefix = installedPrefix();
    await expect(
      runUpdate({ prefix, hubUrl: server.url, currentVersion: '0.1.0' }),
    ).rejects.toThrow(/checksum/i);
    expect(existsSync(join(prefix, 'lib/skein/0.2.0/skein'))).toBe(false);
    await server.close();
  });

  it('wraps the new binary with the private node when present', async () => {
    const server = await releaseServer('0.2.0', { skein: 'new', 'skein-hub': 'new-hub' });
    const prefix = installedPrefix();
    mkdirSync(join(prefix, 'bin'), { recursive: true });
    writeFileSync(join(prefix, 'bin/node'), '');
    await runUpdate({ prefix, hubUrl: server.url, currentVersion: '0.1.0' });
    const wrapper = readFileSync(join(prefix, 'bin/skein'), 'utf8');
    expect(wrapper).toContain(`exec "${join(prefix, 'bin/node')}"`);
    expect(wrapper).toContain(join(prefix, 'lib/skein/0.2.0/skein'));
    await server.close();
  });

  it('installs only skein on darwin and restarts launchd', async () => {
    const server = await releaseServer('0.2.0', { skein: 'new', 'skein-hub': 'new-hub' });
    const prefix = installedPrefix();
    const home = mkdtempSync(join(tmpdir(), 'update-home-'));
    mkdirSync(join(home, 'Library/LaunchAgents'), { recursive: true });
    writeFileSync(join(home, 'Library/LaunchAgents/com.skein.daemon.plist'), '');
    const calls: string[][] = [];
    let loaded = true;
    const run = (command: string, args: string[]) => {
      calls.push([command, ...args]);
      if (args[0] === 'print') return loaded ? 0 : 1;
      if (args[0] === 'bootout') {
        loaded = false;
        return 0;
      }
      if (args[0] === 'bootstrap') {
        loaded = true;
        return 0;
      }
      return 0;
    };
    const result = await runUpdate({
      prefix,
      hubUrl: server.url,
      currentVersion: '0.1.0',
      platform: 'darwin',
      env: { HOME: home },
      restart: true,
      run,
    });
    expect(result.restarted).toBe(true);
    expect(existsSync(join(prefix, 'lib/skein/0.2.0/skein-hub'))).toBe(false);
    expect(existsSync(join(prefix, 'bin/skein-hub'))).toBe(false);
    expect(calls).toEqual([
      ['launchctl', 'print', `user/${process.getuid?.()}/com.skein.daemon`],
      ['launchctl', 'bootout', `user/${process.getuid?.()}/com.skein.daemon`],
      ['launchctl', 'print', `user/${process.getuid?.()}/com.skein.daemon`],
      [
        'launchctl',
        'bootstrap',
        `user/${process.getuid?.()}`,
        join(home, 'Library/LaunchAgents/com.skein.daemon.plist'),
      ],
      ['launchctl', 'print', `user/${process.getuid?.()}/com.skein.daemon`],
    ]);
    await server.close();
  });

  it('restarts the user service only when it exists', async () => {
    const server = await releaseServer('0.2.0', { skein: 'new', 'skein-hub': 'new-hub' });
    const prefix = installedPrefix();
    const home = mkdtempSync(join(tmpdir(), 'update-home-'));
    const calls: string[][] = [];
    const run = (command: string, args: string[]) => {
      calls.push([command, ...args]);
      return 0;
    };

    const noUnit = await runUpdate({
      prefix,
      hubUrl: server.url,
      currentVersion: '0.1.0',
      env: { HOME: home },
      restart: true,
      run,
    });
    expect(noUnit.restarted).toBe(false);
    expect(calls).toHaveLength(0);

    mkdirSync(join(home, '.config/systemd/user'), { recursive: true });
    writeFileSync(join(home, '.config/systemd/user/skein-daemon.service'), '');
    const withUnit = await runUpdate({
      prefix,
      hubUrl: server.url,
      currentVersion: '0.1.0',
      env: { HOME: home },
      restart: true,
      run,
    });
    expect(withUnit.restarted).toBe(true);
    expect(calls).toEqual([['systemctl', '--user', 'restart', 'skein-daemon']]);
    await server.close();
  });
});
