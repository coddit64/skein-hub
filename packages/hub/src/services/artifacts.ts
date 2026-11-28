import type Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { newId } from '@skein/shared';
import type { HubConfig } from '../config.js';
import { enqueueOutbox } from './outbox.js';
import { recordAudit } from './audit.js';

export type ArtifactRow = {
  id: string;
  tenant_id: string;
  host_id: string;
  task_id: string | null;
  name: string;
  size: number;
  sha256: string;
  mime: string;
  created_at: string;
  expires_at: string;
  origin: string;
};

export type ArtifactLimits = {
  dir: string;
  maxBytes: number;
  ttlHours: number;
  tenantQuotaBytes: number;
};

export function artifactLimits(cfg: HubConfig): ArtifactLimits {
  return {
    dir: cfg.artifactDir ?? join(dirname(cfg.dbPath), 'artifacts'),
    maxBytes: cfg.artifactMaxBytes ?? 100 * 1024 * 1024,
    ttlHours: cfg.artifactTtlHours ?? 7 * 24,
    tenantQuotaBytes: cfg.artifactTenantQuotaBytes ?? 10 * 1024 * 1024 * 1024,
  };
}

export function artifactPath(limits: ArtifactLimits, sha256: string): string {
  return join(limits.dir, 'blobs', sha256);
}

export function safeArtifactName(raw: string): string {
  const name = raw.trim();
  if (!name || name.length > 200) throw new Error('invalid artifact name');
  if (name !== basename(name) || name.includes('\\') || name.includes('\0') || name === '.' || name === '..') {
    throw new Error('invalid artifact name');
  }
  return name;
}

export function artifactMeta(row: ArtifactRow) {
  return {
    id: row.id,
    hostId: row.host_id,
    taskId: row.task_id,
    name: row.name,
    size: row.size,
    sha256: row.sha256,
    mime: row.mime,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    origin: row.origin ?? 'host',
  };
}

function tenantUsage(sqlite: Database.Database, tenantId: string, now: string): number {
  const row = sqlite
    .prepare('SELECT COALESCE(SUM(size), 0) total FROM artifacts WHERE tenant_id = ?')
    .get(tenantId) as { total: number };
  return row.total;
}

export async function saveArtifact(
  sqlite: Database.Database,
  cfg: HubConfig,
  host: { id: string; tenant_id: string },
  input: {
    name: string;
    mime: string;
    taskId: string | null;
    expectedSha256: string | null;
    shareHostIds?: string[];
    origin?: 'host' | 'portal';
    stream: NodeJS.ReadableStream;
  },
): Promise<{ artifact: ReturnType<typeof artifactMeta>; sharedWith: string[] }> {
  const limits = artifactLimits(cfg);
  const name = safeArtifactName(input.name);
  const now = new Date();
  const nowIso = now.toISOString();
  if (tenantUsage(sqlite, host.tenant_id, nowIso) >= limits.tenantQuotaBytes) {
    throw new Error('tenant artifact quota exceeded');
  }
  if (input.taskId) {
    const task = sqlite
      .prepare('SELECT id FROM tasks WHERE id = ? AND host_id = ?')
      .get(input.taskId, host.id);
    if (!task) throw new Error('unknown task');
  }

  const tmpDir = join(limits.dir, 'tmp');
  const blobsDir = join(limits.dir, 'blobs');
  mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  mkdirSync(blobsDir, { recursive: true, mode: 0o700 });
  const tmp = join(tmpDir, `${randomBytes(8).toString('hex')}.part`);

  const hash = createHash('sha256');
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _enc, callback) {
      size += chunk.length;
      if (size > limits.maxBytes) {
        callback(new Error(`artifact exceeds ${limits.maxBytes} bytes`));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(input.stream, meter, createWriteStream(tmp, { mode: 0o600 }));
    const sha256 = hash.digest('hex');
    if (input.expectedSha256 && input.expectedSha256.toLowerCase() !== sha256) {
      throw new Error('checksum mismatch');
    }
    const blob = artifactPath(limits, sha256);
    if (existsSync(blob)) {
      unlinkSync(tmp);
    } else {
      const { renameSync } = await import('node:fs');
      renameSync(tmp, blob);
    }
    if (tenantUsage(sqlite, host.tenant_id, nowIso) + size > limits.tenantQuotaBytes) {
      if (!existingBlobRef(sqlite, sha256)) {
        try {
          unlinkSync(blob);
        } catch {
          // best effort
        }
      }
      throw new Error('tenant artifact quota exceeded');
    }

    const id = newId();
    const expiresAt = new Date(now.getTime() + limits.ttlHours * 3600_000).toISOString();
    const sharedWith: string[] = [];
    sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO artifacts (id, tenant_id, host_id, task_id, name, size, sha256, mime, created_at, expires_at, origin)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, host.tenant_id, host.id, input.taskId, name, size, sha256, input.mime, nowIso, expiresAt, input.origin ?? 'host');

      for (const targetId of [...new Set(input.shareHostIds ?? [])]) {
        if (targetId === host.id) continue;
        const target = sqlite
          .prepare('SELECT id FROM hosts WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL')
          .get(host.tenant_id, targetId);
        if (!target) throw new Error('unknown share target');
        sqlite
          .prepare(
            `INSERT INTO artifact_shares (id, artifact_id, target_host_id, created_by_host_id, state, created_at, expires_at)
             VALUES (?, ?, ?, ?, 'available', ?, ?)`,
          )
          .run(newId(), id, targetId, host.id, nowIso, expiresAt);
        sharedWith.push(targetId);
        enqueueOutbox(sqlite, targetId, 'artifact.available', {
          artifactId: id,
          name,
          size,
          sha256,
          expiresAt,
          fromHost: host.id,
        });
      }
    })();

    recordAudit(sqlite, {
      tenantId: host.tenant_id,
      actor: host.id,
      action: 'artifact.upload',
      target: id,
      detail: { name, size, sha256, sharedWith },
    });
    return { artifact: artifactMeta({ id, tenant_id: host.tenant_id, host_id: host.id, task_id: input.taskId, name, size, sha256, mime: input.mime, created_at: nowIso, expires_at: expiresAt, origin: input.origin ?? 'host' }), sharedWith };
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // already moved or removed
    }
    throw err;
  }
}

