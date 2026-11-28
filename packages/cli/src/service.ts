import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export const DARWIN_LABEL = 'com.skein.daemon';

export type RunCommand = (command: string, args: string[]) => number;

function defaultRun(command: string, args: string[]): number {
  const result = spawnSync(command, args, { env: process.env, stdio: 'ignore' });
  return result.status ?? 1;
}

function sleepSync(ms: number): void {
  spawnSync('sleep', [String(ms / 1000)]);
}

function bootstrapDarwinService(
  run: RunCommand,
  domains: readonly ('user' | 'gui')[],
  uid: number,
  plistPath: string,
  sleep: (ms: number) => void,
): 'user' | 'gui' | null {
  // bootout can return before launchd has fully removed the old job. Wait for
  // it to disappear, then bootstrap and verify the job is actually loaded.
  for (let attempt = 0; attempt < 25; attempt++) {
    if (
      !domains.some(
        (domain) => run('launchctl', ['print', `${domain}/${uid}/${DARWIN_LABEL}`]) === 0,
      )
    ) {
      break;
    }
    sleep(100);
  }
  for (let attempt = 0; attempt < 25; attempt++) {
    for (const domain of domains) {
      if (
        run('launchctl', ['bootstrap', `${domain}/${uid}`, plistPath]) === 0 &&
        run('launchctl', ['print', `${domain}/${uid}/${DARWIN_LABEL}`]) === 0
      ) {
        return domain;
      }
    }
    sleep(200);
  }
  return null;
}

export function renderDaemonUnit(opts: {
  execPath: string;
  configPath: string;
  nodeDir?: string;
}): string {
  const pathLine = opts.nodeDir
    ? `Environment=PATH=${opts.nodeDir}:%h/.local/bin:/usr/local/bin:/usr/bin:/bin`
    : 'Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin';
  return `[Unit]
Description=Skein agent daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${opts.execPath} daemon
Environment=SKEIN_CONFIG=${opts.configPath}
${pathLine}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`;
}

