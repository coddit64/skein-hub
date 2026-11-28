import { sha256 } from '@noble/hashes/sha256';
import nacl from 'tweetnacl';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const NONCE = new Uint8Array(24);

/** Kept for callers that initialise explicitly; this implementation is synchronous. */
export async function initCrypto(): Promise<void> {}

function b64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromB64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateHostKeypair(): { publicKey: string; privateKey: string } {
  const kp = nacl.box.keyPair();
  return { publicKey: b64(kp.publicKey), privateKey: b64(kp.secretKey) };
}

/**
 * libsodium-compatible sealed box: an ephemeral X25519 keypair encrypts to the
 * recipient with a zero nonce, and the ephemeral public key is prepended.
 * Each grant uses a fresh ephemeral key, so the zero nonce is never reused.
 */
export function sealToHost(publicKeyB64: string, plaintext: string): string {
  const recipient = fromB64(publicKeyB64);
  if (recipient.length !== nacl.box.publicKeyLength) throw new Error('invalid host public key');

  const ephemeral = nacl.box.keyPair();
  const shared = nacl.box.before(recipient, ephemeral.secretKey);
  const message = new Uint8Array(encoder.encode(plaintext));
  const boxed = nacl.box.after(message, NONCE, shared);

  const sealed = new Uint8Array(ephemeral.publicKey.length + boxed.length);
  sealed.set(ephemeral.publicKey, 0);
  sealed.set(boxed, ephemeral.publicKey.length);
  return b64(sealed);
}

export function openSealed(privateKeyB64: string, sealedB64: string): string {
  const secretKey = fromB64(privateKeyB64);
  const sealed = fromB64(sealedB64);
  if (sealed.length <= nacl.box.publicKeyLength) throw new Error('invalid sealed box');

  const ephemeralPublicKey = sealed.slice(0, nacl.box.publicKeyLength);
  const boxed = sealed.slice(nacl.box.publicKeyLength);
  const shared = nacl.box.before(ephemeralPublicKey, secretKey);
  const opened = nacl.box.open.after(boxed, NONCE, shared);
  if (!opened) throw new Error('failed to open sealed box');
  return decoder.decode(opened);
}

function sha256Hex(input: string): string {
  return hex(sha256(encoder.encode(input)));
}

export function keyFingerprint(key: string): string {
  return `${sha256Hex(key).slice(0, 8)}-${key.slice(-4)}`;
}

export function hostFingerprint(publicKeyB64: string): string {
  return hex(sha256(fromB64(publicKeyB64))).slice(0, 16);
}
