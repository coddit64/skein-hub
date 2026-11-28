import { describe, it, expect, vi, afterEach } from 'vitest';
import { createMailer } from '../src/services/mailer.js';
import type { HubConfig } from '../src/config.js';

const cfg = {
  port: 0,
  publicUrl: 'https://hub.example.com',
  dbPath: '/tmp/x.db',
  sessionSecret: 'x'.repeat(32),
  signupEnabled: true,
  resendApiKey: 're_test',
  mailFrom: 'no-reply@example.com',
  mailReplyTo: 'support@example.com',
} as HubConfig;

afterEach(() => vi.unstubAllGlobals());

describe('resend mailer', () => {
  it('posts the expected payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ id: 'msg_1' }));
    vi.stubGlobal('fetch', fetchMock);
    const mailer = createMailer(cfg);
    await expect(
      mailer.send({ to: 'a@e.com', subject: 'Your code', text: '123456' }),
    ).resolves.toEqual({ id: 'msg_1' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: 'no-reply@example.com',
      to: ['a@e.com'],
      reply_to: 'support@example.com',
      subject: 'Your code',
      text: '123456',
    });
  });

  it('throws when Resend rejects the message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 422 })));
    await expect(createMailer(cfg).send({ to: 'a@e.com', subject: 'x', text: 'x' })).rejects.toThrow(
      /mail send failed/i,
    );
  });
});
