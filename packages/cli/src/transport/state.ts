import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveConfigPath } from '../config.js';

export function defaultConfigDir(): string {
  return dirname(resolveConfigPath());
}

export function readCursor(configDir: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(join(configDir, 'cursor.json'), 'utf8')) as {
      cursor?: unknown;
    };
    return typeof parsed.cursor === 'string' ? parsed.cursor : null;
  } catch {
    return null;
  }
}

export function writeCursor(configDir: string, cursor: string | null): void {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const path = join(configDir, 'cursor.json');
  writeFileSync(path, JSON.stringify({ cursor }), { mode: 0o600 });
  chmodSync(path, 0o600);
}
