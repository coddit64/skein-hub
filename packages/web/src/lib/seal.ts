import { initCrypto, sealToHost } from '@skein/shared';

export { keyFingerprint } from '@skein/shared';

export async function sealForHosts(
  hosts: { id: string; pubkey: string }[],
  key: string,
): Promise<{ hostId: string; sealedBlob: string }[]> {
  await initCrypto();
  return hosts.map((host) => ({ hostId: host.id, sealedBlob: sealToHost(host.pubkey, key) }));
}
