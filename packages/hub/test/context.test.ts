import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';
import { buildDesiredState } from '../src/services/desiredState.js';
import { getPlaybook, setPlaybook } from '../src/services/context.js';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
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
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return { app, tenantId: tenant.id, hostId, cookie: login.headers['set-cookie'] as string };
}

describe('context playbook', () => {
  it('round-trips through the API and reaches the desired state', async () => {
    const { app, hostId, cookie } = await setup();
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/context',
      headers: { cookie },
      payload: { playbook: 'Prefer the GPU host for rendering.' },
    });
    expect(put.statusCode).toBe(200);
    const get = await app.inject({ method: 'GET', url: '/api/v1/context', headers: { cookie } });
    expect(get.json().playbook).toContain('GPU host');

    const desired = buildDesiredState(app.sqlite, hostId);
    expect(desired.playbook).toContain('GPU host');
    await app.close();
  });

  it('falls back to the default playbook', async () => {
    const { app, tenantId } = await setup();
    expect(getPlaybook(app.sqlite, tenantId)).toContain('Delegate only when');
    setPlaybook(app.sqlite, tenantId, 'custom', 'admin');
    expect(getPlaybook(app.sqlite, tenantId)).toBe('custom');
    await app.close();
  });
});
