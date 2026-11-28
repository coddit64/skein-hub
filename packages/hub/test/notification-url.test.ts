import { describe, it, expect } from 'vitest';
import { validateNotificationUrl } from '../src/services/notifications.js';

describe('notification URL validation', () => {
  it('rejects IPv4-mapped IPv6 private destinations', async () => {
    for (const url of [
      'http://[::ffff:127.0.0.1]/hook',
      'http://[::ffff:7f00:1]/hook',
      'http://[::ffff:10.0.0.1]/hook',
      'http://[::ffff:a00:1]/hook',
      'http://[::ffff:192.168.0.1]/hook',
    ]) {
      expect(await validateNotificationUrl(url), url).toBe('private destination');
    }
  });

  it('allows public IPv4-mapped addresses and public DNS', async () => {
    expect(await validateNotificationUrl('http://[::ffff:8.8.8.8]/hook')).toBeNull();
    expect(await validateNotificationUrl('https://example.com/hook')).toBeNull();
  });
});
