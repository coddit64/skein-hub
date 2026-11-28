import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { loadHubConfig } from '../src/config.js';
import { openDb } from '../src/db/client.js';
import { createAdmin } from '../src/services/bootstrap.js';
import { getVersion } from '../src/version.js';

const cfg = (dbPath: string) => ({
  port: 0,
  publicUrl: 'http://localhost',
  dbPath,
  sessionSecret: 'x'.repeat(32),
});

describe('hub cli and readiness', () => {
  it('rejects a weak session secret and a bad public URL', () => {
    expect(() =>
      loadHubConfig({ PUBLIC_URL: 'nope', SESSION_SECRET: 'x'.repeat(32) } as never),
    ).toThrow(/PUBLIC_URL/);
    expect(() =>
      loadHubConfig({ PUBLIC_URL: 'https://h', SESSION_SECRET: 'short' } as never),
    ).toThrow(/SESSION_SECRET/);
  });

  it('serves readiness after migrations', async () => {
    const app = await buildApp(cfg(join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db')));
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ready: true });
    await app.close();
  });

  it('creates one admin and rejects a second', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db');
    const { sqlite } = openDb(dbPath);
    const first = await createAdmin(sqlite, 'a@e.com', 'password123');
    expect(first.tenantId).toBeTruthy();
    await expect(createAdmin(sqlite, 'b@e.com', 'password123')).rejects.toThrow(/exist/);
    sqlite.close();
  });

  it('reports the package version', () => {
    expect(getVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
