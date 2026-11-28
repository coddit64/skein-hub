import { describe, it, expect } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBinary } from '../src/adapters/bins.js';

describe('findBinary', () => {
  it('finds a Claude native install under ~/.claude/local', () => {
    const home = mkdtempSync(join(tmpdir(), 'bins-'));
    mkdirSync(join(home, '.claude/local'), { recursive: true });
    const path = join(home, '.claude/local/claude');
    writeFileSync(path, '', { mode: 0o755 });
    chmodSync(path, 0o755);
    expect(findBinary(home, 'claude')).toBe(path);
  });

  it('returns null when nothing is installed', () => {
    expect(findBinary(mkdtempSync(join(tmpdir(), 'bins-')), 'definitely-missing')).toBeNull();
  });
});
