import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { makeEnvelope, generateHostKeypair } from '@skein/shared';
import { createJoinCode } from '../src/services/tokens.js';
import { enqueueOutbox } from '../src/services/outbox.js';

async function joinedHost() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@example.com',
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

describe('poll fallback', () => {
  it('rejects unauthenticated polling', async () => {
    const { app } = await joinedHost();
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/host/poll' })).statusCode,
    ).toBe(401);
    await app.close();
  });

  it('returns queued messages and applies heartbeats', async () => {
    const { app, hostId, token } = await joinedHost();
    enqueueOutbox(app.sqlite, hostId, 'config.apply', { agents: [] });

    const auth = { authorization: `Bearer ${token}` };
    const poll = await app.inject({
      method: 'GET',
      url: '/api/v1/host/poll?after=null&timeout=1',
      headers: auth,
    });
    expect(poll.statusCode).toBe(200);
    const types = (poll.json().messages as { type: string }[]).map((m) => m.type);
    expect(types).toContain('config.apply');

    const events = await app.inject({
      method: 'POST',
      url: '/api/v1/host/events',
      headers: auth,
      payload: { messages: [makeEnvelope('heartbeat', {}, { hostId })] },
    });
    expect(events.statusCode).toBe(200);
    const row = app.sqlite.prepare('SELECT status FROM hosts WHERE id = ?').get(hostId) as {
      status: string;
    };
    expect(row.status).toBe('online');
    await app.close();
  });
});
