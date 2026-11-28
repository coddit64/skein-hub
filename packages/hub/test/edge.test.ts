import { describe, it, expect } from 'vitest';
import { renderCloudflared, renderNginx } from '../src/ops/edge.js';

describe('edge configs', () => {
  it('renders nginx with websocket and long-poll support', () => {
    const conf = renderNginx({ publicUrl: 'https://hub.example.com' });
    expect(conf).toContain('server_name hub.example.com');
    expect(conf).toContain('proxy_set_header Upgrade $http_upgrade');
    expect(conf).toContain('proxy_set_header Connection "upgrade"');
    expect(conf).toContain('proxy_read_timeout 3600s');
    expect(conf).toContain('proxy_buffering off');
  });

  it('renders a tunnel config that binds to loopback', () => {
    const conf = renderCloudflared({ publicUrl: 'https://hub.example.com' });
    expect(conf).toContain('hostname: hub.example.com');
    expect(conf).toContain('service: http://127.0.0.1:8080');
  });
});
