import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type Database from 'better-sqlite3';

// Replace with the real vendor public key (SPKI DER, base64) at release time.
export const VENDOR_LICENSE_PUBLIC_KEY = 'PLACEHOLDER_SPKI_DER_BASE64';

export type LicenseClaims = { tenantId: string; seats: number; expiresAt: string };

export type LicenseResult =
  | { ok: true; claims: LicenseClaims }
  | { ok: false; reason: string };

export function licensePayload(claims: LicenseClaims): Buffer {
  return Buffer.from(`${claims.tenantId}|${claims.seats}|${claims.expiresAt}`);
}

export function verifyLicense(
  text: string,
  publicKeyB64: string = VENDOR_LICENSE_PUBLIC_KEY,
): LicenseResult {
  let parsed: { tenantId?: unknown; seats?: unknown; expiresAt?: unknown; signature?: unknown };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    return { ok: false, reason: 'license is not valid JSON' };
  }
  if (
    typeof parsed.tenantId !== 'string' ||
    typeof parsed.seats !== 'number' ||
    typeof parsed.expiresAt !== 'string' ||
    typeof parsed.signature !== 'string'
  ) {
    return { ok: false, reason: 'license fields are invalid' };
  }

  try {
    const key = createPublicKey({
      key: Buffer.from(publicKeyB64, 'base64'),
      format: 'der',
      type: 'spki',
    });
    const claims: LicenseClaims = {
      tenantId: parsed.tenantId,
      seats: parsed.seats,
      expiresAt: parsed.expiresAt,
    };
    const valid = cryptoVerify(null, licensePayload(claims), key, Buffer.from(parsed.signature, 'base64'));
    return valid ? { ok: true, claims } : { ok: false, reason: 'license signature is invalid' };
  } catch {
    return { ok: false, reason: 'license key is not configured or the signature is malformed' };
  }
}

export function installLicense(db: Database.Database, tenantId: string, text: string): LicenseResult {
  const result = verifyLicense(text);
  db.prepare(
    `INSERT INTO settings (tenant_id, key, value) VALUES (?, 'license', ?)
     ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value`,
  ).run(tenantId, JSON.stringify(text));
  return result;
}

export function licenseStatus(
  db: Database.Database,
  tenantId: string,
  now: Date = new Date(),
  publicKeyB64: string = VENDOR_LICENSE_PUBLIC_KEY,
): { present: boolean; valid: boolean; grace: boolean; claims?: LicenseClaims; reason?: string } {
  const row = db
    .prepare("SELECT value FROM settings WHERE tenant_id = ? AND key = 'license'")
    .get(tenantId) as { value: string } | undefined;
  if (!row) return { present: false, valid: false, grace: false };
  const result = verifyLicense(JSON.parse(row.value) as string, publicKeyB64);
  if (!result.ok) return { present: true, valid: false, grace: false, reason: result.reason };
  if (result.claims.tenantId !== tenantId) {
    return { present: true, valid: false, grace: false, reason: 'license belongs to another tenant' };
  }
  const expires = new Date(result.claims.expiresAt).getTime();
  if (!Number.isFinite(expires)) {
    return { present: true, valid: false, grace: false, claims: result.claims, reason: 'invalid expiry' };
  }
  const expired = expires < now.getTime();
  const grace = expired && now.getTime() - expires <= 30 * 86_400_000;
  return { present: true, valid: !expired, grace, claims: result.claims };
}
