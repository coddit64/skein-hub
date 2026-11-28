import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashOtp(secret: string, email: string, code: string): string {
  return createHmac('sha256', secret)
    .update(`${normalizeEmail(email)}|${code}`)
    .digest('hex');
}

export function verifyOtpHash(
  secret: string,
  email: string,
  code: string,
  expected: string,
): boolean {
  const given = Buffer.from(hashOtp(secret, email, code), 'hex');
  const wanted = Buffer.from(expected, 'hex');
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
