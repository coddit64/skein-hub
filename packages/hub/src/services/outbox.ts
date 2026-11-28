import type Database from 'better-sqlite3';
import { makeEnvelope, type Envelope, type MessageType } from '@skein/shared';
import { sendToHost } from '../ws/registry.js';

const OUTBOX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function enqueueOutbox(
  sqlite: Database.Database,
  hostId: string,
  type: MessageType,
  payload: unknown,
): Envelope {
  const env = makeEnvelope(type, payload, { hostId });
  sqlite
    .prepare(
      `INSERT INTO outbox (id, host_id, type, payload, state, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(
      env.id,
      hostId,
      type,
      JSON.stringify(payload),
      env.ts,
      new Date(Date.now() + OUTBOX_TTL_MS).toISOString(),
    );

  // Push live when the host is connected; the row stays pending until acked,
  // so a failed send or reconnect still replays it.
  try {
    sendToHost(hostId, env);
  } catch {
    // replay covers it
  }
  return env;
}

export function pendingAfter(
  sqlite: Database.Database,
  hostId: string,
  cursor: string | null,
): Envelope[] {
  const rows = sqlite
    .prepare(
      `SELECT id, type, payload, created_at FROM outbox
       WHERE host_id = ? AND state = 'pending' AND expires_at > ?
         AND (? IS NULL OR id > ?)
       ORDER BY id`,
    )
    .all(hostId, new Date().toISOString(), cursor, cursor) as {
    id: string;
    type: MessageType;
    payload: string;
    created_at: string;
  }[];

  return rows.map((row) => ({
    v: 1,
    id: row.id,
    type: row.type,
    ts: row.created_at,
    hostId,
    payload: JSON.parse(row.payload),
  }));
}

export function ackOutbox(sqlite: Database.Database, hostId: string, upTo: string): void {
  sqlite
    .prepare("UPDATE outbox SET state = 'acked' WHERE host_id = ? AND state = 'pending' AND id <= ?")
    .run(hostId, upTo);
}
