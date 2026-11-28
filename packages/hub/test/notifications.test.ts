import { describe, it, expect, vi } from 'vitest';

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '8.8.8.8', family: 4 }],
}));
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import {
  notifyTenant,
  setNotificationConfig,
} from '../src/services/notifications.js';

describe('notifications', () => {
  it('sends webhook, Slack and Telegram payloads', async () => {
    const app = await buildApp({
      port: 0,
      publicUrl: 'http://localhost',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      adminEmail: 'a@e.com',
      adminPassword: 'password12345',
    });
    const tenant = app.sqlite.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string };
    setNotificationConfig(app.sqlite, tenant.id, {
      webhook: 'https://example.com/generic',
      slack: 'https://hooks.slack.com/services/test',
      telegramToken: 'token',
      telegramChat: '42',
    });
    const calls: string[] = [];
    const fetchMock = (async (url: string) => {
      calls.push(String(url));
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    await notifyTenant(
      app.sqlite,
      tenant.id,
      { type: 'question', title: 'Question', text: 'Continue?', link: '/tasks/1' },
      fetchMock,
    );
    expect(calls).toHaveLength(3);
    expect(calls.some((url) => url.includes('hooks.slack.com'))).toBe(true);
    expect(calls.some((url) => url.includes('api.telegram.org'))).toBe(true);
    await app.close();
  });
});
