import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';

export const signaturePath = 'dela.signature.json';
export const maxFiles = 2048;
export const maxBytes = 64 * 1024 * 1024;
export const digest = (input: Uint8Array | string) =>
  createHash('sha256').update(input).digest('hex');
export function signedContent(files: ReadonlyMap<string, Uint8Array>) {
  return Buffer.from(
    JSON.stringify([...files.keys()].sort().map((path) => [path, digest(files.get(path)!)])),
  );
}
export function signature(files: ReadonlyMap<string, Uint8Array>, privateKey: KeyObject) {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('需要 Ed25519 签名密钥');
  return Buffer.from(
    JSON.stringify({
      key: createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64'),
      signature: sign(null, signedContent(files), privateKey).toString('base64'),
    }),
  );
}
export function verifyFiles(files: ReadonlyMap<string, Uint8Array>, proof: Uint8Array) {
  const envelope = z
    .strictObject({ key: z.base64().max(256), signature: z.base64().max(256) })
    .parse(JSON.parse(Buffer.from(proof).toString('utf8')));
  const key = createPublicKey({
    key: Buffer.from(envelope.key, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const message = signedContent(files);
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, message, key, Buffer.from(envelope.signature, 'base64'))
  )
    throw new Error('应用签名无效');
  return {
    publisher: digest(key.export({ type: 'spki', format: 'der' })),
    revision: digest(message),
  };
}
