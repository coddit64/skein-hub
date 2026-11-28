import { describe, it, expect } from 'vitest';
import WebSocket from 'ws';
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
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  return { app, hostId, token, url: `ws://127.0.0.1:${port}/api/v1/host/ws` };
}

describe('host channel', () => {
  it('replays queued messages after hello and records heartbeats', async () => {
    const { app, hostId, token, url } = await joinedHost();
    enqueueOutbox(app.sqlite, hostId, 'key.grant', {
      provider: 'openrouter',
      keyId: 'k1',
      sealedBlob: 'cipher',
    });
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    const messages: { type: string }[] = [];
    ws.on('message', (d) => messages.push(JSON.parse(String(d))));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    ws.send(
      JSON.stringify(makeEnvelope('hello', { cursor: null, version: '0.1.0' }, { hostId })),
    );
    await new Promise((r) => setTimeout(r, 150));
    expect(messages.map((m) => m.type)).toContain('hello.ok');
    expect(messages.map((m) => m.type)).toContain('key.grant');
    const versionRow = app.sqlite
      .prepare('SELECT skein_version FROM hosts WHERE id = ?')
      .get(hostId) as { skein_version: string | null };
    expect(versionRow.skein_version).toBe('0.1.0');

    ws.send(JSON.stringify(makeEnvelope('heartbeat', {}, { hostId })));
    await new Promise((r) => setTimeout(r, 150));
    const row = app.sqlite.prepare('SELECT status, last_seen FROM hosts WHERE id = ?').get(hostId) as {
      status: string;
      last_seen: string | null;
    };
    expect(row.status).toBe('online');
    expect(row.last_seen).not.toBeNull();
    ws.close();
    await app.close();
  });

  it('pushes a message enqueued after hello', async () => {
    const { app, hostId, token, url } = await joinedHost();
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    const messages: { type: string }[] = [];
    ws.on('message', (d) => messages.push(JSON.parse(String(d))));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    ws.send(JSON.stringify(makeEnvelope('hello', { cursor: null }, { hostId })));
    await new Promise((r) => setTimeout(r, 100));
    messages.length = 0;
    enqueueOutbox(app.sqlite, hostId, 'config.apply', { agents: [] });
    await new Promise((r) => setTimeout(r, 200));
    expect(messages.map((m) => m.type)).toContain('config.apply');
    ws.close();
    await app.close();
  });

  it('rejects a bad token and survives garbage frames', async () => {
    const { app, token, url } = await joinedHost();
    const bad = new WebSocket(url, { headers: { authorization: 'Bearer nope' } });
    await new Promise<void>((resolve) => bad.on('close', () => resolve()));
    expect(bad.readyState).toBe(WebSocket.CLOSED);

    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    ws.send('not json');
    ws.send(
      JSON.stringify({ v: 1, id: 'x', type: 'heartbeat', ts: new Date().toISOString(), payload: {} }),
    );
    await new Promise((r) => setTimeout(r, 150));
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
    await app.close();
  });
});
