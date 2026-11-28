import type Database from 'better-sqlite3';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';

export type NotificationConfig = {
  webhook: string;
  slack: string;
  telegramToken: string;
  telegramChat: string;
};

const DEFAULTS: NotificationConfig = {
  webhook: '',
  slack: '',
  telegramToken: '',
  telegramChat: '',
};

function get(sqlite: Database.Database, tenantId: string, key: string): string {
  const row = sqlite
    .prepare('SELECT value FROM settings WHERE tenant_id = ? AND key = ?')
    .get(tenantId, key) as { value: string } | undefined;
  if (!row) return '';
  try {
    const value = JSON.parse(row.value) as unknown;
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

function set(sqlite: Database.Database, tenantId: string, key: string, value: string): void {
  sqlite
    .prepare(
      `INSERT INTO settings (tenant_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value`,
    )
    .run(tenantId, key, JSON.stringify(value));
}

export function getNotificationConfig(sqlite: Database.Database, tenantId: string): NotificationConfig {
  return {
    webhook: get(sqlite, tenantId, 'notify.webhook') || DEFAULTS.webhook,
    slack: get(sqlite, tenantId, 'notify.slack') || DEFAULTS.slack,
    telegramToken: get(sqlite, tenantId, 'notify.telegram_token') || DEFAULTS.telegramToken,
    telegramChat: get(sqlite, tenantId, 'notify.telegram_chat') || DEFAULTS.telegramChat,
  };
}

export function setNotificationConfig(
  sqlite: Database.Database,
  tenantId: string,
  config: Partial<NotificationConfig>,
): NotificationConfig {
  if (config.webhook !== undefined) set(sqlite, tenantId, 'notify.webhook', config.webhook);
  if (config.slack !== undefined) set(sqlite, tenantId, 'notify.slack', config.slack);
  if (config.telegramToken !== undefined)
    set(sqlite, tenantId, 'notify.telegram_token', config.telegramToken);
  if (config.telegramChat !== undefined)
    set(sqlite, tenantId, 'notify.telegram_chat', config.telegramChat);
  return getNotificationConfig(sqlite, tenantId);
}

function privateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function ipv4FromIpv6(raw: string): string | null {
  const ip = raw.toLowerCase().split('%')[0];
  if (ip.includes('.')) {
    const dotted = ip.slice(ip.lastIndexOf(':') + 1);
    return isIP(dotted) === 4 ? dotted : null;
  }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  const compat = /^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  const match = mapped ?? compat;
  if (!match) return null;
  const high = Number.parseInt(match[1], 16);
  const low = Number.parseInt(match[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function privateIpv6(ip: string): boolean {
  const value = ip.toLowerCase();
  const mapped = ipv4FromIpv6(value);
  if (mapped) return privateIpv4(mapped);
  return (
    value === '::1' ||
    value === '::' ||
    value.startsWith('fc') ||
    value.startsWith('fd') ||
    value.startsWith('fe8') ||
    value.startsWith('fe9') ||
    value.startsWith('fea') ||
    value.startsWith('feb')
  );
}

type SafeTarget = { url: URL; address: string; family: 4 | 6 };

async function resolveSafeTarget(input: string): Promise<SafeTarget | string> {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return 'invalid URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'URL must use http or https';
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return 'private destination';
  const literal = isIP(host);
  if (literal === 4 && privateIpv4(host)) return 'private destination';
  if (literal === 6 && privateIpv6(host)) return 'private destination';
  if (literal === 4 || literal === 6) {
    return { url: parsed, address: host, family: literal as 4 | 6 };
  }
  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    for (const entry of addresses) {
      if (entry.family === 4 && privateIpv4(entry.address)) return 'private destination';
      if (entry.family === 6 && privateIpv6(entry.address)) return 'private destination';
    }
    const first = addresses[0];
    if (!first) return 'unresolvable host';
    return { url: parsed, address: first.address, family: first.family as 4 | 6 };
  } catch {
    return 'unresolvable host';
  }
}

function sendPinned(target: SafeTarget, payload: unknown): Promise<number> {
  const body = JSON.stringify(payload);
  const mod = target.url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      {
        protocol: target.url.protocol,
        hostname: target.url.hostname,
        port: target.url.port || (target.url.protocol === 'https:' ? 443 : 80),
        path: `${target.url.pathname}${target.url.search}`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
        lookup: (_hostname, _options, callback) =>
          callback(null, target.address, target.family),
        timeout: 5000,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('timeout', () => req.destroy(new Error('notification timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

/** Rejects non-HTTP(S) and destinations that resolve to private or local ranges. */
export async function validateNotificationUrl(url: string): Promise<string | null> {
  const target = await resolveSafeTarget(url);
  return typeof target === 'string' ? target : null;
}

async function deliver(
  url: string,
  payload: unknown,
  fetchImpl?: typeof fetch,
): Promise<void> {
  const target = await resolveSafeTarget(url);
  if (typeof target === 'string') return;
  if (fetchImpl) {
    await fetchImpl(url, {
      redirect: 'manual',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    return;
  }
  await sendPinned(target, payload);
}

export async function notifyTenant(
  sqlite: Database.Database,
  tenantId: string,
  event: { type: string; title: string; text: string; link?: string },
  fetchImpl?: typeof fetch,
): Promise<void> {
  const config = getNotificationConfig(sqlite, tenantId);
  const payload = { event: event.type, title: event.title, text: event.text, link: event.link };
  const sends: Promise<unknown>[] = [];
  if (config.webhook) sends.push(deliver(config.webhook, payload, fetchImpl));
  if (config.slack) {
    sends.push(
      deliver(config.slack, { text: `[Skein] ${event.title}: ${event.text}` }, fetchImpl),
    );
  }
  if (config.telegramToken && config.telegramChat) {
    sends.push(
      deliver(
        `https://api.telegram.org/bot${config.telegramToken}/sendMessage`,
        {
          chat_id: config.telegramChat,
          text: `[Skein] ${event.title}\n${event.text}`,
        },
        fetchImpl,
      ),
    );
  }
  await Promise.allSettled(sends);
}
