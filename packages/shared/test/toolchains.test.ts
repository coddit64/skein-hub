import { describe, it, expect } from 'vitest';
import { resolveInstallCommand, type Toolchains } from '../src/toolchains.js';

const toolchains: Toolchains = {
  commands: { claude: 'default', opencode: '', pi: '' },
  archCommands: { x64: { claude: 'x64-only' }, arm64: { claude: 'arm64-only' } },
};

describe('toolchain resolution', () => {
  it('prefers the host architecture override', () => {
    expect(resolveInstallCommand(toolchains, 'claude', 'x64')).toBe('x64-only');
    expect(resolveInstallCommand(toolchains, 'claude', 'arm64')).toBe('arm64-only');
  });

  it('falls back to the default for unsupported architectures', () => {
    expect(resolveInstallCommand(toolchains, 'claude', 'arm')).toBe('default');
    expect(resolveInstallCommand(toolchains, 'opencode', 'x64')).toBe('');
    expect(resolveInstallCommand(null, 'claude', 'x64')).toBe('');
  });
});
