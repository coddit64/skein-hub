import { describe, it, expect } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '@skein/hub/src/app.js';

function runExit(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

function runCapture(
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

describe('install.sh', () => {
  it('refuses a bad checksum and leaves no binary', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/dl/version') return res.end('9.9.9');
      if (req.url === '/dl/skein') return res.end('evil');
      if (req.url === '/dl/skein.sha256') return res.end(`${'0'.repeat(64)}  skein\n`);
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const code = await runExit('bash', [
      'scripts/install.sh',
      '--prefix',
      prefix,
      '--hub',
      `http://127.0.0.1:${port}`,
      '--no-service',
    ]);
    expect(code).not.toBe(0);
    expect(existsSync(join(prefix, 'bin/skein'))).toBe(false);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 20000);

  it('installs into a temp prefix and is idempotent', async () => {
    const releaseDir = mkdtempSync(join(tmpdir(), 'release-'));
    writeFileSync(join(releaseDir, 'skein'), '#!/bin/sh\necho installed\n', { mode: 0o755 });
    writeFileSync(join(releaseDir, 'skein-hub'), '#!/bin/sh\necho hub\n', { mode: 0o755 });
    writeFileSync(join(releaseDir, 'install.sh'), readFileSync('scripts/install.sh', 'utf8'));

    const app = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      releaseDir,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));

    const run = (home: string, extra: string[] = []) =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(
          'bash',
          [
            join(releaseDir, 'install.sh'),
            '--prefix',
            prefix,
            '--hub',
            `http://127.0.0.1:${port}`,
            '--no-service',
            ...extra,
          ],
          { env: { ...process.env, HOME: home, SHELL: '/bin/bash' } },
        );
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
        child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
        child.on('close', (code) =>
          code === 0 ? resolve(stdout) : reject(new Error(stderr || `exit ${code}`)),
        );
      });

    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const output = await run(home);
    expect(existsSync(join(prefix, 'bin/skein'))).toBe(true);
    expect(lstatSync(join(prefix, 'bin/skein')).isSymbolicLink()).toBe(true);

    const marker = '# Added by Skein installer';
    const profile = readFileSync(join(home, '.profile'), 'utf8');
    const bashrc = readFileSync(join(home, '.bashrc'), 'utf8');
    expect(profile).toContain(marker);
    expect(profile).toContain(`${prefix}/bin`);
    expect(bashrc).toContain(marker);
    expect(bashrc).toContain(`${prefix}/bin`);
    expect(output).toContain(`next: ${prefix}/bin/skein login`);
    expect(output).toContain('exec bash -l');

    await run(home);
    const profileAgain = readFileSync(join(home, '.profile'), 'utf8');
    const bashrcAgain = readFileSync(join(home, '.bashrc'), 'utf8');
    expect(profileAgain.split(marker)).toHaveLength(2);
    expect(bashrcAgain.split(marker)).toHaveLength(2);
    expect(execFileSync(join(prefix, 'bin/skein'), [], { encoding: 'utf8' })).toContain('installed');

    const noPathHome = mkdtempSync(join(tmpdir(), 'home-'));
    const noPathOutput = await run(noPathHome, ['--no-path']);
    expect(existsSync(join(noPathHome, '.profile'))).toBe(false);
    expect(existsSync(join(noPathHome, '.bashrc'))).toBe(false);
    expect(noPathOutput).toContain(`add ${prefix}/bin to PATH`);

    await app.close();
  }, 20000);

  it('uses the darwin binary set and zsh PATH when uname says Darwin', async () => {
    const body = '#!/bin/sh\necho installed\n';
    const hash = createHash('sha256').update(body).digest('hex');
    const hubHash = createHash('sha256').update('hub').digest('hex');
    const requests: string[] = [];
    const server = createServer((req, res) => {
      const url = (req.url ?? '').split('?')[0];
      requests.push(url);
      if (url === '/dl/version') return res.end('9.9.9');
      if (url === '/dl/skein') return res.end(body);
      if (url === '/dl/skein.sha256') return res.end(`${hash}  skein\n`);
      if (url === '/dl/skein-hub') return res.end('hub');
      if (url === '/dl/skein-hub.sha256') return res.end(`${hubHash}  skein-hub\n`);
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const run = () =>
      runCapture(
        'bash',
        [
          'scripts/install.sh',
          '--prefix',
          prefix,
          '--hub',
          `http://127.0.0.1:${port}`,
          '--no-service',
          '--no-node',
        ],
        {
          ...process.env,
          HOME: home,
          SHELL: '/bin/zsh',
          SKEIN_UNAME_S: 'Darwin',
          SKEIN_UNAME_M: 'arm64',
        },
      );

    const first = await run();
    expect(first.code).toBe(0);
    expect(existsSync(join(prefix, 'bin/skein'))).toBe(true);
    expect(existsSync(join(prefix, 'bin/skein-hub'))).toBe(false);
    expect(requests).not.toContain('/dl/skein-hub');

    const marker = '# Added by Skein installer';
    const zshrc = readFileSync(join(home, '.zshrc'), 'utf8');
    const zprofile = readFileSync(join(home, '.zprofile'), 'utf8');
    expect(zshrc).toContain(marker);
    expect(zprofile).toContain(marker);
    expect(existsSync(join(home, '.profile'))).toBe(false);
    expect(existsSync(join(home, '.bashrc'))).toBe(false);
    expect(first.stdout).toContain('exec zsh -l');

    const second = await run();
    expect(second.code).toBe(0);
    expect(readFileSync(join(home, '.zshrc'), 'utf8').split(marker)).toHaveLength(2);
    expect(readFileSync(join(home, '.zprofile'), 'utf8').split(marker)).toHaveLength(2);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 20000);

  it('keeps the private-node wrapper when the installer is re-run', async () => {
    const body = '#!/bin/sh\necho installed\n';
    const hubBody = '#!/bin/sh\necho hub\n';
    const hash = createHash('sha256').update(body).digest('hex');
    const hubHash = createHash('sha256').update(hubBody).digest('hex');
    const server = createServer((req, res) => {
      const url = (req.url ?? '').split('?')[0];
      if (url === '/dl/version') return res.end('9.9.9');
      if (url === '/dl/skein') return res.end(body);
      if (url === '/dl/skein.sha256') return res.end(`${hash}  skein\n`);
      if (url === '/dl/skein-hub') return res.end(hubBody);
      if (url === '/dl/skein-hub.sha256') return res.end(`${hubHash}  skein-hub\n`);
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    mkdirSync(join(prefix, 'bin'), { recursive: true });
    const fakeNode = join(prefix, 'bin/node');
    writeFileSync(fakeNode, '#!/bin/sh\necho v22.0.0\n', { mode: 0o755 });
    chmodSync(fakeNode, 0o755);

    const result = await runCapture(
      'bash',
      [
        'scripts/install.sh',
        '--prefix',
        prefix,
        '--hub',
        `http://127.0.0.1:${port}`,
        '--no-service',
        '--no-node',
      ],
      {
        ...process.env,
        HOME: home,
        SHELL: '/bin/bash',
        PATH: `${join(prefix, 'bin')}:${process.env.PATH ?? ''}`,
      },
    );
    expect(result.code).toBe(0);
    const launcher = join(prefix, 'bin/skein');
    expect(lstatSync(launcher).isSymbolicLink()).toBe(false);
    const content = readFileSync(launcher, 'utf8');
    expect(content).toContain(`exec "${fakeNode}"`);
    expect(content).toContain('lib/skein/9.9.9/skein');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 20000);

  it('replaces a symlink launcher safely when switching to a node wrapper', async () => {
    const body = '#!/bin/sh\necho installed\n';
    const hubBody = '#!/bin/sh\necho hub\n';
    const hash = createHash('sha256').update(body).digest('hex');
    const hubHash = createHash('sha256').update(hubBody).digest('hex');
    const server = createServer((req, res) => {
      const url = (req.url ?? '').split('?')[0];
      if (url === '/dl/version') return res.end('9.9.9');
      if (url === '/dl/skein') return res.end(body);
      if (url === '/dl/skein.sha256') return res.end(`${hash}  skein\n`);
      if (url === '/dl/skein-hub') return res.end(hubBody);
      if (url === '/dl/skein-hub.sha256') return res.end(`${hubHash}  skein-hub\n`);
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const basePath = process.env.PATH ?? '';
    const run = (path: string) =>
      runCapture(
        'bash',
        [
          'scripts/install.sh',
          '--prefix',
          prefix,
          '--hub',
          `http://127.0.0.1:${port}`,
          '--no-service',
          '--no-node',
        ],
        { ...process.env, HOME: home, SHELL: '/bin/bash', PATH: path },
      );

    expect((await run(basePath)).code).toBe(0);
    const launcher = join(prefix, 'bin/skein');
    expect(lstatSync(launcher).isSymbolicLink()).toBe(true);

    const fakeNode = join(prefix, 'bin/node');
    writeFileSync(fakeNode, '#!/bin/sh\necho v22.0.0\n', { mode: 0o755 });
    chmodSync(fakeNode, 0o755);

    expect((await run(`${join(prefix, 'bin')}:${basePath}`)).code).toBe(0);
    expect(lstatSync(launcher).isSymbolicLink()).toBe(false);
    expect(readFileSync(launcher, 'utf8')).toContain(`exec "${fakeNode}"`);
    expect(readFileSync(join(prefix, 'lib/skein/9.9.9/skein'), 'utf8')).toBe(body);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 20000);

  it('allows --no-node on 32-bit ARM when node is already present', async () => {
    const body = '#!/bin/sh\necho installed\n';
    const hubBody = '#!/bin/sh\necho hub\n';
    const hash = createHash('sha256').update(body).digest('hex');
    const hubHash = createHash('sha256').update(hubBody).digest('hex');
    const server = createServer((req, res) => {
      const url = (req.url ?? '').split('?')[0];
      if (url === '/dl/version') return res.end('9.9.9');
      if (url === '/dl/skein') return res.end(body);
      if (url === '/dl/skein.sha256') return res.end(`${hash}  skein\n`);
      if (url === '/dl/skein-hub') return res.end(hubBody);
      if (url === '/dl/skein-hub.sha256') return res.end(`${hubHash}  skein-hub\n`);
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    mkdirSync(join(prefix, 'bin'), { recursive: true });
    const fakeNode = join(prefix, 'bin/node');
    writeFileSync(fakeNode, '#!/bin/sh\necho v22.0.0\n', { mode: 0o755 });
    chmodSync(fakeNode, 0o755);
    const result = await runCapture(
      'bash',
      [
        'scripts/install.sh',
        '--prefix',
        prefix,
        '--hub',
        `http://127.0.0.1:${port}`,
        '--no-service',
        '--no-node',
      ],
      {
        ...process.env,
        HOME: home,
        SHELL: '/bin/bash',
        PATH: `${join(prefix, 'bin')}:${process.env.PATH ?? ''}`,
        SKEIN_UNAME_S: 'Linux',
        SKEIN_UNAME_M: 'armv7l',
      },
    );
    expect(result.code).toBe(0);
    expect(readFileSync(join(prefix, 'bin/skein'), 'utf8')).toContain(`exec "${fakeNode}"`);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 20000);

  it('rejects an unsupported OS', async () => {
    const result = await runCapture(
      'bash',
      ['scripts/install.sh', '--hub', 'http://127.0.0.1:1', '--no-service', '--no-node'],
      { ...process.env, SKEIN_UNAME_S: 'FreeBSD', SKEIN_UNAME_M: 'x86_64' },
    );
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('unsupported OS');
  }, 20000);

  it('writes shell PATH entries even when the prefix is already on PATH', async () => {
    const releaseDir = mkdtempSync(join(tmpdir(), 'release-'));
    writeFileSync(join(releaseDir, 'skein'), '#!/bin/sh\necho installed\n', { mode: 0o755 });
    writeFileSync(join(releaseDir, 'skein-hub'), '#!/bin/sh\necho hub\n', { mode: 0o755 });
    writeFileSync(join(releaseDir, 'install.sh'), readFileSync('scripts/install.sh', 'utf8'));
    const app = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      releaseDir,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const result = await runCapture(
      'bash',
      [
        join(releaseDir, 'install.sh'),
        '--prefix',
        prefix,
        '--hub',
        `http://127.0.0.1:${port}`,
        '--no-service',
      ],
      {
        ...process.env,
        HOME: home,
        SHELL: '/bin/bash',
        PATH: `${join(prefix, 'bin')}:${process.env.PATH ?? ''}`,
      },
    );
    expect(result.code).toBe(0);
    const marker = '# Added by Skein installer';
    expect(readFileSync(join(home, '.profile'), 'utf8')).toContain(marker);
    expect(readFileSync(join(home, '.bashrc'), 'utf8')).toContain(marker);
    await app.close();
  }, 20000);

  it('starts login and installs the service automatically after install', async () => {
    const releaseDir = mkdtempSync(join(tmpdir(), 'release-'));
    writeFileSync(
      join(releaseDir, 'skein'),
      `#!/bin/sh
echo "$@" >> "$HOME/agent-calls"
if [ "$1" = login ]; then
  mkdir -p "$HOME/.config/skein"
  printf '{"hostId":"test"}\\n' > "$HOME/.config/skein/config.json"
fi
exit 0
`,
      { mode: 0o755 },
    );
    writeFileSync(join(releaseDir, 'skein-hub'), '#!/bin/sh\necho hub\n', { mode: 0o755 });
    writeFileSync(join(releaseDir, 'install.sh'), readFileSync('scripts/install.sh', 'utf8'));
    const app = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      releaseDir,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const result = await runCapture(
      'bash',
      [
        join(releaseDir, 'install.sh'),
        '--prefix',
        prefix,
        '--hub',
        `http://127.0.0.1:${port}`,
        '--no-path',
      ],
      { ...process.env, HOME: home, SHELL: '/bin/bash' },
    );
    expect(result.code).toBe(0);
    const calls = readFileSync(join(home, 'agent-calls'), 'utf8');
    expect(calls).toContain('login');
    expect(calls).toContain('install-service');
    await app.close();
  }, 20000);
});
