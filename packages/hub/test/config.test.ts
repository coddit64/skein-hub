import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { loadHubConfig } from '../src/config.js';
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
  const r = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId } = r.json();
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return { app, hostId, cookie: login.headers['set-cookie'] as string };
}

describe('host settings', () => {
  it('validates and enqueues the full desired state', async () => {
    const { app, hostId, cookie } = await setup();
    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/hosts/${hostId}`,
      headers: { cookie },
      payload: {
        agents: [
          {
            id: 'claude',
            enabled: true,
            defaultModel: { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' },
          },
        ],
        maxPolicy: 'workspace',
        delegationPolicy: 'auto',
        labels: { role: 'frontend' },
      },
    });
    expect(patch.statusCode).toBe(200);

    const rows = app.sqlite.prepare("SELECT payload FROM outbox WHERE type='config.apply'").all() as {
      payload: string;
    }[];
    expect(rows).toHaveLength(1);
    const desired = JSON.parse(rows[0].payload);
    expect(desired.agents[0].id).toBe('claude');
    expect(desired.labels.role).toBe('frontend');
    await app.close();
  });

  it('rejects bad policies and non-absolute project paths', async () => {
    const { app, hostId, cookie } = await setup();
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/v1/hosts/${hostId}`,
          headers: { cookie },
          payload: { maxPolicy: 'root' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/hosts/${hostId}/projects`,
          headers: { cookie },
          payload: { name: 'app', path: 'relative/path' },
        })
      ).statusCode,
    ).toBe(400);
    await app.close();
  });

  it('applies config.report observed facts', async () => {
    const { app, hostId } = await setup();
    const { applyInbound } = await import('../src/ws/handler.js');
    const { makeEnvelope } = await import('@skein/shared');
    await applyInbound(
      app,
      hostId,
      makeEnvelope(
        'config.report',
        {
          observed: {
            os: 'linux',
            arch: 'x64',
            agents: [
              { id: 'claude', installed: true, version: '2.1.329', path: '/usr/bin/claude' },
            ],
            projects: [],
          },
          results: [{ field: 'agents', status: 'applied' }],
        },
        { hostId },
      ),
    );
    const row = app.sqlite
      .prepare('SELECT version FROM host_agents WHERE host_id=? AND agent=?')
      .get(hostId, 'claude') as { version: string };
    expect(row.version).toBe('2.1.329');
    await app.close();
  });
});

describe('hub config', () => {
  it('requires SESSION_SECRET', () => {
    expect(() => loadHubConfig({})).toThrow(/SESSION_SECRET is required/);
  });

  it('requires Resend settings when signup is enabled', () => {
    expect(() =>
      loadHubConfig({ SESSION_SECRET: 'x'.repeat(32), SIGNUP_ENABLED: '1' }),
    ).toThrow(/RESEND_API_KEY/);
  });

  it('loads signup and mail settings', () => {
    const cfg = loadHubConfig({
      SESSION_SECRET: 'x'.repeat(32),
      SIGNUP_ENABLED: '1',
      RESEND_API_KEY: 're_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_REPLY_TO: 'support@example.com',
    });
    expect(cfg.signupEnabled).toBe(true);
    expect(cfg.mailFrom).toBe('no-reply@example.com');
    expect(cfg.mailReplyTo).toBe('support@example.com');
  });
});
