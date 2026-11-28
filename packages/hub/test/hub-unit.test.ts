import { describe, it, expect } from 'vitest';
import { renderHubUnit } from '../src/ops/systemd.js';

describe('hub systemd unit', () => {
  it('renders a hardened service unit', () => {
    const unit = renderHubUnit({
      execPath: '/usr/local/bin/skein-hub',
      envFile: '/etc/skein/hub.env',
      stateDir: '/var/lib/skein',
    });
    expect(unit).toContain('User=skein');
    expect(unit).toContain('EnvironmentFile=/etc/skein/hub.env');
    expect(unit).toContain('ExecStart=/usr/local/bin/skein-hub serve');
    expect(unit).toContain('NoNewPrivileges=true');
    expect(unit).toContain('ProtectSystem=strict');
    expect(unit).toContain('ReadWritePaths=/var/lib/skein');
    expect(unit).not.toContain('__');
  });
});
