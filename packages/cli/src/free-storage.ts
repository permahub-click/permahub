import { join, resolve } from 'node:path';
import { keyDirectory, loadKey } from './keys';
import type { UploadOptions } from '../../providers/src/uploader';
// Public verification key fetched from the pinned Devnet /public endpoint.
const receiptKey = 'x2dVQryQrutE8B-8aGBBu4LHoLide9c5dOEC09-4KjPnieORbvB6_pWPTqtKXPowBcy3BmRkuUiQiDXSB80cd5_TRpC6EUl_WJXUAcVwJb8BnDiOf88_P0lSZmU4_zK1F2O4FPQp_eNvyNVThFGTuF6v6L1sNEneFawHBA2PSTI8KEYuF8kmS0CWcJ-yotX7cgPeyOFWKlghY1qUb5pKmNGhipQE2bUYhgFJdOKcfRJsyqJwDGsjA3XqGbmK5BXUFRRckSha1U4UHAKHlI6UXO4wHXqf8dLoCe_XVz6T9dbj1mwG56QnzB_brzI6z5aPhQq6oMeblOi27pxk8xR--8RZoqm6fwDs_cROleLKKlBRXPQepjF7xZzzS7Z_51KJEwysbExwq9wqh5O-EuTKxJNggIHGS5JsSYx5rlwKeE5H525sxrOALGe4XiK4uO-AffI-ysmVDKKFBfJFlRLS7S0cvZE698rd_TH0pbdianH6yOjTxlM26AJFWR1UmimA3ZAWIWejcN2aoglaTU1W2wKeFGcBUFnz1Z3JA0jOjHNsNEle55XG3tpBBpLLQN7TBWcyZXPCcJbfcZKJlT5RlgwauIseMKder6c-75tlaXzNNKwOMDxcLPqlrM5huzt7MwkBUTz-ftcPnD-CWZWs0MyaFEPCPjEgLloCaIEH_bc';
export function freeStorageOptions(): UploadOptions {
  const directory = keyDirectory();
  return {
    requireFree: true,
    ...(process.env.PERMAHUB_IRYS_CONFIG ? {} : {configuration: {
      policy: {network:'irys-devnet' as const, policy_version:'permahub-free-v1', max_bytes:95_000, max_price_atomic:'0', receipt_public_keys:[receiptKey], gateway:'https://devnet.irys.xyz'},
      rpc_url:'https://api.devnet.solana.com', upload_key_file:join(directory,'upload-key.json'), journal_directory:join(directory,'irys-journal'),
    }}),
    unlockUploadKey: async path => {
      if (resolve(path) !== resolve(directory,'upload-key.json')) throw new Error('Only the dedicated local upload key can be unlocked');
      return loadKey('upload-key.json');
    },
  };
}
