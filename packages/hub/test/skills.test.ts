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
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-skills-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const joinHost = async (name: string) => {
    const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
    const { publicKey } = generateHostKeypair();
    return (
      await app.inject({
        method: 'POST',
        url: '/api/v1/join',
        payload: { code, name, hostname: name, os: 'linux', arch: 'x64', pubkey: publicKey },
      })
    ).json() as { hostId: string; token: string };
  };
  const one = await joinHost('server1');
  const two = await joinHost('server2');
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return { app, one, two, cookie: login.headers['set-cookie'] as string };
}

describe('skills', () => {
  it('creates, applies, reports and deletes a skill', async () => {
    const { app, one, two, cookie } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/skills',
      headers: { cookie },
      payload: {
        name: 'release-review',
        description: 'Review a release',
        body: 'Review the release diff and report risks.',
        files: [{ path: 'checklist.md', content: '- tests\\n- changelog\\n' }],
        targets: [
          { hostId: one.hostId, agent: 'claude' },
          { hostId: two.hostId, agent: 'pi' },
        ],
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const outbox = app.sqlite
      .prepare("SELECT host_id, payload FROM outbox WHERE type = 'skill.apply' ORDER BY host_id")
      .all() as { host_id: string; payload: string }[];
    expect(outbox).toHaveLength(2);
    expect(JSON.parse(outbox[0].payload).skills[0]).toMatchObject({
      id,
      name: 'release-review',
      files: [{ path: 'checklist.md' }],
      agents: ['claude'],
    });

    const report = await app.inject({
      method: 'POST',
      url: '/api/v1/host/skills/report',
      headers: { authorization: `Bearer ${one.token}` },
      payload: { results: [{ skillId: id, agent: 'claude', status: 'applied' }] },
    });
    expect(report.statusCode).toBe(200);
    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/skills',
      headers: { cookie },
    });
    expect(list.json().skills[0]).toMatchObject({
      name: 'release-review',
      assignments: expect.arrayContaining([
        expect.objectContaining({ hostId: one.hostId, agent: 'claude', state: 'applied' }),
      ]),
    });

    const disabled = await app.inject({
      method: 'PATCH',
      url: `/api/v1/skills/${id}`,
      headers: { cookie },
      payload: { enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(
      JSON.parse(
        (
          app.sqlite
            .prepare("SELECT payload FROM outbox WHERE type = 'skill.apply' ORDER BY created_at DESC LIMIT 1")
            .get() as { payload: string }
        ).payload,
      ).skills,
    ).toHaveLength(0);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/skills/${id}`,
      headers: { cookie },
    });
    expect(removed.statusCode).toBe(200);
    await app.close();
  });

  it('rejects unsafe file paths and non-admin access', async () => {
    const { app, one, cookie } = await setup();
    const unsafe = await app.inject({
      method: 'POST',
      url: '/api/v1/skills',
      headers: { cookie },
      payload: {
        name: 'unsafe',
        description: 'unsafe',
        body: 'x',
        files: [{ path: '../escape.md', content: 'x' }],
        targets: [{ hostId: one.hostId, agent: 'claude' }],
      },
    });
    expect(unsafe.statusCode).toBe(400);
    app.sqlite.prepare("UPDATE users SET platform_admin = 0, tenant_admin = 0 WHERE email = 'a@e.com'").run();
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/skills',
      headers: { cookie },
    });
    expect(denied.statusCode).toBe(403);
    await app.close();
  });

  it('serves a paginated-capable catalog and installs an entry', async () => {
    const { app, one, cookie } = await setup();
    const catalog = await app.inject({
      method: 'GET',
      url: '/api/v1/skills/catalog',
      headers: { cookie },
    });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().entries.length).toBeGreaterThanOrEqual(30);
    expect(catalog.json().entries[0]).toMatchObject({
      license: expect.any(String),
      source: expect.any(String),
      fileCount: expect.any(Number),
    });
    expect(catalog.json().entries[0]).not.toHaveProperty('body');

    const entry = catalog.json().entries[0];
    const installed = await app.inject({
      method: 'POST',
      url: `/api/v1/skills/catalog/${entry.id}/install`,
      headers: { cookie },
      payload: { targets: [{ hostId: one.hostId, agent: 'claude' }] },
    });
    expect(installed.statusCode).toBe(201);
    expect(
      app.sqlite.prepare('SELECT COUNT(*) c FROM skill_files WHERE skill_id = ?').get(
        installed.json().id,
      ),
    ).toMatchObject({ c: entry.fileCount });
    await app.close();
  });
});
