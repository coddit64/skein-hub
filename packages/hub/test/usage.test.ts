import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair } from '@skein/shared';
import { createTask } from '../src/services/tasks.js';

describe('usage summary', () => {
  it('aggregates reported usage events', async () => {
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
    app.sqlite
      .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('p1', hostId, 'app', '/srv/app', 'now');
    const task = createTask(app.sqlite, {
      tenantId: tenant.id,
      hostId,
      agent: 'claude',
      projectId: 'p1',
      path: '/srv/app',
      prompt: 'x',
      model: null,
      policy: 'workspace',
      origin: 'human',
      createdBy: 'admin',
    });
    app.sqlite
      .prepare('INSERT INTO task_events (task_id, seq, type, payload, at) VALUES (?, ?, ?, ?, ?)')
      .run(task.taskId, 1, 'usage', JSON.stringify({ inputTokens: 100, outputTokens: 20, costUsd: 0.01 }), new Date().toISOString());
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password: 'password12345' },
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/usage/summary',
      headers: { cookie: login.headers['set-cookie'] as string },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().totals).toMatchObject({ costUsd: 0.01, inputTokens: 100, outputTokens: 20 });
    expect(res.json().reported).toBe(1);
    await app.close();
  });
});
