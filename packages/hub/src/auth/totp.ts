import { generateSecret, generateURI, verify } from 'otplib';

export function generateTotpSecret(): string {
  return generateSecret();
}

export function totpUri(email: string, secret: string): string {
  return generateURI({ issuer: 'Skein', label: email, secret });
}

export async function verifyTotp(code: string, secret: string): Promise<boolean> {
  try {
    const result = (await verify({ secret, token: code })) as { valid?: boolean };
    return result.valid === true;
  } catch {
    return false;
  }
}
