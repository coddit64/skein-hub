import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, isSpaPath } from '../src/app.js';

const cfg = (dbPath: string) => ({
  port: 0,
  publicUrl: 'http://localhost:8080',
  dbPath,
  sessionSecret: 'x'.repeat(32),
  adminEmail: undefined,
  adminPassword: undefined,
});

describe('hub app', () => {
  it('serves health and opens the db in WAL mode', async () => {
    const app = await buildApp(cfg(join(mkdtempSync(join(tmpdir(), 'skein-')), 'test.db')));
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(app.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    await app.close();
  });

  it('serves the public signup routes through the SPA fallback', () => {
    expect(isSpaPath('/signup')).toBe(true);
    expect(isSpaPath('/verify')).toBe(true);
    expect(isSpaPath('/account/delete')).toBe(true);
    expect(isSpaPath('/not-a-route')).toBe(false);
  });
});
