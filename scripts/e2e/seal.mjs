import { createHash } from 'node:crypto';
import nacl from 'tweetnacl';

const [hostPubB64, key] = process.argv.slice(2);
if (!hostPubB64 || !key) {
  console.error('usage: seal.mjs <hostPubB64> <providerKey>');
  process.exit(2);
}

const pub = Buffer.from(hostPubB64, 'base64');
const ephemeral = nacl.box.keyPair();
const shared = nacl.box.before(new Uint8Array(pub), ephemeral.secretKey);
const nonce = new Uint8Array(24);
const boxed = nacl.box.after(new TextEncoder().encode(key), nonce, shared);
const sealed = Buffer.concat([Buffer.from(ephemeral.publicKey), Buffer.from(boxed)]);
const fingerprint = createHash('sha256').update(pub).digest('hex').slice(0, 16);

console.log(
  JSON.stringify({ sealedBlob: sealed.toString('base64'), fingerprint, hostPubB64 }),
);
