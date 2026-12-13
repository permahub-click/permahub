import { Uploader } from '@irys/upload';
import { Solana } from '@irys/upload-solana';
import { createPrivateKey } from 'node:crypto';
import { https, ProviderError } from './validation';
import type { NativeSdk } from './storage';

export type UploadKey = { version: 1; algorithm: 'ed25519'; private_key: string; public_key: string };
/** Uses only the separately provisioned storage upload key. No account creation, fund(), or chain transaction calls. */
export async function connectNativeDevnet(key: UploadKey, rpcUrl: string): Promise<NativeSdk> {
  const rpc = https(rpcUrl);
  if (
    key.version !== 1 ||
    key.algorithm !== 'ed25519' ||
    !/^[a-f0-9]{64}$/.test(key.private_key) ||
    !/^[a-f0-9]{64}$/.test(key.public_key)
  )
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid storage upload key');
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(key.private_key, 'hex')]),
    format: 'der',
    type: 'pkcs8',
  });
  if (privateKey.export({ format: 'jwk' }).x !== Buffer.from(key.public_key, 'hex').toString('base64url'))
    throw new ProviderError('INVALID_ARGUMENT', 'Storage upload key pair mismatch');
  const wallet = Buffer.concat([Buffer.from(key.private_key, 'hex'), Buffer.from(key.public_key, 'hex')]);
  const sdk = await Uploader(Solana).withWallet(wallet).withRpc(rpc.href).devnet().timeout(30_000);
  return Object.assign(sdk, { getReceipt: (id: string) => sdk.utils.getReceipt(id) });
}
