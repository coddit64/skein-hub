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
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  const cookie = login.headers['set-cookie'] as string;
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey } = generateHostKeypair();
  const joined = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  return { app, cookie, hostId: joined.json().hostId as string, token: joined.json().token as string };
}

describe('toolchains', () => {
  it('serves defaults, saves overrides, and exposes them to hosts', async () => {
    const { app, cookie, token } = await setup();
    const defaults = await app.inject({ method: 'GET', url: '/api/v1/toolchains', headers: { cookie } });
    expect(defaults.json().commands.claude).toContain('claude.ai/install.sh');
    expect(defaults.json().commands.pi).toContain('pi.dev/install.sh');

    const saved = await app.inject({
      method: 'PUT',
      url: '/api/v1/toolchains',
      headers: { cookie },
      payload: {
        commands: { pi: 'install-pi', claude: 'install-claude-default' },
        archCommands: { x64: { claude: 'install-claude-x64' } },
      },
    });
    expect(saved.json()).toMatchObject({
      commands: { pi: 'install-pi' },
      archCommands: { x64: { claude: 'install-claude-x64' } },
    });

    const host = await app.inject({
      method: 'GET',
      url: '/api/v1/host/toolchains',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(host.json().commands.pi).toBe('install-pi');

    await app.close();
  });

  it('queues an audited remote install for a configured agent only', async () => {
    const { app, cookie, hostId } = await setup();
    await app.inject({
      method: 'PUT',
      url: '/api/v1/toolchains',
      headers: { cookie },
      payload: {
        commands: { claude: 'install-claude-default' },
        archCommands: { x64: { claude: 'install-claude-x64' } },
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/hosts/${hostId}/agents/claude/install`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const row = app.sqlite
      .prepare("SELECT type, payload FROM outbox WHERE host_id = ? AND type = 'tool.install'")
      .get(hostId) as { type: string; payload: string };
    expect(JSON.parse(row.payload)).toMatchObject({ agent: 'claude', command: 'install-claude-x64' });
    expect(
      app.sqlite
        .prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'host.agent.install'")
        .get(),
    ).toEqual({ c: 1 });

    await app.inject({
      method: 'PUT',
      url: '/api/v1/toolchains',
      headers: { cookie },
      payload: { commands: { pi: '' } },
    });
    const pi = await app.inject({
      method: 'POST',
      url: `/api/v1/hosts/${hostId}/agents/pi/install`,
      headers: { cookie },
    });
    expect(pi.statusCode).toBe(400);
    await app.close();
  });
});
