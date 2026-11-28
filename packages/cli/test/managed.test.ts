import { describe, it, expect } from 'vitest';
import { replaceManagedBlock } from '../src/adapters/managed.js';

describe('managed block', () => {
  it('inserts the block literally, without replacement-pattern expansion', () => {
    const out = replaceManagedBlock(
      '<!-- skein:begin -->\nold\n<!-- skein:end -->',
      '<!-- skein:begin -->\nnew $& $1\n<!-- skein:end -->',
    );
    expect(out).toContain('new $& $1');
  });

  it('normalises nested markers to a single managed region', () => {
    const out = replaceManagedBlock(
      '',
      '<!-- skein:begin -->\nA\n<!-- skein:end -->\n<!-- skein:begin -->\nB\n<!-- skein:end -->',
    );
    expect(out.match(/skein:begin/g)).toHaveLength(1);
    expect(out.match(/skein:end/g)).toHaveLength(1);
    expect(out).toContain('A');
    expect(out).toContain('B');
  });
});
