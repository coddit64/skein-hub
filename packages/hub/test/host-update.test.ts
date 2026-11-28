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

function latestUpdate(app: Awaited<ReturnType<typeof setup>>['app'], hostId: string) {
  return app.sqlite
    .prepare(
      "SELECT payload FROM outbox WHERE host_id = ? AND type = 'host.update' ORDER BY id DESC LIMIT 1",
    )
    .get(hostId) as { payload: string } | undefined;
}

describe('host update request', () => {
  it('enqueues a host.update on the host ring and audits it', async () => {
    const { app, hostId, cookie } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/hosts/${hostId}/update`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ring: 'stable' });

    const row = latestUpdate(app, hostId);
    expect(row).toBeTruthy();
    expect(JSON.parse(row!.payload)).toEqual({ ring: 'stable', restart: true });

    const audit = app.sqlite
      .prepare("SELECT detail FROM audit_log WHERE action = 'host.update' AND target = ?")
      .get(hostId) as { detail: string };
    expect(JSON.parse(audit.detail)).toEqual({ ring: 'stable' });

    app.sqlite.prepare("UPDATE hosts SET update_ring = 'beta' WHERE id = ?").run(hostId);
    const beta = await app.inject({
      method: 'POST',
      url: `/api/v1/hosts/${hostId}/update`,
      headers: { cookie },
    });
    expect(beta.json()).toEqual({ ok: true, ring: 'beta' });
    expect(JSON.parse(latestUpdate(app, hostId)!.payload)).toEqual({
      ring: 'beta',
      restart: true,
    });
    await app.close();
  });

  it('rejects an unknown host', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hosts/nope/update',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});
