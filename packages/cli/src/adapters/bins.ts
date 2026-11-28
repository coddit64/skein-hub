import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';

/** Finds an executable in the user's known install dirs before falling back to PATH. */
export function findBinary(
  homeDir: string,
  name: string,
  extraDirs: string[] = [],
): string | null {
  const dirs = [
    ...extraDirs,
    join(homeDir, '.local/bin'),
    join(homeDir, '.opencode/bin'),
    join(homeDir, '.claude/local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  for (const dir of dirs) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}
