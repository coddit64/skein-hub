import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { getVersion } from '../version.js';

const ALLOWED = new Set(['skein', 'skein-hub', 'install.sh', 'manifest.json']);

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function ringDir(releaseDir: string, ring: unknown): string {
  if (ring === 'beta') {
    const beta = join(releaseDir, 'beta');
    if (existsSync(beta)) return beta;
  }
  return releaseDir;
}

export async function registerInstallRoutes(app: FastifyInstance): Promise<void> {
  const releaseDir = app.cfg.releaseDir ?? 'dist';

  app.get('/dl/version', async (req, reply) => {
    const ring = (req.query as { ring?: string }).ring;
    const versionFile = join(ringDir(releaseDir, ring), 'version');
    reply.type('text/plain');
    return existsSync(versionFile)
      ? readFileSync(versionFile, 'utf8').trim()
      : getVersion();
  });

  app.get('/dl/manifest.json', async () => {
    const files: Record<string, { sha256: string; size: number }> = {};
    for (const name of ['skein', 'skein-hub']) {
      const path = join(releaseDir, name);
      if (!existsSync(path)) continue;
      files[name] = { sha256: sha256(path), size: statSync(path).size };
    }
    return { version: getVersion(), files };
  });

  app.get('/dl/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    const name = file.endsWith('.sha256') ? file.slice(0, -7) : file;
    if (
      !ALLOWED.has(name) ||
      file !== basename(file) ||
      name !== basename(name) ||
      name.includes('..')
    ) {
      return reply.code(404).send({ error: 'not found' });
    }
    const ring = (req.query as { ring?: string }).ring;
    let root = resolve(releaseDir);
    let path = resolve(root, name);
    if (ring === 'beta') {
      const betaRoot = resolve(releaseDir, 'beta');
      const betaPath = resolve(betaRoot, name);
      if (betaPath === betaRoot || betaPath.startsWith(`${betaRoot}${sep}`)) {
        if (existsSync(betaPath)) {
          root = betaRoot;
          path = betaPath;
        }
      }
    }
    if (path !== root && !path.startsWith(`${root}${sep}`)) {
      return reply.code(404).send({ error: 'not found' });
    }
    if (!existsSync(path)) return reply.code(404).send({ error: 'not found' });
    const info = statSync(path);
    if (!info.isFile() || info.size > 200 * 1024 * 1024) {
      return reply.code(404).send({ error: 'not found' });
    }
    if (file.endsWith('.sha256')) {
      reply.type('text/plain');
      return `${sha256(path)}  ${name}\n`;
    }
    reply.type(name.endsWith('.sh') ? 'text/plain' : 'application/octet-stream');
    return readFileSync(path);
  });

  app.get('/install.sh', async (_req, reply) => {
    const path = join(releaseDir, 'install.sh');
    if (!existsSync(path)) return reply.code(404).send({ error: 'not found' });
    reply.type('text/plain');
    return readFileSync(path, 'utf8').replaceAll('__HUB_URL__', app.cfg.publicUrl);
  });
}
