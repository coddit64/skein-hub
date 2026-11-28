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
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey } = generateHostKeypair();
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId, token } = res.json();
  return { app, hostId, token };
}

const body = {
  agents: [
    {
      id: 'claude',
      enabled: true,
      defaultModel: { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' },
    },
  ],
  projects: [{ name: 'app', path: '/srv/app' }],
  defaultAgent: 'claude',
  defaultProject: 'app',
};

describe('host setup', () => {
  it('serves models and accepts the initial setup once', async () => {
    const { app, hostId, token } = await setup();
    const auth = { authorization: `Bearer ${token}` };

    const models = await app.inject({ method: 'GET', url: '/api/v1/host/models', headers: auth });
    expect(models.statusCode).toBe(200);
    expect(models.json().models.length).toBeGreaterThan(0);

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/host/setup',
      headers: auth,
      payload: body,
    });
    expect(first.statusCode).toBe(200);

    const agent = app.sqlite
      .prepare('SELECT enabled FROM host_agents WHERE host_id = ? AND agent = ?')
      .get(hostId, 'claude') as { enabled: number };
    expect(agent.enabled).toBe(1);
    const project = app.sqlite
      .prepare('SELECT path FROM projects WHERE host_id = ? AND name = ?')
      .get(hostId, 'app') as { path: string };
    expect(project.path).toBe('/srv/app');
    const host = app.sqlite
      .prepare('SELECT setup_completed_at, default_agent FROM hosts WHERE id = ?')
      .get(hostId) as { setup_completed_at: string | null; default_agent: string | null };
    expect(host.setup_completed_at).not.toBeNull();
    expect(host.default_agent).toBe('claude');

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/host/setup',
      headers: auth,
      payload: body,
    });
    expect(second.statusCode).toBe(409);
    await app.close();
  });
});
