import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';
import { buildApp } from '@skein/hub/src/app.js';
import { createJoinCode } from '@skein/hub/src/services/tokens.js';
import { enqueueOutbox } from '@skein/hub/src/services/outbox.js';
import { generateHostKeypair } from '@skein/shared';
import { createTransport } from '../src/transport/index.js';

async function joined() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: pjoin(mkdtempSync(pjoin(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
  const { publicKey, privateKey } = generateHostKeypair();
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/join',
    payload: { code, name: 'server1', hostname: 's1', os: 'linux', arch: 'x64', pubkey: publicKey },
  });
  const { hostId, token } = res.json();
  const port = (app.server.address() as { port: number }).port;
  return {
    app,
    hostId,
    cfg: {
      hubUrl: `http://127.0.0.1:${port}`,
      hostId,
      hostToken: token,
      publicKey,
      privateKey,
    },
    configDir: mkdtempSync(pjoin(tmpdir(), 'skein-cfg-')),
  };
}

describe('daemon transport', () => {
  it('receives and acks a queued grant over WS', async () => {
    const { app, hostId, cfg, configDir } = await joined();
    enqueueOutbox(app.sqlite, hostId, 'key.grant', {
      provider: 'openrouter',
      keyId: 'k1',
      sealedBlob: 'c',
    });
    const got: string[] = [];
    const t = createTransport(cfg, {
      configDir,
      heartbeatMs: 50,
      backoffMs: 50,
      onMessage: async (e) => {
        got.push(e.type);
      },
    });
    await t.start();
    await new Promise((r) => setTimeout(r, 350));
    expect(got).toContain('key.grant');
    await new Promise((r) => setTimeout(r, 150));
    const row = app.sqlite.prepare('SELECT state FROM outbox WHERE host_id = ?').get(hostId) as {
      state: string;
    };
    expect(row.state).toBe('acked');
    await t.stop();
    await app.close();
  });

  it('delivers through long-poll when WebSocket is unavailable', async () => {
    const { app, hostId, cfg, configDir } = await joined();
    enqueueOutbox(app.sqlite, hostId, 'config.apply', { agents: [] });
    const got: string[] = [];
    const t = createTransport(cfg, {
      configDir,
      pollOnly: true,
      pollTimeoutMs: 1,
      onMessage: async (e) => {
        got.push(e.type);
      },
    });
    await t.start();
    await new Promise((r) => setTimeout(r, 350));
    expect(got).toContain('config.apply');
    await t.stop();
    await app.close();
  });

  it('sends heartbeats in poll mode', async () => {
    const { app, hostId, cfg, configDir } = await joined();
    const t = createTransport(cfg, {
      configDir,
      heartbeatMs: 50,
      pollOnly: true,
      pollTimeoutMs: 1,
      onMessage: async () => {},
    });
    await t.start();
    await new Promise((r) => setTimeout(r, 300));
    const row = app.sqlite.prepare('SELECT status FROM hosts WHERE id = ?').get(hostId) as {
      status: string;
    };
    expect(row.status).toBe('online');
    await t.stop();
    await app.close();
  });
});
