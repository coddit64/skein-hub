import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';
import { resolveCwd } from '../src/services/tasks.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId } = joined.json();
  app.sqlite
    .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), hostId, 'app', '/srv/app', new Date().toISOString());
  return { app, hostId, tenantId: tenant.id };
}

describe('task cwd resolution', () => {
  it('rejects paths that escape a project root', async () => {
    const { app, hostId } = await setup();
    expect(resolveCwd(app.sqlite, hostId, null, '/srv/app/../etc')).toEqual({
      cwd: null,
      error: 'outside project roots',
    });
    expect(resolveCwd(app.sqlite, hostId, null, 'relative/path')).toEqual({
      cwd: null,
      error: 'path must be absolute',
    });
    expect(resolveCwd(app.sqlite, hostId, null, '/srv/app/sub')).toEqual({
      cwd: '/srv/app/sub',
    });
    await app.close();
  });
});
