import WebSocket from 'ws';
import { makeEnvelope, parseEnvelope, type Envelope } from '@skein/shared';
import type { DaemonConfig } from '../config.js';
import { getVersion } from '../version.js';
import { createPollTransport } from './poll.js';
import { defaultConfigDir, readCursor, writeCursor } from './state.js';
import type { Transport, TransportOptions } from './types.js';

export function createWsTransport(cfg: DaemonConfig, opts: TransportOptions): Transport {
  const configDir = opts.configDir ?? defaultConfigDir();
  const heartbeatMs = opts.heartbeatMs ?? 25_000;
  const backoffMs = opts.backoffMs ?? 1000;
  const url = `${cfg.hubUrl.replace(/^http/, 'ws')}/api/v1/host/ws`;

  let socket: WebSocket | null = null;
  let cursor = readCursor(configDir);
  let stopped = false;
  let heartbeat: NodeJS.Timeout | null = null;
  let reconnect: NodeJS.Timeout | null = null;
  let failures = 0;
  let pollFallback: Transport | null = null;
  let fallbackTimer: NodeJS.Timeout | null = null;

  function clearHeartbeat(): void {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  }

  function sendRaw(env: Envelope): void {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(env));
  }

  function sendOrThrow(env: Envelope): void {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('transport is not connected');
    }
    socket.send(JSON.stringify(env));
  }

  async function handle(raw: string): Promise<void> {
    let env: Envelope;
    try {
      env = parseEnvelope(raw);
    } catch {
      return;
    }
    if (env.type === 'hello.ok' || env.type === 'heartbeat.ok' || env.type === 'pong' || env.type === 'error') {
      return;
    }
    try {
      await opts.onMessage(env);
      sendOrThrow(makeEnvelope('ack', { upTo: env.id }, { hostId: cfg.hostId }));
    } catch {
      // Leave the message unacked; the hub replays it on reconnect.
      return;
    }
    cursor = env.id;
    writeCursor(configDir, cursor);
  }

  function connect(): void {
    if (stopped) return;
    const ws = new WebSocket(url, {
      headers: { authorization: `Bearer ${cfg.hostToken}` },
      maxPayload: 1024 * 1024,
    });
    socket = ws;

    ws.on('open', () => {
      failures = 0;
      sendRaw(
        makeEnvelope('hello', { cursor, version: getVersion() }, { hostId: cfg.hostId }),
      );
      clearHeartbeat();
      heartbeat = setInterval(() => {
        sendRaw(makeEnvelope('heartbeat', {}, { hostId: cfg.hostId }));
      }, heartbeatMs);
    });

    ws.on('message', (data) => {
      void handle(String(data));
    });

    ws.on('close', () => {
      clearHeartbeat();
      socket = null;
      if (!stopped) scheduleReconnect();
    });

    ws.on('error', () => {
      // close follows
    });
  }

  function scheduleReconnect(): void {
    if (stopped) return;
    failures += 1;

    if (failures >= 3 && !pollFallback) {
      pollFallback = createPollTransport(cfg, opts);
      void pollFallback.start();
      fallbackTimer = setTimeout(() => {
        void pollFallback?.stop();
        pollFallback = null;
        failures = 0;
        connect();
      }, 5 * 60 * 1000);
      fallbackTimer.unref();
      return;
    }

    const delay = Math.min(backoffMs * 2 ** (failures - 1), 60_000) + Math.random() * 200;
    reconnect = setTimeout(connect, delay);
    reconnect.unref();
  }

  return {
    async start() {
      connect();
    },
    async send(env: Envelope) {
      sendOrThrow(env);
    },
    async stop() {
      stopped = true;
      clearHeartbeat();
      if (reconnect) clearTimeout(reconnect);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      await pollFallback?.stop();
      pollFallback = null;
      socket?.close();
      socket = null;
    },
  };
}
