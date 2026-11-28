import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillPack } from '@skein/shared';
import { isInside, safeWriteFile } from './fs-safe.js';

export function writeSkillPacks(root: string, packs: SkillPack[]): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const wanted = new Set(packs.map((pack) => `skein-${pack.id}`));
  for (const entry of readdirSync(root)) {
    if (entry.startsWith('skein-') && !wanted.has(entry)) {
      rmSync(join(root, entry), { recursive: true, force: true });
    }
  }
  for (const pack of packs) {
    const dir = join(root, `skein-${pack.id}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const frontmatter = [
      '---',
      `name: ${JSON.stringify(pack.name)}`,
      `description: ${JSON.stringify(pack.description)}`,
      '---',
      '',
      pack.body.trim(),
      '',
    ].join('\n');
    safeWriteFile(join(dir, 'SKILL.md'), frontmatter);
    for (const file of pack.files) {
      const path = join(dir, file.path);
      if (!isInside(dir, path)) throw new Error(`invalid skill path: ${file.path}`);
      safeWriteFile(path, file.content);
    }
  }
}
