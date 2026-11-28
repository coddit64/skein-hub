import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '@skein/hub/src/app.js';
import { createJoinCode } from '@skein/hub/src/services/tokens.js';
import { createTenantWithAdmin } from '@skein/hub/src/services/bootstrap.js';
import { backupDb, restoreDb } from '@skein/hub/src/ops/backup.js';
import { openDb } from '@skein/hub/src/db/client.js';
import { generateHostKeypair } from '@skein/shared';

describe('release end-to-end', () => {
  it('backs up and restores a live hub database with tenant data', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db');
    const app = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath,
      sessionSecret: 'x'.repeat(32),
      adminEmail: 'a@e.com',
      adminPassword: 'password123',
    });
    const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
    const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
    const { publicKey } = generateHostKeypair();
    await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
    });
    await createTenantWithAdmin(app.sqlite, 'acme', 'b@e.com', 'password123');
    await app.close();

    const out = `${dbPath}.backup`;
    await backupDb(dbPath, out);

    const restoredPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 'restored.db');
    restoreDb(out, restoredPath);
    const restored = openDb(restoredPath).sqlite;
    expect((restored.prepare('SELECT COUNT(*) c FROM hosts').get() as { c: number }).c).toBe(1);
    expect((restored.prepare('SELECT COUNT(*) c FROM tenants').get() as { c: number }).c).toBe(2);
    restored.close();
  });
});
