import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair } from '@skein/shared';

async function setup() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password12345',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password12345' },
  });
  return {
    app,
    hostId: joined.json().hostId as string,
    cookie: login.headers['set-cookie'] as string,
  };
}

describe('friendly host names', () => {
  it('sets, shows, and clears a display name without renaming the host', async () => {
    const { app, hostId, cookie } = await setup();
    const set = await app.inject({
      method: 'PATCH',
      url: `/api/v1/hosts/${hostId}`,
      headers: { cookie },
      payload: { friendlyName: '  thanos  ' },
    });
    expect(set.statusCode).toBe(200);

    const hosts = await app.inject({ method: 'GET', url: '/api/v1/hosts', headers: { cookie } });
    expect(hosts.json()[0]).toMatchObject({ name: 'server1', friendlyName: 'thanos' });
    const config = await app.inject({
      method: 'GET',
      url: `/api/v1/hosts/${hostId}/config`,
      headers: { cookie },
    });
    expect(config.json().host).toMatchObject({ name: 'server1', friendlyName: 'thanos' });

    const clear = await app.inject({
      method: 'PATCH',
      url: `/api/v1/hosts/${hostId}`,
      headers: { cookie },
      payload: { friendlyName: null },
    });
    expect(clear.statusCode).toBe(200);
    const cleared = await app.inject({ method: 'GET', url: '/api/v1/hosts', headers: { cookie } });
    expect(cleared.json()[0]).toMatchObject({ name: 'server1', friendlyName: null });
    await app.close();
  });

  it('exposes the reported Skein version on the list and detail routes', async () => {
    const { app, hostId, cookie } = await setup();
    app.sqlite
      .prepare("UPDATE hosts SET skein_version = '0.2.0' WHERE id = ?")
      .run(hostId);

    const hosts = await app.inject({ method: 'GET', url: '/api/v1/hosts', headers: { cookie } });
    expect(hosts.json()[0]).toMatchObject({ skeinVersion: '0.2.0' });

    const config = await app.inject({
      method: 'GET',
      url: `/api/v1/hosts/${hostId}/config`,
      headers: { cookie },
    });
    expect(config.json().host).toMatchObject({ skeinVersion: '0.2.0' });
    await app.close();
  });
});
