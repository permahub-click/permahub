import {
  DEVNET_BUNDLER,
  type NativePolicy,
  type NativeReceipt,
  type NativeSdk,
  type NativeTransaction,
  type WriteJournal,
} from '../src/storage';

/** Controlled protocol fixture; deliberately never represented as external provider success. */
export function nativeFixture(data: Uint8Array) {
  const events: string[] = [];
  const proof: NativeReceipt = {
    id: 'a'.repeat(43),
    public: 'p'.repeat(683),
    signature: 's'.repeat(683),
    deadlineHeight: 10,
    timestamp: 1,
    version: '1.0.0',
  };
  const policy: NativePolicy = {
    network: 'irys-devnet',
    policy_version: 'fixture-only',
    max_bytes: 1_000_000,
    max_price_atomic: '10',
    receipt_public_keys: [proof.public],
    gateway: 'https://native-fixture.invalid',
  };
  const transaction: NativeTransaction = {
    id: proof.id,
    async sign() {
      events.push('sign');
    },
    getRaw() {
      return Uint8Array.of(1, 2);
    },
    async getPrice() {
      events.push('quote');
      return { toFixed: () => '1' };
    },
    async upload() {
      events.push('upload');
      return proof;
    },
  };
  const sdk: NativeSdk = {
    url: new URL(DEVNET_BUNDLER),
    token: 'solana',
    createTransaction() {
      return transaction;
    },
    async getBalance() {
      events.push('balance');
      return { toFixed: () => '10' };
    },
    async verifyReceipt() {
      events.push('verify');
      return true;
    },
  };
  const journal: WriteJournal = {
    async claim() {
      events.push('claim');
    },
    async complete() {
      events.push('complete');
    },
  };
  const fetcher = Object.assign(
    async () => {
      events.push('readback');
      return new Response(Buffer.from(data));
    },
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  return { events, proof, policy, transaction, sdk, journal, fetcher };
}
