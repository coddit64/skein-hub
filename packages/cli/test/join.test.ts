import { describe, it, expect } from 'vitest';
import { mkdtempSync, statSync, existsSync, readFileSync } from 'node:fs';
import { hostFingerprint } from '@skein/shared';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';
import { buildApp } from '@skein/hub/src/app.js';
import { createJoinCode } from '@skein/hub/src/services/tokens.js';
import { runJoin } from '../src/commands/join.js';
import { runStatus } from '../src/commands/status.js';
import { resolveConfigPath } from '../src/config.js';

async function hub() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: pjoin(mkdtempSync(pjoin(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@example.com',
    adminPassword: 'password123',
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const port = (app.server.address() as { port: number }).port;
  return { app, code, hubUrl: `http://127.0.0.1:${port}` };
}

describe('skein join', () => {
  it('joins, writes a 0600 config, and reports status', async () => {
    const { app, code, hubUrl } = await hub();
    const homeDir = mkdtempSync(pjoin(tmpdir(), 'home-'));
    const { hostId } = await runJoin({ hubUrl, code, name: 'server1', homeDir });
    const path = resolveConfigPath({ HOME: homeDir, XDG_CONFIG_HOME: undefined } as NodeJS.ProcessEnv);
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(path, 'utf8')) as { publicKey: string };
    const status = await runStatus({ homeDir });
    expect(status).toContain('server1');
    expect(status).toContain(hostFingerprint(saved.publicKey));
    expect(hostId).toBeTruthy();
    await app.close();
  });

  it('fails cleanly on a bad code without writing config', async () => {
    const { app, hubUrl } = await hub();
    const homeDir = mkdtempSync(pjoin(tmpdir(), 'home-'));
    await expect(runJoin({ hubUrl, code: 'BADCODE1', name: 'x', homeDir })).rejects.toThrow(/join/i);
    expect(existsSync(resolveConfigPath({ HOME: homeDir } as NodeJS.ProcessEnv))).toBe(false);
    await app.close();
  });
});
