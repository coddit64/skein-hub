import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair } from '@skein/shared';
import { tickSchedules } from '../src/services/schedules.js';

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
      payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
    })
  ).json().hostId as string;
  app.sqlite.prepare("UPDATE hosts SET max_policy = 'full' WHERE id = ?").run(hostId);
  app.sqlite.prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)').run('p1', hostId, 'app', '/srv/app', 'now');
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password12345' },
  });
  return { app, hostId, cookie: login.headers['set-cookie'] as string };
}

describe('schedules', () => {
  it('runs interval schedules and webhook triggers', async () => {
    const { app, hostId, cookie } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      headers: { cookie },
      payload: {
        hostId,
        agent: 'pi',
        name: 'nightly',
        path: '/srv/app',
        prompt: 'nightly audit',
        policy: 'full',
        kind: 'interval',
        intervalSeconds: 60,
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json().id as string;
    app.sqlite.prepare('UPDATE schedules SET next_run_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', id);
    expect(tickSchedules(app.sqlite, new Date('2026-01-01T00:00:00Z'))).toBe(1);
    expect(app.sqlite.prepare('SELECT COUNT(*) c FROM tasks WHERE host_id = ?').get(hostId)).toEqual({ c: 1 });

    const hook = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      headers: { cookie },
      payload: {
        hostId,
        agent: 'pi',
        name: 'hook',
        prompt: 'from hook',
        policy: 'full',
        kind: 'webhook',
      },
    });
    const hookId = hook.json().id as string;
    const token = hook.json().token as string;
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/hooks/${hookId}` })).statusCode,
    ).toBe(401);
    const run = await app.inject({
      method: 'POST',
      url: `/api/v1/hooks/${hookId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(run.statusCode).toBe(200);
    expect(run.json().taskId).toBeTruthy();
    await app.close();
  });
});
