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
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-mcp-')), 't.db'),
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

describe('MCP management', () => {
  it('creates, applies, reports, lists and deletes a server', async () => {
    const { app, one, two, cookie } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp-servers',
      headers: { cookie },
      payload: {
        name: 'echo',
        transport: 'stdio',
        command: 'node',
        args: ['/usr/local/bin/echo-mcp.mjs'],
        description: 'echo server',
        targets: [
          { hostId: one.hostId, agent: 'claude' },
          { hostId: one.hostId, agent: 'pi' },
          { hostId: two.hostId, agent: 'opencode' },
        ],
        sealedConfigs: [
          { hostId: one.hostId, sealedBlob: 'sealed-one' },
          { hostId: two.hostId, sealedBlob: 'sealed-two' },
        ],
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const outbox = app.sqlite
      .prepare("SELECT host_id, payload FROM outbox WHERE type = 'mcp.apply' ORDER BY host_id")
      .all() as { host_id: string; payload: string }[];
    expect(outbox).toHaveLength(2);
    expect(JSON.parse(outbox[0].payload).servers[0]).toMatchObject({
      id,
      command: 'node',
      sealedConfig: 'sealed-one',
      agents: ['claude', 'pi'],
    });

    const report = await app.inject({
      method: 'POST',
      url: '/api/v1/host/mcp/report',
      headers: { authorization: `Bearer ${one.token}` },
      payload: {
        results: [
          { serverId: id, agent: 'claude', status: 'applied' },
          { serverId: id, agent: 'pi', status: 'applied' },
        ],
      },
    });
    expect(report.statusCode).toBe(200);

    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/mcp-servers',
      headers: { cookie },
    });
    expect(list.json().servers[0]).toMatchObject({
      name: 'echo',
      transport: 'stdio',
      assignments: expect.arrayContaining([
        expect.objectContaining({ hostId: one.hostId, agent: 'claude', state: 'applied' }),
      ]),
    });

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/mcp-servers/${id}`,
      headers: { cookie },
    });
    expect(removed.statusCode).toBe(200);
    const clears = app.sqlite
      .prepare("SELECT payload FROM outbox WHERE type = 'mcp.apply' ORDER BY created_at DESC LIMIT 2")
      .all() as { payload: string }[];
    expect(clears.some((row) => JSON.parse(row.payload).servers.length === 0)).toBe(true);
    await app.close();
  });
});

describe('MCP without secrets', () => {
  it('creates and assigns a server with no env or headers', async () => {
    const { app, one, two, cookie } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp-servers',
      headers: { cookie },
      payload: {
        name: 'context7',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@upstash/context7-mcp@4.7.3'],
        targets: [{ hostId: one.hostId, agent: 'pi' }],
        sealedConfigs: [],
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const outbox = app.sqlite
      .prepare(
        "SELECT payload FROM outbox WHERE host_id = ? AND type = 'mcp.apply' ORDER BY created_at DESC LIMIT 1",
      )
      .get(one.hostId) as { payload: string };
    expect(JSON.parse(outbox.payload).servers[0]).toMatchObject({
      name: 'context7',
      sealedConfig: null,
      agents: ['pi'],
    });

    const assigned = await app.inject({
      method: 'PUT',
      url: `/api/v1/mcp-servers/${id}/assignments`,
      headers: { cookie },
      payload: { targets: [{ hostId: two.hostId, agent: 'pi' }] },
    });
    expect(assigned.statusCode).toBe(200);
    await app.close();
  });
});

describe('MCP v2 operations', () => {
  it('gates management to admins and supports edit, rotate, assign and check', async () => {
    const { app, one, two, cookie } = await setup();
    app.sqlite.prepare("UPDATE users SET platform_admin = 0, tenant_admin = 0 WHERE email = 'a@e.com'").run();
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/mcp-servers',
      headers: { cookie },
    });
    expect(denied.statusCode).toBe(403);
    app.sqlite.prepare("UPDATE users SET platform_admin = 1, tenant_admin = 1 WHERE email = 'a@e.com'").run();

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp-servers',
      headers: { cookie },
      payload: {
        name: 'edit-me',
        transport: 'stdio',
        command: 'node',
        args: ['/tmp/a.mjs'],
        targets: [{ hostId: one.hostId, agent: 'claude' }],
        sealedConfigs: [{ hostId: one.hostId, sealedBlob: 'sealed-one' }],
      },
    });
    const id = created.json().id as string;

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/mcp-servers/${id}`,
      headers: { cookie },
      payload: { name: 'renamed', enabled: false, description: 'updated' },
    });
    expect(patched.statusCode).toBe(200);

    const rotated = await app.inject({
      method: 'PUT',
      url: `/api/v1/mcp-servers/${id}/secrets`,
      headers: { cookie },
      payload: { sealedConfigs: [{ hostId: one.hostId, sealedBlob: 'rotated' }] },
    });
    expect(rotated.statusCode).toBe(200);

    const assigned = await app.inject({
      method: 'PUT',
      url: `/api/v1/mcp-servers/${id}/assignments`,
      headers: { cookie },
      payload: {
        targets: [{ hostId: two.hostId, agent: 'pi' }],
        sealedConfigs: [{ hostId: two.hostId, sealedBlob: 'sealed-two' }],
      },
    });
    expect(assigned.statusCode).toBe(200);

    const checked = await app.inject({
      method: 'POST',
      url: `/api/v1/mcp-servers/${id}/check`,
      headers: { cookie },
    });
    expect(checked.statusCode).toBe(200);
    expect(
      app.sqlite.prepare("SELECT COUNT(*) c FROM outbox WHERE type = 'mcp.check'").get(),
    ).toEqual({ c: 1 });

    const catalog = await app.inject({
      method: 'GET',
      url: '/api/v1/mcp-catalog',
      headers: { cookie },
    });
    expect(catalog.json().entries.length).toBeGreaterThanOrEqual(10);
    expect(catalog.json().entries[0]).toHaveProperty('source');
    expect(catalog.json().entries[0].args.length).toBeGreaterThan(0);
    await app.close();
  });
});
