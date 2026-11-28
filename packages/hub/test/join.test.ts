import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode, hashToken } from '../src/services/tokens.js';
import { generateHostKeypair } from '@skein/shared';

async function setup() {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db');
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath,
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'admin@example.com',
    adminPassword: 'hunter2hunter2',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  return { app, code, tenantId: tenant.id };
}

const joinPayload = (code: string) => {
  const { publicKey } = generateHostKeypair();
  return { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey };
};

describe('join', () => {
  it('joins a host, returns a token once, stores only its hash', async () => {
    const { app, code } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/v1/join', payload: joinPayload(code) });
    expect(res.statusCode).toBe(200);
    const { hostId, token } = res.json();
    const row = app.sqlite.prepare('SELECT token_hash FROM hosts WHERE id = ?').get(hostId) as {
      token_hash: string;
    };
    expect(row.token_hash).toBe(hashToken(token));
    expect(row.token_hash).not.toBe(token);
    await app.close();
  });

  it('rejects a reused code', async () => {
    const { app, code } = await setup();
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/join', payload: joinPayload(code) })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/join', payload: joinPayload(code) })).statusCode,
    ).toBe(410);
    await app.close();
  });

  it('rejects an expired code', async () => {
    const { app, tenantId } = await setup();
    const { code } = createJoinCode(app.sqlite, {
      tenantId,
      createdBy: 'admin',
      ttlMs: -1000,
    });
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/join', payload: joinPayload(code) }))
        .statusCode,
    ).toBe(410);
    await app.close();
  });

  it('rejects duplicate names and malformed pubkeys', async () => {
    const { app, code } = await setup();
    await app.inject({ method: 'POST', url: '/api/v1/join', payload: joinPayload(code) });
    const tenantId = (
      app.sqlite.prepare('SELECT tenant_id FROM hosts LIMIT 1').get() as { tenant_id: string }
    ).tenant_id;
    const { code: code2 } = createJoinCode(app.sqlite, { tenantId, createdBy: 'admin' });
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/join', payload: joinPayload(code2) })).statusCode,
    ).toBe(409);
    const { code: code3 } = createJoinCode(app.sqlite, { tenantId, createdBy: 'admin' });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/join',
          payload: { ...joinPayload(code3), pubkey: 'short' },
        })
      ).statusCode,
    ).toBe(400);
    await app.close();
  });
});
