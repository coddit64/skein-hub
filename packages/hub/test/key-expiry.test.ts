import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, hostFingerprint } from '@skein/shared';
import { expireKeys } from '../src/services/keys.js';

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
  const hostId = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      payload: { code, name: 's1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
    })
  ).json().hostId as string;
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password12345' },
  });
  return {
    app,
    hostId,
    fingerprint: hostFingerprint(publicKey),
    cookie: login.headers['set-cookie'] as string,
  };
}

function body(hostId: string, fingerprint: string, expiresAt: string) {
  return {
    provider: 'openrouter',
    label: 'expiry',
    fingerprint: 'fp',
    grants: [{ hostId, sealedBlob: 'sealed' }],
    confirmedFingerprints: { [hostId]: fingerprint },
    expiresAt,
  };
}

describe('key expiry', () => {
  it('rejects a past expiry at creation', async () => {
    const { app, hostId, fingerprint, cookie } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: body(hostId, fingerprint, '2000-01-01T00:00:00.000Z'),
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('revokes grants when a key expires', async () => {
    const { app, hostId, fingerprint, cookie } = await setup();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: body(hostId, fingerprint, future),
    });
    expect(res.statusCode).toBe(200);
    const keyId = res.json().keyId as string;
    app.sqlite
      .prepare('UPDATE provider_keys SET expires_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', keyId);
    expect(expireKeys(app.sqlite)).toBe(1);
    expect(
      app.sqlite
        .prepare('SELECT state FROM key_grants WHERE key_id = ? AND host_id = ?')
        .get(keyId, hostId),
    ).toEqual({ state: 'revoked' });
    expect(
      app.sqlite
        .prepare("SELECT COUNT(*) c FROM outbox WHERE host_id = ? AND type = 'key.revoke'")
        .get(hostId),
    ).toEqual({ c: 1 });
    await app.close();
  });
});
