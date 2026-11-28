import { describe, it, expect } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createJoinCode } from '../src/services/tokens.js';
import { generateHostKeypair } from '@skein/shared';
import { artifactPath, artifactLimits, expireArtifacts } from '../src/services/artifacts.js';

async function setup(opts: { maxBytes?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'skein-art-'));
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(root, 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
    artifactDir: join(root, 'artifacts'),
    artifactMaxBytes: opts.maxBytes ?? 1024,
    artifactTenantQuotaBytes: 4096,
  });
  const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
  const joinHost = async (name: string) => {
    const { code } = createJoinCode(app.sqlite, { tenantId: tenant.id, createdBy: 'admin' });
    const { publicKey } = generateHostKeypair();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      payload: { code, name, hostname: name, os: 'linux', arch: 'x64', pubkey: publicKey },
    });
    return res.json() as { hostId: string; token: string };
  };
  const one = await joinHost('server1');
  const two = await joinHost('server2');
  const three = await joinHost('server3');
  return { app, root, one, two, three };
}

function upload(app: Awaited<ReturnType<typeof setup>>['app'], token: string, body: Buffer, headers = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/host/artifacts',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/octet-stream',
      'x-skein-name': 'report.txt',
      'x-skein-mime': 'text/plain',
      ...headers,
    },
    payload: body,
  });
}

describe('artifacts', () => {
  it('uploads, shares, and downloads a checksummed file', async () => {
    const { app, one, two, three } = await setup();
    const body = Buffer.from('artifact body');
    const sha = createHash('sha256').update(body).digest('hex');
    const uploaded = await upload(app, one.token, body, {
      'x-skein-sha256': sha,
      'x-skein-share-to': 'server2',
    });
    expect(uploaded.statusCode).toBe(201);
    const id = uploaded.json().artifact.id as string;
    expect(uploaded.json().sharedWith).toEqual([expect.any(String)]);

    const down = await app.inject({
      method: 'GET',
      url: `/api/v1/host/artifacts/${id}`,
      headers: { authorization: `Bearer ${two.token}` },
    });
    expect(down.statusCode).toBe(200);
    expect(down.headers['x-skein-sha256']).toBe(sha);
    expect(down.rawPayload.toString()).toBe('artifact body');

    const denied = await app.inject({
      method: 'GET',
      url: `/api/v1/host/artifacts/${id}`,
      headers: { authorization: `Bearer ${three.token}` },
    });
    expect(denied.statusCode).toBe(404);
    await app.close();
  });

  it('rejects checksum mismatch and oversized bodies', async () => {
    const { app, one } = await setup({ maxBytes: 8 });
    const bad = await upload(app, one.token, Buffer.from('short'), {
      'x-skein-sha256': '0'.repeat(64),
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('checksum mismatch');
    const big = await upload(app, one.token, Buffer.from('too many!'));
    expect(big.statusCode).toBeGreaterThanOrEqual(400);
    await app.close();
  });

  it('expires artifacts and removes the blob', async () => {
    const { app, one } = await setup();
    const body = Buffer.from('artifact body');
    const sha = createHash('sha256').update(body).digest('hex');
    const uploaded = await upload(app, one.token, body);
    expect(uploaded.statusCode).toBe(201);
    app.sqlite.prepare('UPDATE artifacts SET expires_at = ?').run('2000-01-01T00:00:00.000Z');
    expect(expireArtifacts(app.sqlite, app.cfg)).toBe(1);
    expect(existsSync(artifactPath(artifactLimits(app.cfg), sha))).toBe(false);
    await app.close();
  });

  it('uploads from the portal and attaches the file to a task', async () => {
    const { app, two, three } = await setup();
    app.sqlite
      .prepare('INSERT INTO projects (id, host_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('p1', two.hostId, 'app', '/srv/app', new Date().toISOString());
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password: 'password123' },
    });
    const cookie = login.headers['set-cookie'] as string;
    const body = Buffer.from('portal file');
    const uploaded = await app.inject({
      method: 'POST',
      url: '/api/v1/artifacts',
      headers: {
        cookie,
        'content-type': 'application/octet-stream',
        'x-skein-name': 'portal.txt',
        'x-skein-targets': `${two.hostId},${three.hostId}`,
      },
      payload: body,
    });
    expect(uploaded.statusCode).toBe(201);
    const artifactId = uploaded.json().artifact.id as string;
    expect(uploaded.json().sharedWith).toEqual([three.hostId]);

    const task = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: { cookie },
      payload: {
        hostId: two.hostId,
        agent: 'claude',
        path: '/srv/app',
        prompt: 'work on the attachment',
        policy: 'full',
        artifactIds: [artifactId],
      },
    });
    expect(task.statusCode).toBe(200);
    expect(
      app.sqlite
        .prepare('SELECT name, sha256 FROM task_artifacts WHERE task_id = ?')
        .get(task.json().taskId),
    ).toMatchObject({ name: 'portal.txt' });
    const outbox = app.sqlite
      .prepare("SELECT payload FROM outbox WHERE host_id = ? AND type = 'task.run'")
      .get(two.hostId) as { payload: string };
    expect(JSON.parse(outbox.payload).attachments).toMatchObject([
      { artifactId, name: 'portal.txt' },
    ]);
    await app.close();
  });
});
