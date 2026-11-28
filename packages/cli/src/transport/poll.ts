import { makeEnvelope, type Envelope } from '@skein/shared';
import type { DaemonConfig } from '../config.js';
import { defaultConfigDir, readCursor, writeCursor } from './state.js';
import type { Transport, TransportOptions } from './types.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createPollTransport(cfg: DaemonConfig, opts: TransportOptions): Transport {
  const configDir = opts.configDir ?? defaultConfigDir();
  const heartbeatMs = opts.heartbeatMs ?? 25_000;
  const pollTimeoutMs = opts.pollTimeoutMs ?? 30_000;
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${cfg.hostToken}`,
  };

  let cursor = readCursor(configDir);
  let stopped = false;
  let heartbeat: NodeJS.Timeout | null = null;
  const controller = new AbortController();

  async function post(messages: Envelope[]): Promise<void> {
    const res = await fetch(new URL('/api/v1/host/events', cfg.hubUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`post failed: ${res.status}`);
  }

  async function pollOnce(): Promise<void> {
    const seconds = Math.max(1, Math.round(pollTimeoutMs / 1000));
    const url = new URL(
      `/api/v1/host/poll?after=${encodeURIComponent(cursor ?? 'null')}&timeout=${seconds}`,
      cfg.hubUrl,
    );
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`poll failed: ${res.status}`);
    const body = (await res.json()) as { messages: Envelope[] };
    for (const env of body.messages) {
      await opts.onMessage(env);
      await post([makeEnvelope('ack', { upTo: env.id }, { hostId: cfg.hostId })]);
      cursor = env.id;
      writeCursor(configDir, cursor);
    }
  }

  async function loop(): Promise<void> {
    while (!stopped) {
      try {
        await pollOnce();
      } catch {
        if (stopped) return;
        await sleep(1000);
      }
    }
  }

  return {
    async start() {
      void loop();
      heartbeat = setInterval(() => {
        void post([makeEnvelope('heartbeat', {}, { hostId: cfg.hostId })]).catch(() => {});
      }, heartbeatMs);
    },
    async send(env: Envelope) {
      if (stopped) return;
      await post([env]);
    },
    async stop() {
      stopped = true;
      controller.abort();
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    },
  };
}
