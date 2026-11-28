import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';

function releaseFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  writeFileSync(join(dir, 'skein'), '#!/bin/sh\necho skein\n');
  writeFileSync(join(dir, 'skein-hub'), '#!/bin/sh\necho hub\n');
  writeFileSync(join(dir, 'install.sh'), '#!/usr/bin/env bash\necho "__HUB_URL__"\n');
  return dir;
}

describe('install endpoints', () => {
  it('serves install.sh, binaries, checksums, and the manifest', async () => {
    const releaseDir = releaseFixture();
    const app = await buildApp({
      port: 0,
      publicUrl: 'https://hub.example.com',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      releaseDir,
    });

    const script = await app.inject({ method: 'GET', url: '/install.sh' });
    expect(script.body).toContain('https://hub.example.com');

    const bin = await app.inject({ method: 'GET', url: '/dl/skein' });
    expect(bin.body).toContain('echo skein');

    const sha = await app.inject({ method: 'GET', url: '/dl/skein.sha256' });
    const expected = createHash('sha256').update(readFileSync(join(releaseDir, 'skein'))).digest('hex');
    expect(sha.body.trim()).toBe(`${expected}  skein`);

    const manifest = await app.inject({ method: 'GET', url: '/dl/manifest.json' });
    expect(manifest.json().files.skein.sha256).toBe(expected);
    expect((await app.inject({ method: 'GET', url: '/dl/../etc/passwd' })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/dl/..%2F..%2Fetc%2Fpasswd.sha256' })).statusCode,
    ).toBe(404);
    await app.close();
  });

  it('serves the beta ring when present and falls back to stable', async () => {
    const releaseDir = releaseFixture();
    mkdirSync(join(releaseDir, 'beta'));
    writeFileSync(join(releaseDir, 'beta', 'version'), '0.2.0\n');
    writeFileSync(join(releaseDir, 'beta', 'skein'), '#!/bin/sh\necho beta\n');
    const app = await buildApp({
      port: 0,
      publicUrl: 'https://hub.example.com',
      dbPath: join(mkdtempSync(join(tmpdir(), 'sk-')), 't.db'),
      sessionSecret: 'x'.repeat(32),
      releaseDir,
    });

    const version = await app.inject({ method: 'GET', url: '/dl/version?ring=beta' });
    expect(version.body.trim()).toBe('0.2.0');

    const bin = await app.inject({ method: 'GET', url: '/dl/skein?ring=beta' });
    expect(bin.body).toContain('echo beta');
    const sha = await app.inject({ method: 'GET', url: '/dl/skein.sha256?ring=beta' });
    const expected = createHash('sha256')
      .update(readFileSync(join(releaseDir, 'beta', 'skein')))
      .digest('hex');
    expect(sha.body.trim()).toBe(`${expected}  skein`);

    // Missing beta files fall back to the stable ring.
    const hub = await app.inject({ method: 'GET', url: '/dl/skein-hub?ring=beta' });
    expect(hub.body).toContain('echo hub');
    const stable = await app.inject({ method: 'GET', url: '/dl/skein' });
    expect(stable.body).toContain('echo skein');
    await app.close();
  });
});
