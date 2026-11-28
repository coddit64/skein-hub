import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type DaemonState = { seen: string[] };

const MAX_SEEN = 200;

export function readState(dir: string): DaemonState {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) as {
      seen?: unknown;
    };
    const seen = Array.isArray(parsed.seen)
      ? parsed.seen.filter((id): id is string => typeof id === 'string')
      : [];
    return { seen };
  } catch {
    return { seen: [] };
  }
}

export function writeState(dir: string, state: DaemonState): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'state.json');
  writeFileSync(path, JSON.stringify(state), { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function markSeen(state: DaemonState, id: string): void {
  state.seen.push(id);
  if (state.seen.length > MAX_SEEN) state.seen.splice(0, state.seen.length - MAX_SEEN);
}
