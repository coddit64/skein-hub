import { readFileSync } from 'node:fs';

declare const __SKEIN_VERSION__: string | undefined;

export function getVersion(): string {
  if (typeof __SKEIN_VERSION__ !== 'undefined') return __SKEIN_VERSION__;
  const pkg = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { version: string };
  return pkg.version;
}
