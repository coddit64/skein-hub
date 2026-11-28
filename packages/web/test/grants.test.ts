import { describe, it, expect } from 'vitest';
import { isGrantHealthy } from '../src/lib/grants.ts';

describe('grant health', () => {
  it('treats active and applied grants as healthy', () => {
    expect(isGrantHealthy('active')).toBe(true);
    expect(isGrantHealthy('applied')).toBe(true);
  });

  it('does not treat failed, revoked or superseded grants as healthy', () => {
    for (const state of ['failed', 'revoked', 'superseded']) {
      expect(isGrantHealthy(state)).toBe(false);
    }
  });
});
