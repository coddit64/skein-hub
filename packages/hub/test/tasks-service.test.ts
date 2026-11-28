import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair, newId } from '@skein/shared';
import {
  createTask,
  effectivePolicy,
  onTaskFinished,
} from '../src/services/tasks.js';

async function setupHost() {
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
  app.sqlite
    .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), hostId, 'app', '/srv/app', new Date().toISOString());
  return { app, tenantId: tenant.id, hostId };
}

describe('task service', () => {
  it('serializes tasks in one project and dispatches the next on finish', async () => {
    const { app, tenantId, hostId } = await setupHost();
    const base = {
      tenantId,
      hostId,
      agent: 'claude' as const,
      projectId: null,
      path: '/srv/app',
      prompt: 'do work',
      model: null,
      origin: 'human' as const,
      createdBy: 'admin',
    };

    const a = createTask(app.sqlite, { ...base, policy: 'workspace' });
    const b = createTask(app.sqlite, { ...base, policy: 'workspace' });
    expect(a.dispatched).toBe(true);
    expect(b.dispatched).toBe(false);
    expect(
      app.sqlite.prepare("SELECT COUNT(*) c FROM outbox WHERE type='task.run'").get(),
    ).toEqual({ c: 1 });

    onTaskFinished(app.sqlite, a.taskId, 'succeeded');
    expect(
      app.sqlite.prepare("SELECT COUNT(*) c FROM outbox WHERE type='task.run'").get(),
    ).toEqual({ c: 2 });
    const row = app.sqlite.prepare('SELECT state FROM tasks WHERE id = ?').get(b.taskId) as {
      state: string;
    };
    expect(row.state).toBe('dispatched');
    await app.close();
  });

  it('locks nested paths under one project root', async () => {
    const { app, tenantId, hostId } = await setupHost();
    const base = {
      tenantId,
      hostId,
      agent: 'claude' as const,
      projectId: null,
      prompt: 'work',
      model: null,
      policy: 'workspace' as const,
      origin: 'human' as const,
      createdBy: 'admin',
    };
    const a = createTask(app.sqlite, { ...base, path: '/srv/app' });
    const b = createTask(app.sqlite, { ...base, path: '/srv/app/sub' });
    expect(a.dispatched).toBe(true);
    expect(b.dispatched).toBe(false);
    await app.close();
  });

  it('never escalates policy above the host maximum', () => {
    expect(effectivePolicy('full', 'workspace')).toBe('workspace');
    expect(effectivePolicy('read_only', 'full')).toBe('read_only');
    expect(effectivePolicy('workspace', 'full', 'read_only')).toBe('read_only');
  });
});
