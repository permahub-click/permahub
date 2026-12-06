import { test, expect } from 'bun:test';
import { generateKeyPairSync, constants, sign } from 'node:crypto';
import { BaseNodeIrys } from '@irys/upload/base';
import { Uploader } from '@irys/upload';
import { Solana } from '@irys/upload-solana';

test('published native SDK exports load and Devnet builder binds the actual endpoint without creating a wallet', () => {
  expect(typeof Uploader).toBe('function');
  expect(typeof Solana).toBe('function');
  const sdk = new BaseNodeIrys({
    url: 'devnet',
    getTokenConfig: async () => {
      throw new Error('No signer provisioned in this test');
    },
  });
  expect(sdk.url.href).toBe('https://devnet.irys.xyz/');
});
test('published SDK receipt verifier accepts a locally signed RSA fixture and rejects tampering', async () => {
  // Ephemeral RSA signature fixture only; no provider wallet, network call or chain transaction.
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sdk = new BaseNodeIrys({
    url: 'devnet',
    getTokenConfig: async () => {
      throw new Error('No signer');
    },
  });
  const receipt = {
    id: 'a'.repeat(43),
    public: keys.publicKey.export({ format: 'jwk' }).n!,
    signature: '',
    deadlineHeight: 10,
    timestamp: 1,
    version: '1.0.0' as const,
  };
  const b = sdk.bundles;
  // This is the verifier's actual published domain separator, retained for compatibility by the SDK.
  const data = await b.deepHash(
    ['Bundlr', receipt.version, receipt.id, String(receipt.deadlineHeight), String(receipt.timestamp)].map((s) =>
      b.stringToBuffer(s),
    ),
  );
  receipt.signature = sign('sha256', data, {
    key: keys.privateKey,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32,
  }).toString('base64url');
  expect(await sdk.verifyReceipt(receipt)).toBe(true);
  expect(await sdk.verifyReceipt({ ...receipt, id: 'b'.repeat(43) })).toBe(false);
});
