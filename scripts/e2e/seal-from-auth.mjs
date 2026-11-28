import { createHash } from 'node:crypto';
import nacl from 'tweetnacl';

const [provider, hostPubB64] = process.argv.slice(2);
if (!provider || !hostPubB64) {
  console.error('usage: seal-from-auth.mjs <provider> <hostPubB64> < auth.json');
  process.exit(2);
}
let input = '';
for await (const chunk of process.stdin) input += chunk;
const auth = JSON.parse(input);
const key = auth[provider]?.key;
if (!key) {
  console.error(`provider ${provider} not present`);
  process.exit(1);
}
const pub = Buffer.from(hostPubB64, 'base64');
const ephemeral = nacl.box.keyPair();
const shared = nacl.box.before(new Uint8Array(pub), ephemeral.secretKey);
const boxed = nacl.box.after(new TextEncoder().encode(key), new Uint8Array(24), shared);
const sealed = Buffer.concat([Buffer.from(ephemeral.publicKey), Buffer.from(boxed)]);
console.log(
  JSON.stringify({
    sealedBlob: sealed.toString('base64'),
    fingerprint: createHash('sha256').update(pub).digest('hex').slice(0, 16),
  }),
);
