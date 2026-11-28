import Database from 'better-sqlite3';
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { openDb } from '../db/client.js';
import { MIGRATIONS } from '../db/migrations.js';

export async function backupDb(dbPath: string, outPath: string): Promise<void> {
  const db = new Database(dbPath, { readonly: true });
  try {
    await db.backup(outPath);
  } finally {
    db.close();
  }
  verify(outPath);
}

export function restoreDb(backupPath: string, dbPath: string): void {
  verify(backupPath);
  if (existsSync(dbPath)) copyFileSync(dbPath, `${dbPath}.pre-restore`);
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  copyFileSync(backupPath, dbPath);
}

export async function migrateWithBackup(
  dbPath: string,
): Promise<{ backedUp: string | null }> {
  let backedUp: string | null = null;
  if (existsSync(dbPath)) {
    const db = new Database(dbPath, { readonly: true });
    const version = db.pragma('user_version', { simple: true }) as number;
    db.close();
    if (version < MIGRATIONS.length) {
      backedUp = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await backupDb(dbPath, backedUp);
    }
  }
  openDb(dbPath).sqlite.close();
  return { backedUp };
}

function verify(path: string): void {
  const db = new Database(path, { readonly: true });
  try {
    const result = db.pragma('integrity_check', { simple: true });
    if (result !== 'ok') throw new Error(`integrity check failed for ${path}`);
  } finally {
    db.close();
  }
}
