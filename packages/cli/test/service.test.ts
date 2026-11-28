import { describe, it, expect } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildDaemonRestartCommand,
  installService,
  renderDaemonPlist,
  renderDaemonUnit,
  resolveServiceExecutable,
  restartDaemonService,
  uninstallService,
} from '../src/service.js';

describe('daemon service', () => {
  it('renders and installs an idempotent user unit', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const unit = renderDaemonUnit({ execPath: '/x/skein', configPath: '/x/config.json' });
    expect(unit).toContain('ExecStart=/x/skein daemon');
    expect(unit).toContain('Environment=SKEIN_CONFIG=/x/config.json');
    expect(
      renderDaemonUnit({
        execPath: '/x/skein',
        configPath: '/x/config.json',
        nodeDir: '/opt/node/bin',
      }),
    ).toContain('Environment=PATH=/opt/node/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin');

    const path = installService({
      homeDir: home,
      execPath: '/x/skein',
      configPath: '/x/config.json',
      noStart: true,
    });
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o644);
    installService({ homeDir: home, execPath: '/x/skein', configPath: '/x/config.json', noStart: true });
    expect(readFileSync(path, 'utf8')).toContain('ExecStart=/x/skein daemon');
    uninstallService({ homeDir: home });
    expect(existsSync(path)).toBe(false);
  });

  it('uses the stable bin/skein launcher when installed under a prefix', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    mkdirSync(join(prefix, 'lib/skein/1.0.0'), { recursive: true });
    mkdirSync(join(prefix, 'bin'), { recursive: true });
    writeFileSync(join(prefix, 'lib/skein/1.0.0/skein'), '');
    writeFileSync(join(prefix, 'bin/skein'), '');
    expect(
      resolveServiceExecutable({ argv1: join(prefix, 'lib/skein/1.0.0/skein') }),
    ).toEqual({ execPath: join(prefix, 'bin/skein') });
  });

  it('falls back to argv1 when there is no installed launcher', () => {
    expect(resolveServiceExecutable({ argv1: '/tmp/dev/bin.ts' })).toEqual({
      execPath: '/tmp/dev/bin.ts',
    });
  });

  it('renders a launchd plist with the launcher and logs', () => {
    const plist = renderDaemonPlist({
      execPath: '/Users/u/.local/bin/skein',
      nodeDir: '/Users/u/.local/lib/skein/node/v22/bin',
      configPath: '/Users/u/.config/skein/config.json',
      homeDir: '/Users/u',
    });
    expect(plist).toContain('<string>com.skein.daemon</string>');
    expect(plist).toContain('<string>/Users/u/.local/bin/skein</string>');
    expect(plist).toContain('/Users/u/.local/lib/skein/node/v22/bin:');
    expect(plist).toContain('<key>KeepAlive</key>');
    expect(plist).toContain('<key>ExitTimeOut</key>');
    expect(plist).toContain('/Users/u/Library/Logs/skein/daemon.log');
  });

  it('installs and removes the idempotent LaunchAgent file', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const path = installService({
      homeDir: home,
      execPath: '/x/skein',
      configPath: '/x/config.json',
      nodeDir: '/x/node/bin',
      platform: 'darwin',
      noStart: true,
    });
    expect(path).toBe(join(home, 'Library/LaunchAgents/com.skein.daemon.plist'));
    expect(readFileSync(path, 'utf8')).toContain('com.skein.daemon');
    expect(statSync(path).mode & 0o777).toBe(0o644);
    installService({
      homeDir: home,
      execPath: '/x/skein',
      configPath: '/x/config.json',
      nodeDir: '/x/node/bin',
      platform: 'darwin',
      noStart: true,
    });
    uninstallService({ homeDir: home, platform: 'darwin' });
    expect(existsSync(path)).toBe(false);
  });

  it('gracefully restarts the launchd user service when the plist exists', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    mkdirSync(join(home, 'Library/LaunchAgents'), { recursive: true });
    const plist = join(home, 'Library/LaunchAgents/com.skein.daemon.plist');
    writeFileSync(plist, '');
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
    expect(
      restartDaemonService({
        homeDir: home,
        platform: 'darwin',
        run,
        uid: 501,
        sleep: () => {},
      }),
    ).toBe(true);
    expect(calls).toEqual([
      ['launchctl', 'print', 'user/501/com.skein.daemon'],
      ['launchctl', 'bootout', 'user/501/com.skein.daemon'],
      ['launchctl', 'print', 'user/501/com.skein.daemon'],
      ['launchctl', 'bootstrap', 'user/501', plist],
      ['launchctl', 'print', 'user/501/com.skein.daemon'],
    ]);
  });

  it('falls back to the gui domain when the user-domain service is absent', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    mkdirSync(join(home, 'Library/LaunchAgents'), { recursive: true });
    const plist = join(home, 'Library/LaunchAgents/com.skein.daemon.plist');
    writeFileSync(plist, '');
    const calls: string[][] = [];
    const loaded: Record<string, boolean> = { user: false, gui: true };
    const run = (command: string, args: string[]) => {
      calls.push([command, ...args]);
      const domain = (args[1] ?? '').split('/')[0];
      if (args[0] === 'print') return loaded[domain] ? 0 : 1;
      if (args[0] === 'bootout') {
        loaded[domain] = false;
        return 0;
      }
      if (args[0] === 'bootstrap') {
        loaded[domain] = true;
        return 0;
      }
      return 0;
    };
    expect(
      restartDaemonService({
        homeDir: home,
        platform: 'darwin',
        run,
        uid: 501,
        sleep: () => {},
      }),
    ).toBe(true);
    expect(calls).toEqual([
      ['launchctl', 'print', 'user/501/com.skein.daemon'],
      ['launchctl', 'print', 'gui/501/com.skein.daemon'],
      ['launchctl', 'bootout', 'gui/501/com.skein.daemon'],
      ['launchctl', 'print', 'gui/501/com.skein.daemon'],
      ['launchctl', 'bootstrap', 'gui/501', plist],
      ['launchctl', 'print', 'gui/501/com.skein.daemon'],
    ]);
  });

  it('builds a detached restart command for host.update', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    mkdirSync(join(home, 'Library/LaunchAgents'), { recursive: true });
    const plist = join(home, 'Library/LaunchAgents/com.skein.daemon.plist');
    writeFileSync(plist, '');
    const command = buildDaemonRestartCommand({ homeDir: home, platform: 'darwin', uid: 501 });
    expect(command).toContain('launchctl bootout');
    expect(command).toContain(`launchctl bootstrap $D/501 "${plist}"`);
    expect(command).not.toContain('kickstart -k');
  });
});
