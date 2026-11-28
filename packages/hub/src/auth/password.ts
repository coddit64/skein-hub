import argon2 from 'argon2';

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password);
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password).catch(() => false);
}

let dummyHash: Promise<string> | undefined;

/**
 * Verifies against a dummy hash when the account does not exist, so a missing
 * user and a wrong password take the same work (no timing-based enumeration).
 */
export async function verifyPasswordOrDummy(
  hash: string | null,
  password: string,
): Promise<boolean> {
  const target = hash ?? (dummyHash ??= argon2.hash('skein-dummy-credential-not-a-user'));
  const ok = await verifyPassword(await target, password);
  return ok && hash !== null;
}
