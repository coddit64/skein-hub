import { describe, it, expect } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '@skein/hub/src/app.js';
import { createJoinCode } from '@skein/hub/src/services/tokens.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
    child.on('close', (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(stderr || `exit ${code}`)),
    );
  });
}

describe('installed binary', () => {
  it('installs, joins, reports status, and installs the service', async () => {
    execFileSync(process.execPath, [join(ROOT, 'scripts/build.mjs')], {
      cwd: ROOT,
      stdio: 'pipe',
    });

    const app = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      adminEmail: 'a@e.com',
      adminPassword: 'password123',
      releaseDir: join(ROOT, 'dist'),
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const hubUrl = `http://127.0.0.1:${port}`;
    const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
    const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });

    const prefix = mkdtempSync(join(tmpdir(), 'prefix-'));
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const env = { ...process.env, HOME: home };

    const install = () =>
      run(
        'bash',
        [
          join(ROOT, 'dist/install.sh'),
          '--prefix',
          prefix,
          '--hub',
          hubUrl,
          '--no-service',
          '--no-login',
        ],
        env,
      );

    try {
      await install();
      const bin = join(prefix, 'bin/skein');
      expect(existsSync(bin)).toBe(true);

      await run(bin, ['join', '--hub', hubUrl, '--code', code, '--name', 'server1'], env);
      const cfg = JSON.parse(readFileSync(join(home, '.config/skein/config.json'), 'utf8')) as {
        hostId: string;
      };
      expect(cfg.hostId).toBeTruthy();
      expect(await run(bin, ['status'], env)).toContain('server1');

      execFileSync(bin, ['install-service', '--no-start'], { env });
      expect(readdirSync(join(home, '.config/systemd/user'))).toContain('skein-daemon.service');

      await install();
    } finally {
      await app.close();
    }
  }, 20000);
});
