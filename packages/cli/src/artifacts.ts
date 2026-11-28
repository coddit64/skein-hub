import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import type { DaemonConfig } from './config.js';
import { resolveConfigPath } from './config.js';

export type UploadedArtifact = {
  artifact: {
    id: string;
    hostId: string;
    taskId: string | null;
    name: string;
    size: number;
    sha256: string;
    mime: string;
    createdAt: string;
    expiresAt: string;
  };
  sharedWith: string[];
};

function requestOptions(cfg: DaemonConfig, path: string, method: string, headers: Record<string, string | number> = {}) {
  const url = new URL(path, cfg.hubUrl);
  const mod = url.protocol === 'https:' ? https : http;
  return {
    mod,
    options: {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method,
      headers: { authorization: `Bearer ${cfg.hostToken}`, ...headers },
      timeout: 120_000,
    } satisfies http.RequestOptions,
  };
}

function requestJson<T>(
  cfg: DaemonConfig,
  path: string,
  method: string,
  headers: Record<string, string | number> = {},
  body?: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const { mod, options } = requestOptions(cfg, path, method, {
      ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}),
      ...headers,
    });
    const req = mod.request(options, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        let parsed: unknown = {};
        try {
          parsed = data ? JSON.parse(data) : {};
        } catch {
          // keep empty
        }
        if (!res.statusCode || res.statusCode >= 400) {
          const message =
            typeof parsed === 'object' && parsed && 'error' in parsed
              ? String((parsed as { error: unknown }).error)
              : `hub returned ${res.statusCode}`;
          reject(new Error(message));
          return;
        }
        resolve(parsed as T);
      });
    });
    req.on('timeout', () => req.destroy(new Error('artifact request timed out')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

export async function uploadArtifact(
  cfg: DaemonConfig,
  filePath: string,
  opts: { shareTo?: string | null; taskId?: string | null } = {},
): Promise<UploadedArtifact> {
  const stat = statSync(filePath);
  if (!stat.isFile()) throw new Error('artifact path is not a file');
  const name = basename(filePath);
  const { mod, options } = requestOptions(cfg, '/api/v1/host/artifacts', 'POST', {
    'content-type': 'application/octet-stream',
    'content-length': stat.size,
    'x-skein-name': encodeURIComponent(name),
    'x-skein-mime': 'application/octet-stream',
    ...(opts.taskId ?? process.env.SKEIN_TASK_ID
      ? { 'x-skein-task-id': opts.taskId ?? process.env.SKEIN_TASK_ID! }
      : {}),
    ...(opts.shareTo ? { 'x-skein-share-to': encodeURIComponent(opts.shareTo) } : {}),
  });
  return new Promise((resolve, reject) => {
    const req = mod.request(options, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data) as UploadedArtifact & { error?: string };
          if (!res.statusCode || res.statusCode >= 400) {
            reject(new Error(parsed.error ?? `hub returned ${res.statusCode}`));
            return;
          }
          resolve(parsed);
        } catch {
          reject(new Error('invalid upload response'));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('artifact upload timed out')));
    req.on('error', reject);
    createReadStream(filePath).pipe(req);
  });
}

export function artifactCacheDir(): string {
  return join(dirname(resolveConfigPath()), 'artifacts');
}

function filenameFromHeader(value: string | string[] | undefined, fallback: string): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(raw)?.[1];
  if (encoded) {
    try {
      return basename(decodeURIComponent(encoded));
    } catch {
      // fall through
    }
  }
  return fallback;
}

export async function downloadArtifact(
  cfg: DaemonConfig,
  artifactId: string,
  destDir = process.cwd(),
): Promise<string> {
  const { mod, options } = requestOptions(cfg, `/api/v1/host/artifacts/${artifactId}`, 'GET');
  return new Promise((resolve, reject) => {
    const req = mod.request(options, (res) => {
      if (!res.statusCode || res.statusCode >= 400) {
        res.resume();
        reject(new Error(`artifact download returned ${res.statusCode}`));
        return;
      }
      const name = filenameFromHeader(res.headers['content-disposition'], artifactId);
      const target = join(destDir, name);
      mkdirSync(destDir, { recursive: true, mode: 0o700 });
      const tmp = `${target}.${process.pid}.part`;
      const hash = createHash('sha256');
      const out = createWriteStream(tmp, { mode: 0o600 });
      res.on('data', (chunk: Buffer) => hash.update(chunk));
      res.pipe(out);
      out.on('finish', () => {
        const expected = String(res.headers['x-skein-sha256'] ?? '');
        const actual = hash.digest('hex');
        if (expected && expected !== actual) {
          try {
            unlinkSync(tmp);
          } catch {
            // ignore
          }
          reject(new Error('artifact checksum mismatch'));
          return;
        }
        if (existsSync(target)) {
          try {
            unlinkSync(target);
          } catch {
            // overwrite below
          }
        }
        try {
          renameSync(tmp, target);
          resolve(target);
        } catch (err) {
          reject(err);
        }
      });
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('artifact download timed out')));
    req.on('error', reject);
    req.end();
  });
}

export async function listArtifacts(cfg: DaemonConfig): Promise<UploadedArtifact['artifact'][]> {
  const res = await requestJson<{ artifacts: UploadedArtifact['artifact'][] }>(
    cfg,
    '/api/v1/host/artifacts',
    'GET',
  );
  return res.artifacts;
}
