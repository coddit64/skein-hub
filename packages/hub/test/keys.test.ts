import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, hostFingerprint, sealToHost } from '@skein/shared';
import { applyKeyReport } from '../src/services/keys.js';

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
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  const cookie = login.headers['set-cookie'] as string;
  const sealedBlob = sealToHost(publicKey, 'sk-or-supersecret');
  const fingerprint = hostFingerprint(publicKey);
  return { app, hostId, cookie, publicKey, fingerprint, sealedBlob };
}

describe('provider keys', () => {
  it('stores only ciphertext and enqueues a grant', async () => {
    const { app, hostId, cookie, fingerprint, sealedBlob } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: {
        provider: 'openrouter',
        label: 'main',
        fingerprint: 'deadbeef-1234',
        grants: [{ hostId, sealedBlob }],
        confirmedFingerprints: { [hostId]: fingerprint },
      },
    });
    expect(res.statusCode).toBe(200);

    const dump = app.sqlite.prepare('SELECT sealed_blob FROM key_grants').all() as {
      sealed_blob: string;
    }[];
    expect(Buffer.from(dump[0].sealed_blob).toString('utf8')).not.toContain('supersecret');

    const out = app.sqlite.prepare("SELECT payload FROM outbox WHERE type='key.grant'").get() as {
      payload: string;
    };
    expect(out.payload).toContain('"provider":"openrouter"');
    expect(out.payload).not.toContain('supersecret');

    const host = app.sqlite
      .prepare('SELECT pubkey_verified_at FROM hosts WHERE id = ?')
      .get(hostId) as { pubkey_verified_at: string | null };
    expect(host.pubkey_verified_at).not.toBeNull();
    await app.close();
  });

  it('rejects an unconfirmed host fingerprint', async () => {
    const { app, hostId, cookie, sealedBlob } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: {
        provider: 'openrouter',
        label: 'main',
        fingerprint: 'f',
        grants: [{ hostId, sealedBlob }],
        confirmedFingerprints: { [hostId]: '0'.repeat(16) },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(
      (app.sqlite.prepare('SELECT COUNT(*) c FROM provider_keys').get() as { c: number }).c,
    ).toBe(0);
    await app.close();
  });

  it('keeps a revoked grant revoked when a late report arrives', async () => {
    const { app, hostId, cookie, fingerprint, sealedBlob } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: {
        provider: 'openrouter',
        label: 'a',
        fingerprint: 'f1',
        grants: [{ hostId, sealedBlob }],
        confirmedFingerprints: { [hostId]: fingerprint },
      },
    });
    const keyId = created.json().keyId as string;
    await app.inject({
      method: 'DELETE',
      url: `/api/v1/provider-keys/${keyId}/grants/${hostId}`,
      headers: { cookie },
    });
    applyKeyReport(app.sqlite, hostId, {
      keyId,
      results: [{ status: 'applied' }],
    });
    const row = app.sqlite
      .prepare('SELECT state FROM key_grants WHERE key_id = ? AND host_id = ?')
      .get(keyId, hostId) as { state: string };
    expect(row.state).toBe('revoked');
    await app.close();
  });

  it('rejects a plaintext key field and supersedes on rotation', async () => {
    const { app, hostId, cookie, fingerprint, sealedBlob } = await setup();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: {
        provider: 'openrouter',
        label: 'x',
        fingerprint: 'f',
        key: 'sk-or-plain',
        grants: [],
      },
    });
    expect(bad.statusCode).toBe(400);

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: {
        provider: 'openrouter',
        label: 'a',
        fingerprint: 'f1',
        grants: [{ hostId, sealedBlob }],
        confirmedFingerprints: { [hostId]: fingerprint },
      },
    });
    const keyId = first.json().keyId;

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/provider-keys',
      headers: { cookie },
      payload: {
        provider: 'openrouter',
        label: 'b',
        fingerprint: 'f2',
        grants: [{ hostId, sealedBlob }],
        confirmedFingerprints: { [hostId]: fingerprint },
      },
    });
    expect(second.statusCode).toBe(200);

    const states = app.sqlite
      .prepare('SELECT state FROM key_grants WHERE host_id = ? AND key_id = ?')
      .all(hostId, keyId) as { state: string }[];
    expect(states[0].state).toBe('superseded');
    await app.close();
  });
});
