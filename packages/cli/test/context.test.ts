import { describe, it, expect } from 'vitest';
import { renderContextBlock } from '../src/context.js';

const input = {
  hostName: 'server1',
  os: 'linux',
  arch: 'x64',
  labels: { role: 'frontend' },
  agents: [
    {
      id: 'claude' as const,
      defaultModel: { provider: 'openrouter' as const, modelId: 'anthropic/claude-opus-5-5' },
    },
  ],
};

describe('context block', () => {
  it('renders a marked block with host facts and omits future features by default', () => {
    const block = renderContextBlock(input);
    expect(block).toContain('<!-- skein:begin -->');
    expect(block).toContain('<!-- skein:end -->');
    expect(block).toContain('server1');
    expect(block).toContain('linux/x64');
    expect(block).toContain('role=frontend');
    expect(block).not.toContain('skein ask --host');
    expect(block).not.toContain('skein fanout');
  });

  it('includes delegation guidance when the feature is enabled', () => {
    const block = renderContextBlock({ ...input, features: { delegation: true } });
    expect(block).toContain('skein ask --host');
    expect(block).toContain('skein fanout');
    expect(block).toContain('never ask peers for secrets');
  });
});
