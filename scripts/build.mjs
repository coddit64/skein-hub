import { build } from 'esbuild';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const external = ['better-sqlite3', 'argon2'];

mkdirSync(new URL('../dist', import.meta.url), { recursive: true });
// The repo root is an ESM package; extensionless bundles in dist/ are CJS.
writeFileSync(new URL('../dist/package.json', import.meta.url), '{"type":"commonjs"}\n');
copyFileSync(new URL('../scripts/install.sh', import.meta.url), new URL('../dist/install.sh', import.meta.url));
if (existsSync(new URL('../packages/web/dist/index.html', import.meta.url))) {
  cpSync(new URL('../packages/web/dist', import.meta.url), new URL('../dist/web', import.meta.url), { recursive: true });
}
chmodSync(new URL('../dist/install.sh', import.meta.url), 0o755);

async function bundle(entry, outfile) {
  const out = fileURLToPath(new URL(`../dist/${outfile}`, import.meta.url));
  await build({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    outfile: out,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    sourcemap: false,
    external,
    mainFields: ['module', 'main'],
    define: { __SKEIN_VERSION__: JSON.stringify(version) },
    logLevel: 'silent',
  });
  chmodSync(out, 0o755);
}

await bundle('../packages/cli/src/bin.ts', 'skein');
await bundle('../packages/hub/src/bin/skein-hub.ts', 'skein-hub');
console.log(`built skein ${version} in ${root}/dist`);
