import { describe, it, expect, beforeAll } from 'vitest';
import { initCrypto, generateHostKeypair, sealToHost, openSealed, keyFingerprint, hostFingerprint } from '../src/crypto.js';

beforeAll(async () => {
  await initCrypto();
});

describe('sealed grants', () => {
  it('round-trips a provider key to the host', () => {
    const { publicKey, privateKey } = generateHostKeypair();
    const sealed = sealToHost(publicKey, 'sk-or-secret');
    expect(sealed).not.toContain('sk-or-secret');
    expect(openSealed(privateKey, sealed)).toBe('sk-or-secret');
  });

  it('cannot be opened with another host key', () => {
    const a = generateHostKeypair();
    const b = generateHostKeypair();
    const sealed = sealToHost(a.publicKey, 'secret');
    expect(() => openSealed(b.privateKey, sealed)).toThrow();
  });

  it('fingerprints without revealing the key', () => {
    const fp = keyFingerprint('sk-or-abcdefgh1234');
    expect(fp).toMatch(/^[0-9a-f]{8}-1234$/);
    expect(fp).not.toContain('abcdefgh');
    const { publicKey } = generateHostKeypair();
    expect(hostFingerprint(publicKey)).toMatch(/^[0-9a-f]{16}$/);
  });
});
