import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createControlPlane } from '../src/ops/controlPlane.js';
import { openDb } from '../src/db/client.js';
import { licenseStatus } from '../src/services/license.js';
import { licensePayload, verifyLicense } from '../src/services/license.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicSpki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function license(overrides: { expiresAt?: string; seats?: number } = {}) {
  const claims = {
    tenantId: 'tenant-1',
    seats: overrides.seats ?? 5,
    expiresAt: overrides.expiresAt ?? '2030-01-01T00:00:00.000Z',
  };
  const signature = sign(null, licensePayload(claims), privateKey).toString('base64');
  return JSON.stringify({ ...claims, signature });
}

describe('license', () => {
  it('verifies, rejects tampering, and reports expiry', () => {
    expect(verifyLicense(license(), publicSpki)).toMatchObject({ ok: true });

    const tampered = JSON.parse(license());
    tampered.seats = 500;
    expect(verifyLicense(JSON.stringify(tampered), publicSpki).ok).toBe(false);

    expect(verifyLicense(license({ expiresAt: '2020-01-01T00:00:00.000Z' }), publicSpki)).toMatchObject({
      ok: true,
    });
  });
});

describe('license status', () => {
  it('reports expiry and the 30-day grace', () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db');
    const { sqlite } = openDb(dbPath);
    sqlite.prepare("INSERT INTO tenants (id, name, created_at) VALUES ('tenant-1', 'x', 'now')").run();
    sqlite
      .prepare("INSERT INTO settings (tenant_id, key, value) VALUES ('tenant-1', 'license', ?)")
      .run(JSON.stringify(license({ expiresAt: '2026-01-01T00:00:00.000Z' })));

    const expired = licenseStatus(sqlite, 'tenant-1', new Date('2026-01-10T00:00:00.000Z'), publicSpki);
    expect(expired).toMatchObject({ present: true, valid: false, grace: true });
    const longExpired = licenseStatus(sqlite, 'tenant-1', new Date('2026-03-01T00:00:00.000Z'), publicSpki);
    expect(longExpired.grace).toBe(false);
    sqlite.close();
  });
});

describe('control plane', () => {
  it('is disabled without a URL and sends only allowed fields', async () => {
    expect(createControlPlane({} as NodeJS.ProcessEnv)).toBeNull();

    const calls: { url: string; body: unknown }[] = [];
    const client = createControlPlane(
      { SKEIN_CONTROL_PLANE_URL: 'https://cp.example.com' } as NodeJS.ProcessEnv,
      (async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
        return Response.json({ ok: true });
      }) as unknown as typeof fetch,
    )!;
    await client.register({ instanceId: 'i1', version: '0.1.0' });
    await client.heartbeat({ seats: 5, hosts: 3 });
    expect(calls[0].body).toEqual({ instanceId: 'i1', version: '0.1.0' });
    expect(calls[1].body).toEqual({ seats: 5, hosts: 3 });
  });
});
