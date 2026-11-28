import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupDb, migrateWithBackup, restoreDb } from '../src/ops/backup.js';
import { openDb } from '../src/db/client.js';
import { MIGRATIONS } from '../src/db/migrations.js';

describe('backup and restore', () => {
  it('backs up and restores a database', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db');
    const { sqlite } = openDb(dbPath);
    sqlite.prepare("INSERT INTO tenants (id,name,created_at) VALUES ('t','x','now')").run();
    sqlite.close();

    const out = `${dbPath}.bak`;
    await backupDb(dbPath, out);
    writeFileSync(dbPath, 'corrupt');
    restoreDb(out, dbPath);
    const again = openDb(dbPath);
    expect((again.sqlite.prepare('SELECT COUNT(*) c FROM tenants').get() as { c: number }).c).toBe(1);
    again.sqlite.close();
  });

  it('backs up before applying pending migrations', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db');
    writeFileSync(dbPath, '');
    expect(MIGRATIONS.length).toBeGreaterThan(0);

    const result = await migrateWithBackup(dbPath);
    expect(result.backedUp).toBeTruthy();
    expect(existsSync(result.backedUp!)).toBe(true);
  });
});
