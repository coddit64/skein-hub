import { describe, it, expect, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '@skein/hub/src/app.js';
import { runLogin } from '../src/commands/login.js';
import { runLogout } from '../src/commands/logout.js';
import { resolveConfigPath } from '../src/config.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hub() {
  const app = await buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'a@e.com', password: 'password123' },
  });
  return {
    app,
    hubUrl: `http://127.0.0.1:${port}`,
    cookie: login.headers['set-cookie'] as string,
  };
}

describe('skein login / logout', () => {
  it('device login is approved in the portal and logout revokes it', async () => {
    const { app, hubUrl, cookie } = await hub();
    const homeDir = mkdtempSync(join(tmpdir(), 'home-'));

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const pending = runLogin({ hubUrl, name: 'cli-host', pollMs: 100, homeDir });

    let userCode = '';
    try {
      for (let i = 0; i < 100 && !userCode; i++) {
        const line = logs.find((entry) => entry.includes('code: '));
        userCode = line?.split('code: ')[1]?.trim() ?? '';
        if (!userCode) await sleep(20);
      }
    } finally {
      logSpy.mockRestore();
    }
    expect(userCode).toBeTruthy();

    await app.inject({
      method: 'POST',
      url: `/api/v1/device/${encodeURIComponent(userCode)}/approve`,
      headers: { cookie },
    });

    const { hostId } = await pending;
    const configPath = resolveConfigPath({ HOME: homeDir } as NodeJS.ProcessEnv);
    expect(existsSync(configPath)).toBe(true);
    const cfg = JSON.parse(readFileSync(configPath, 'utf8')) as { hostToken: string };
    expect(cfg.hostToken).toBeTruthy();

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/host/me',
      headers: { authorization: `Bearer ${cfg.hostToken}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().host.id).toBe(hostId);

    await runLogout({ homeDir, purge: true });
    expect(existsSync(configPath)).toBe(false);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/host/me',
          headers: { authorization: `Bearer ${cfg.hostToken}` },
        })
      ).statusCode,
    ).toBe(401);
    await app.close();
  }, 15000);
});
