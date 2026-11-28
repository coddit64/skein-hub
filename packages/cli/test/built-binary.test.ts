import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string })
  .version;

function run(bin: string, args: string[]): string {
  return execFileSync(process.execPath, [join(ROOT, 'dist', bin), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20000,
  }).trim();
}

describe('release bundles', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [join(ROOT, 'scripts/build.mjs')], {
      cwd: ROOT,
      stdio: 'pipe',
      timeout: 60000,
    });
  }, 60000);

  it('prints the version from both binaries', () => {
    expect(run('skein', ['--version'])).toBe(VERSION);
    expect(run('skein-hub', ['--version'])).toBe(VERSION);
  });
});
