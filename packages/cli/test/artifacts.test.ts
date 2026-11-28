import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { downloadArtifact, uploadArtifact } from '../src/artifacts.js';
import type { DaemonConfig } from '../src/config.js';

async function hub() {
  const seen: { headers: Record<string, unknown>; body: Buffer }[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      seen.push({ headers: req.headers, body });
      if (req.method === 'POST') {
        const sha = createHash('sha256').update(body).digest('hex');
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            artifact: {
              id: 'a1',
              hostId: 'h1',
              taskId: null,
              name: decodeURIComponent(String(req.headers['x-skein-name'])),
              size: body.length,
              sha256: sha,
              mime: 'application/octet-stream',
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
            sharedWith: [],
          }),
        );
        return;
      }
      const payload = Buffer.from('downloaded body');
      res.setHeader('content-type', 'application/octet-stream');
      res.setHeader('content-length', payload.length);
      res.setHeader(
        'x-skein-sha256',
        req.url?.endsWith('/bad')
          ? '0'.repeat(64)
          : createHash('sha256').update(payload).digest('hex'),
      );
      res.setHeader('content-disposition', "attachment; filename*=UTF-8''report.txt");
      res.end(payload);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const cfg: DaemonConfig = {
    hubUrl: `http://127.0.0.1:${address.port}`,
    hostId: 'h1',
    hostToken: 'token',
    publicKey: '',
    privateKey: '',
  };
  return { server, seen, cfg };
}

describe('artifact CLI helpers', () => {
  it('streams an upload with name/share headers and verifies downloads', async () => {
    const { server, seen, cfg } = await hub();
    const dir = mkdtempSync(join(tmpdir(), 'skein-cli-'));
    const file = join(dir, 'report.txt');
    writeFileSync(file, 'upload body');
    const uploaded = await uploadArtifact(cfg, file, { shareTo: 'server2', taskId: 't1' });
    expect(uploaded.artifact.name).toBe('report.txt');
    expect(seen[0].headers['x-skein-share-to']).toBe('server2');
    expect(seen[0].headers['x-skein-task-id']).toBe('t1');
    expect(seen[0].body.toString()).toBe('upload body');

    const outDir = mkdtempSync(join(tmpdir(), 'skein-pull-'));
    const path = await downloadArtifact(cfg, 'a1', outDir);
    expect(path).toBe(join(outDir, 'report.txt'));
    expect(readFileSync(path, 'utf8')).toBe('downloaded body');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects a download with a bad checksum', async () => {
    const { server, cfg } = await hub();
    const outDir = mkdtempSync(join(tmpdir(), 'skein-pull-'));
    await expect(downloadArtifact(cfg, 'bad', outDir)).rejects.toThrow('checksum mismatch');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
