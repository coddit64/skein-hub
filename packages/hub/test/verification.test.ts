import { describe, it, expect } from 'vitest';
import { generateOtp, hashOtp, normalizeEmail, verifyOtpHash } from '../src/services/verification.js';
import { createRateLimiter } from '../src/services/rate-limit.js';

it('normalizes email and hashes a code consistently', () => {
  expect(normalizeEmail('  Owner@Acme.Test ')).toBe('owner@acme.test');
  const hash = hashOtp('s'.repeat(32), 'owner@acme.test', '123456');
  expect(verifyOtpHash('s'.repeat(32), 'owner@acme.test', '123456', hash)).toBe(true);
  expect(verifyOtpHash('s'.repeat(32), 'owner@acme.test', '654321', hash)).toBe(false);
});

it('generates a six-digit code', () => {
  expect(generateOtp()).toMatch(/^\d{6}$/);
});

it('limits per key and window', () => {
  const limited = createRateLimiter({ windowMs: 1000, max: 2 });
  expect(limited('a', 0)).toBe(false);
  expect(limited('a', 100)).toBe(false);
  expect(limited('a', 200)).toBe(true);
  expect(limited('b', 200)).toBe(false);
  expect(limited('a', 1200)).toBe(false);
});
