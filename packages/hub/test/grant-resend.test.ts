import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';

describe('grant resend', () => {
  it('replays applied sealed grants when an agent is enabled', async () => {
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
        payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
      })
    ).json().hostId as string;
    const keyId = newId();
    app.sqlite
      .prepare(
        "INSERT INTO provider_keys (id, tenant_id, provider, label, fingerprint, created_by, created_at) VALUES (?, ?, 'openrouter', 'k', 'fp', 'admin', 'now')",
      )
      .run(keyId, tenant.id);
    app.sqlite
      .prepare(
        "INSERT INTO key_grants (key_id, host_id, sealed_blob, state, last_error, updated_at) VALUES (?, ?, 'sealed', 'applied', NULL, 'now')",
      )
      .run(keyId, hostId);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password: 'password12345' },
    });

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/hosts/${hostId}`,
      headers: { cookie: login.headers['set-cookie'] as string },
      payload: { agents: [{ id: 'claude', enabled: true, defaultModel: null }] },
    });

    const grant = app.sqlite
      .prepare(
        "SELECT COUNT(*) AS c FROM outbox WHERE host_id = ? AND type = 'key.grant' AND state = 'pending'",
      )
      .get(hostId) as { c: number };
    expect(grant.c).toBeGreaterThanOrEqual(1);
    await app.close();
  });
});