function existingBlobRef(sqlite: Database.Database, sha256: string): boolean {
  return !!sqlite.prepare('SELECT 1 FROM artifacts WHERE sha256 = ? LIMIT 1').get(sha256);
}

export function artifactOwned(
  sqlite: Database.Database,
  tenantId: string,
  artifactId: string,
): ArtifactRow | null {
  const row = sqlite
    .prepare('SELECT * FROM artifacts WHERE id = ? AND tenant_id = ?')
    .get(artifactId, tenantId) as ArtifactRow | undefined;
  return row ?? null;
}

export function artifactAccessibleToHost(
  sqlite: Database.Database,
  hostId: string,
  artifactId: string,
): ArtifactRow | null {
  const now = new Date().toISOString();
  const row = sqlite
    .prepare(
      `SELECT a.* FROM artifacts a
       WHERE a.id = ? AND a.expires_at > ?
         AND (a.host_id = ? OR EXISTS (
           SELECT 1 FROM artifact_shares s
           WHERE s.artifact_id = a.id AND s.target_host_id = ?
             AND s.state = 'available' AND s.expires_at > ?
         ))`,
    )
    .get(artifactId, now, hostId, hostId, now) as ArtifactRow | undefined;
  return row ?? null;
}

export function listArtifactsForHost(sqlite: Database.Database, hostId: string) {
  const now = new Date().toISOString();
  return sqlite
    .prepare(
      `SELECT a.* FROM artifacts a
       WHERE a.expires_at > ? AND (a.host_id = ? OR EXISTS (
         SELECT 1 FROM artifact_shares s
         WHERE s.artifact_id = a.id AND s.target_host_id = ?
           AND s.state = 'available' AND s.expires_at > ?
       ))
       ORDER BY a.created_at DESC LIMIT 100`,
    )
    .all(now, hostId, hostId, now) as ArtifactRow[];
}

export function listArtifactsForTenant(sqlite: Database.Database, tenantId: string, limit = 100) {
  return sqlite
    .prepare('SELECT * FROM artifacts WHERE tenant_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT ?')
    .all(tenantId, new Date().toISOString(), limit) as ArtifactRow[];
}

export function shareArtifact(
  sqlite: Database.Database,
  host: { id: string; tenant_id: string },
  artifactId: string,
  targetName: string,
): { targetHostId: string } {
  const artifact = artifactOwned(sqlite, host.tenant_id, artifactId);
  if (!artifact || artifact.host_id !== host.id) throw new Error('artifact not found');
  if (artifact.expires_at <= new Date().toISOString()) throw new Error('artifact expired');
  const target = sqlite
    .prepare('SELECT id FROM hosts WHERE tenant_id = ? AND name = ? AND revoked_at IS NULL')
    .get(host.tenant_id, targetName) as { id: string } | undefined;
  if (!target) throw new Error('unknown share target');
  sqlite
    .prepare(
      `INSERT INTO artifact_shares (id, artifact_id, target_host_id, created_by_host_id, state, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'available', ?, ?)`,
    )
    .run(newId(), artifactId, target.id, host.id, new Date().toISOString(), artifact.expires_at);
  enqueueOutbox(sqlite, target.id, 'artifact.available', {
    artifactId,
    name: artifact.name,
    size: artifact.size,
    sha256: artifact.sha256,
    expiresAt: artifact.expires_at,
    fromHost: host.id,
  });
  recordAudit(sqlite, {
    tenantId: host.tenant_id,
    actor: host.id,
    action: 'artifact.share',
    target: artifactId,
    detail: { targetHostId: target.id },
  });
  return { targetHostId: target.id };
}

export function expireArtifacts(sqlite: Database.Database, cfg: HubConfig, now = new Date()): number {
  const nowIso = now.toISOString();
  const limits = artifactLimits(cfg);
  const rows = sqlite
    .prepare('SELECT id, sha256 FROM artifacts WHERE expires_at <= ?')
    .all(nowIso) as { id: string; sha256: string }[];
  for (const row of rows) {
    sqlite.transaction(() => {
      sqlite.prepare('DELETE FROM artifact_shares WHERE artifact_id = ?').run(row.id);
      sqlite.prepare('DELETE FROM artifacts WHERE id = ?').run(row.id);
    })();
    const stillUsed = sqlite.prepare('SELECT 1 FROM artifacts WHERE sha256 = ? LIMIT 1').get(row.sha256);
    if (!stillUsed) {
      try {
        const blob = artifactPath(limits, row.sha256);
        if (existsSync(blob) && statSync(blob).isFile()) unlinkSync(blob);
      } catch {
        // GC retries on the next sweep
      }
    }
  }
  sqlite.prepare("DELETE FROM artifact_shares WHERE expires_at <= ? AND state = 'revoked'").run(nowIso);
  return rows.length;
}
