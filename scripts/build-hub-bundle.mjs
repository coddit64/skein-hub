#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : process.arch;
const name = `skein-hub-${version}-linux-${arch}`;
const stage = join(root, 'dist-hub-bundle', name);

if (!existsSync(join(root, 'dist/skein-hub'))) {
  execFileSync('node', [join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'inherit' });
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(join(root, 'dist/skein-hub'), join(stage, 'skein-hub'));
if (existsSync(join(root, 'dist/web'))) cpSync(join(root, 'dist/web'), join(stage, 'web'), { recursive: true });
if (existsSync(join(root, 'dist/skein'))) cpSync(join(root, 'dist/skein'), join(stage, 'skein'));
if (existsSync(join(root, 'dist/install.sh'))) cpSync(join(root, 'dist/install.sh'), join(stage, 'install.sh'));

writeFileSync(
  join(stage, 'package.json'),
  `${JSON.stringify(
    {
      name: 'skein-hub-bundle',
      version,
      private: true,
      type: 'commonjs',
      dependencies: {
        'better-sqlite3': '^11.7.0',
        argon2: '^0.41.1',
      },
    },
    null,
    2,
  )}\n`,
);

execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
  cwd: stage,
  stdio: 'inherit',
});

const archive = join(root, 'dist-hub-bundle', `${name}.tar.gz`);
execFileSync('tar', ['-czf', archive, '-C', join(root, 'dist-hub-bundle'), name], {
  stdio: 'inherit',
});
console.log(`built ${archive}`);
