import { describe, it, expect } from 'vitest';
import { resolveConfigPath } from '../src/config.js';

describe('resolveConfigPath', () => {
  it('honours SKEIN_CONFIG', () => {
    expect(resolveConfigPath({ SKEIN_CONFIG: '/custom/skein.json' })).toBe('/custom/skein.json');
  });

  it('uses XDG_CONFIG_HOME when SKEIN_CONFIG is absent', () => {
    expect(resolveConfigPath({ XDG_CONFIG_HOME: '/xdg', HOME: '/h' })).toBe(
      '/xdg/skein/config.json',
    );
  });

  it('falls back to HOME/.config', () => {
    expect(resolveConfigPath({ HOME: '/h' })).toBe('/h/.config/skein/config.json');
  });
});