export function renderDaemonPlist(opts: {
  execPath: string;
  nodeDir: string;
  configPath: string;
  homeDir: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${DARWIN_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${opts.execPath}</string>
    <string>daemon</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>SKEIN_CONFIG</key>
    <string>${opts.configPath}</string>
    <key>PATH</key>
    <string>${opts.nodeDir}:${opts.homeDir}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>${opts.homeDir}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ExitTimeOut</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${opts.homeDir}/Library/Logs/skein/daemon.log</string>
  <key>StandardErrorPath</key>
  <string>${opts.homeDir}/Library/Logs/skein/daemon.err.log</string>
</dict>
</plist>
`;
}

export function darwinServicePath(homeDir: string): string {
  return join(homeDir, 'Library/LaunchAgents', `${DARWIN_LABEL}.plist`);
}

export function systemdUserDir(homeDir: string): string {
  return join(homeDir, '.config/systemd/user');
}

export function detectInstallPrefix(binPath: string): string | null {
  if (!binPath) return null;
  let real: string;
  try {
    real = realpathSync(binPath);
  } catch {
    return null;
  }
  const skeinDir = dirname(dirname(real));
  const libDir = dirname(skeinDir);
  if (basename(skeinDir) !== 'skein' || basename(libDir) !== 'lib') return null;
  return dirname(libDir);
}

export function resolveServiceExecutable(opts: {
  argv1: string;
  nodePath?: string;
  exists?: (path: string) => boolean;
}): { execPath: string } {
  const exists = opts.exists ?? ((path: string) => existsSync(path));
  const prefix = detectInstallPrefix(opts.argv1);
  if (prefix) {
    const launcher = join(prefix, 'bin', 'skein');
    if (exists(launcher)) return { execPath: launcher };
  }
  return { execPath: opts.argv1 };
}

function installDarwinService(opts: {
  homeDir: string;
  execPath: string;
  configPath: string;
  nodeDir?: string;
  noStart?: boolean;
  run?: RunCommand;
  sleep?: (ms: number) => void;
}): string {
  const plistPath = darwinServicePath(opts.homeDir);
  mkdirSync(dirname(plistPath), { recursive: true, mode: 0o700 });
  mkdirSync(join(opts.homeDir, 'Library/Logs/skein'), { recursive: true, mode: 0o700 });
  writeFileSync(
    plistPath,
    renderDaemonPlist({
      execPath: opts.execPath,
      nodeDir: opts.nodeDir ?? dirname(process.execPath),
      configPath: opts.configPath,
      homeDir: opts.homeDir,
    }),
    { mode: 0o644 },
  );
  chmodSync(plistPath, 0o644);

  if (opts.noStart) return plistPath;

  const run = opts.run ?? defaultRun;
  const sleep = opts.sleep ?? sleepSync;
  const uid = process.getuid?.() ?? 0;
  const domains = ['user', 'gui'] as const;
  for (const domain of domains) {
    run('launchctl', ['bootout', `${domain}/${uid}/${DARWIN_LABEL}`]);
  }

  let domain = bootstrapDarwinService(run, domains, uid, plistPath, sleep);
  if (!domain) {
    run('launchctl', ['load', '-w', plistPath]);
    domain = bootstrapDarwinService(run, domains, uid, plistPath, sleep);
  }
  if (!domain) {
    throw new Error(
      `could not load ${plistPath}; run: launchctl bootstrap user/${uid} ${plistPath}`,
    );
  }
  run('launchctl', ['kickstart', `${domain}/${uid}/${DARWIN_LABEL}`]);
  return plistPath;
}

export function installService(opts: {
  homeDir: string;
  execPath: string;
  configPath: string;
  nodeDir?: string;
  noStart?: boolean;
  platform?: NodeJS.Platform;
  run?: RunCommand;
  sleep?: (ms: number) => void;
}): string {
  const platform = opts.platform ?? process.platform;
  if (platform === 'darwin') return installDarwinService(opts);

  const dir = systemdUserDir(opts.homeDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const unitPath = join(dir, 'skein-daemon.service');
  writeFileSync(unitPath, renderDaemonUnit(opts), { mode: 0o644 });
  chmodSync(unitPath, 0o644);

  if (!opts.noStart) {
    const env = { ...process.env, HOME: opts.homeDir };
    const reload = spawnSync('systemctl', ['--user', 'daemon-reload'], { env });
    if (reload.status === 0) {
      spawnSync('systemctl', ['--user', 'enable', '--now', 'skein-daemon.service'], { env });
    }
    spawnSync('loginctl', ['enable-linger'], { env });
  }
  return unitPath;
}

export function uninstallService(opts: {
  homeDir: string;
  purge?: boolean;
  platform?: NodeJS.Platform;
  run?: RunCommand;
}): void {
  const platform = opts.platform ?? process.platform;
  if (platform === 'darwin') {
    const run = opts.run ?? defaultRun;
    const uid = process.getuid?.() ?? 0;
    for (const domain of ['user', 'gui'] as const) {
      run('launchctl', ['bootout', `${domain}/${uid}/${DARWIN_LABEL}`]);
    }
    const plistPath = darwinServicePath(opts.homeDir);
    if (existsSync(plistPath)) rmSync(plistPath);
  } else {
    const unitPath = join(systemdUserDir(opts.homeDir), 'skein-daemon.service');
    if (existsSync(unitPath)) {
      spawnSync('systemctl', ['--user', 'disable', '--now', 'skein-daemon.service'], {
        env: { ...process.env, HOME: opts.homeDir },
      });
      rmSync(unitPath);
    }
  }
  if (opts.purge) {
    rmSync(join(opts.homeDir, '.config/skein'), { recursive: true, force: true });
  }
}

export function buildDaemonRestartCommand(opts: {
  homeDir: string;
  platform?: NodeJS.Platform;
  uid?: number;
}): string | null {
  const platform = opts.platform ?? process.platform;
  const uid = opts.uid ?? process.getuid?.() ?? 0;
  if (platform === 'darwin') {
    const plistPath = darwinServicePath(opts.homeDir);
    if (!existsSync(plistPath)) return null;
    return `sleep 1; D=user; launchctl print user/${uid}/${DARWIN_LABEL} >/dev/null 2>&1 || D=gui; launchctl bootout $D/${uid}/${DARWIN_LABEL} >/dev/null 2>&1 || true; i=0; while launchctl print $D/${uid}/${DARWIN_LABEL} >/dev/null 2>&1; do i=$((i+1)); [ $i -ge 15 ] && break; sleep 0.2; done; launchctl bootstrap $D/${uid} "${plistPath}" || launchctl bootstrap user/${uid} "${plistPath}"`;
  }
  if (!existsSync(join(systemdUserDir(opts.homeDir), 'skein-daemon.service'))) return null;
  return 'sleep 1; systemctl --user restart skein-daemon';
}

export function restartDaemonService(opts: {
  homeDir: string;
  platform?: NodeJS.Platform;
  run?: RunCommand;
  uid?: number;
  sleep?: (ms: number) => void;
}): boolean {
  const platform = opts.platform ?? process.platform;
  const uid = opts.uid ?? process.getuid?.() ?? 0;
  const run = opts.run ?? defaultRun;
  const sleep = opts.sleep ?? sleepSync;
  if (platform === 'darwin') {
    const plistPath = darwinServicePath(opts.homeDir);
    if (!existsSync(plistPath)) return false;
    const domains = ['user', 'gui'] as const;
    let active: 'user' | 'gui' | null = null;
    for (const domain of domains) {
      if (run('launchctl', ['print', `${domain}/${uid}/${DARWIN_LABEL}`]) === 0) {
        active = domain;
        break;
      }
    }
    const targets = active ? ([active] as const) : domains;
    for (const domain of targets) {
      run('launchctl', ['bootout', `${domain}/${uid}/${DARWIN_LABEL}`]);
    }
    return (
      bootstrapDarwinService(run, active ? ([active] as const) : domains, uid, plistPath, sleep) !==
      null
    );
  }
  if (!existsSync(join(systemdUserDir(opts.homeDir), 'skein-daemon.service'))) return false;
  return run('systemctl', ['--user', 'restart', 'skein-daemon']) === 0;
}

export function scheduleDaemonRestart(opts: {
  homeDir: string;
  platform?: NodeJS.Platform;
  uid?: number;
  spawn?: typeof spawn;
}): void {
  const command = buildDaemonRestartCommand(opts);
  if (!command) return;
  const spawnFn = opts.spawn ?? spawn;
  spawnFn('/bin/sh', ['-c', command], { detached: true, stdio: 'ignore' }).unref();
}

export function readUnit(unitPath: string): string {
  return readFileSync(unitPath, 'utf8');
}

export function unitDirFor(homeDir: string): string {
  return dirname(join(systemdUserDir(homeDir), 'x'));
}
