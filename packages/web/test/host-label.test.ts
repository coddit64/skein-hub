import { describe, it, expect } from 'vitest';
import { hostLabel } from '../src/lib/hostLabel.js';

describe('hostLabel', () => {
  it('shows the friendly name with the actual name in brackets', () => {
    expect(hostLabel({ name: 'server1', friendlyName: 'thanos' })).toBe('thanos (server1)');
  });

  it('falls back to the actual name when the friendly name is empty', () => {
    expect(hostLabel({ name: 'server1', friendlyName: null })).toBe('server1');
    expect(hostLabel({ name: 'server1', friendlyName: '  ' })).toBe('server1');
  });
});
