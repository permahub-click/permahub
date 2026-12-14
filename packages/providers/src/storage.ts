import { checkTags, FREE_UPLOAD } from './free-upload';
import { fetchNativeGateway } from '../../shared/src/native-gateway';
import { boundedBody, digest, https, integer, ProviderError, record, sha256, text } from './validation';
export { ProviderError, sha256 } from './validation';

export const IRYS_SDK = '@irys/upload@0.0.15+@irys/upload-solana@0.1.8';
export const DEVNET_BUNDLER = 'https://devnet.irys.xyz';
export type StorageLocator =
  | { backend: 'irys'; network: 'irys-devnet'; tx_id: string }
  | { backend: 'legacy-arweave'; network: 'arweave'; tx_id: string };
export function parseLocator(value: unknown): StorageLocator {
  const r = record(value, ['backend', 'network', 'tx_id']);
  if (typeof r.tx_id !== 'string' || !/^[A-Za-z0-9_-]{43,44}$/.test(r.tx_id))
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid transaction ID');
  if (r.backend === 'irys' && r.network === 'irys-devnet')
    return { backend: r.backend, network: r.network, tx_id: r.tx_id };
  if (r.backend === 'legacy-arweave' && r.network === 'arweave')
    return { backend: r.backend, network: r.network, tx_id: r.tx_id };
  throw new ProviderError('NETWORK_DISABLED', 'Unsupported storage backend/network');
}
export function encodeLocator(locator: StorageLocator): string {
  const l = parseLocator(locator);
  return l.backend === 'irys' ? `irys:devnet:${l.tx_id}` : l.tx_id;
}
/** Bare historical IDs are explicitly legacy; their length never identifies a native network. */
export function decodeLocator(value: string): StorageLocator {
  return value.startsWith('irys:devnet:')
    ? parseLocator({ backend: 'irys', network: 'irys-devnet', tx_id: value.slice(12) })
    : parseLocator({ backend: 'legacy-arweave', network: 'arweave', tx_id: value });
}
export type NativeReceipt = {
  id: string;
  public: string;
  signature: string;
  deadlineHeight: number;
  timestamp: number;
  version: '1.0.0';
};
export type VerifiedWrite = {
  schema_version: 1;
  locator: StorageLocator;
  sdk: string;
  content_sha256: string;
  size: number;
  receipt: NativeReceipt;
  receipt_sha256: string;
  verified_at: string;
  verification: 'receipt_signature_and_readback';
};
export interface NativeTransaction {
  id: string;
  sign(): Promise<unknown>;
  getRaw(): Uint8Array;
  getPrice(): Promise<{ toFixed(): string }>;
  upload(options?: { getReceiptSignature: true }): Promise<unknown>;
}
export interface NativeSdk {
  url: URL;
  token: string;
  createTransaction(data: Buffer, opts: { tags: { name: string; value: string }[] }): NativeTransaction;
  /** Restore exact previously signed bytes; never create a new transaction on retry. */
  transaction?: { fromRaw(raw: Uint8Array): NativeTransaction };
  getBalance(): Promise<{ toFixed(): string }>;
  getReceipt?(id: string): Promise<unknown>;
  verifyReceipt(receipt: NativeReceipt): Promise<boolean>;
}
export type PreparedWrite = {
  request_sha256: string;
  tx_id: string;
  signed_transaction_base64: string;
  content_sha256: string;
  size: number;
};
export interface WriteJournal {
  /** Must atomically claim the operation, persist signed bytes before I/O, and reject conflicting replays. */
  claim(operation: string, prepared: PreparedWrite): Promise<void | VerifiedWrite>;
  /** Return durable verified evidence before any SDK effect. */
  lookup?(operation: string, requestHash: string): Promise<VerifiedWrite | PreparedWrite | undefined>;
  complete(operation: string, result: VerifiedWrite): Promise<void>;
}
export type NativePolicy = {
  network: 'irys-devnet';
  policy_version: string;
  max_bytes: number;
  max_price_atomic: string;
  receipt_public_keys: readonly string[];
  gateway: string;
};
function atomic(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value))
    throw new ProviderError('PROVIDER_FAILURE', 'Invalid atomic amount');
  return BigInt(value);
}
export function validateNativePolicy(policy: NativePolicy): void {
  if (policy.network !== 'irys-devnet')
    throw new ProviderError('NETWORK_DISABLED', 'Only Irys Devnet writes are enabled');
  text(policy.policy_version);
  integer(policy.max_bytes, 1);
  atomic(policy.max_price_atomic);
  https(policy.gateway);
  if (
    !Array.isArray(policy.receipt_public_keys) ||
    !policy.receipt_public_keys.length ||
    policy.receipt_public_keys.some((k) => typeof k !== 'string' || !/^[A-Za-z0-9_-]{128,1024}$/.test(k))
  )
    throw new ProviderError('POLICY_UNCONFIGURED', 'Trusted Devnet receipt keys are required');
}
function receipt(value: unknown): NativeReceipt {
  // SDK adds verify() and validatorSignatures; retain only the fields its signature verifier actually covers.
  if (!value || typeof value !== 'object') throw new ProviderError('INTEGRITY_MISMATCH', 'Missing native receipt');
  const r = value as Record<string, unknown>;
  if (r.version !== '1.0.0') throw new ProviderError('INTEGRITY_MISMATCH', 'Unsupported receipt version');
  const id = text(r.id);
  parseLocator({ backend: 'irys', network: 'irys-devnet', tx_id: id });
  return {
    id,
    public: text(r.public, 1024),
    signature: text(r.signature, 2048),
    deadlineHeight: integer(r.deadlineHeight),
    timestamp: integer(r.timestamp),
    version: r.version,
  };
}
export function validateNativeSdk(sdk: NativeSdk): void {
  if (
    sdk.url.origin !== DEVNET_BUNDLER ||
    sdk.url.pathname !== '/' ||
    sdk.url.search ||
    sdk.url.hash ||
    sdk.url.username ||
    sdk.url.password ||
    sdk.token !== 'solana'
  )
    throw new ProviderError('NETWORK_DISABLED', 'SDK must use the pinned native Devnet Solana endpoint');
}
export async function admitNativeTransaction(
  sdk: NativeSdk,
  policy: NativePolicy,
  transaction: NativeTransaction,
): Promise<void> {
  // Zero-spend policy uses the provider's small-data upload path. Bound the
  // entire signed DataItem, including signature and tags, not only its payload.
  // Never inspect a wallet balance, fund, or fall back to a paid upload here.
  if (atomic(policy.max_price_atomic) === 0n) {
    if (transaction.getRaw().length > FREE_UPLOAD.signedBytes)
      throw new ProviderError('POLICY_REJECTED', 'Signed upload exceeds the free-tier transaction limit');
    return;
  }
  const price = atomic((await transaction.getPrice()).toFixed());
  if (price > atomic(policy.max_price_atomic))
    throw new ProviderError('POLICY_REJECTED', 'Quoted price exceeds approved write cap');
  if (atomic((await sdk.getBalance()).toFixed()) < price)
    throw new ProviderError(
      'FUNDING_REQUIRED',
      'Existing Devnet upload balance is insufficient; automatic funding is disabled',
    );
}
export async function verifyNativeReceipt(
  sdk: NativeSdk,
  policy: NativePolicy,
  transactionId: string,
  value: unknown,
): Promise<NativeReceipt> {
  const proof = receipt(value);
  if (
    proof.id !== transactionId ||
    !policy.receipt_public_keys.includes(proof.public) ||
    !(await sdk.verifyReceipt(proof))
  )
    throw new ProviderError('INTEGRITY_MISMATCH', 'Receipt ID, trusted key or signature mismatch');
  return proof;
}
export class NativeIrysStorage {
  constructor(
    private sdk: NativeSdk | (() => Promise<NativeSdk>),
    private policy: NativePolicy,
    private journal: WriteJournal,
    private fetcher: typeof fetch = fetch,
    private beforeClaim?: () => Promise<void>,
  ) {
    validateNativePolicy(policy);
    if (typeof sdk !== 'function') validateNativeSdk(sdk);
  }
  async publish(
    operation: string,
    content: Uint8Array,
    expectedDigest: string,
    tags: Record<string, string>,
    reconcileOnly = false,
  ): Promise<VerifiedWrite> {
    text(operation);
    digest(expectedDigest);
    const data = Uint8Array.from(content);
    if (data.length > this.policy.max_bytes)
      throw new ProviderError('PAYLOAD_TOO_LARGE', 'Upload exceeds configured write bound');
    if ((await sha256(data)) !== expectedDigest)
      throw new ProviderError('INTEGRITY_MISMATCH', 'Input content hash mismatch');
    if (
      Object.keys(tags).length > 128 ||
      Object.entries(tags).some(
        ([k, v]) => typeof v !== 'string' || !k.length || Buffer.byteLength(k) + Buffer.byteLength(v) > 4096,
      ) ||
      Buffer.byteLength(JSON.stringify(tags)) > 16384
    )
      throw new ProviderError('INVALID_ARGUMENT', 'Invalid upload tags');
    const normalized = Object.entries({
      ...tags,
      'App-Name': 'Permahub',
      'Permahub-Network': 'irys-devnet',
      'Content-SHA256': expectedDigest,
    })
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => ({ name, value }));
    checkTags(normalized);
    const requestHash = await sha256(
      Buffer.from(JSON.stringify({ expectedDigest, tags: normalized, policy: this.policy.policy_version })),
    );
    const prior = await this.journal.lookup?.(operation, requestHash);
    if (prior && (prior.content_sha256 !== expectedDigest || prior.size !== data.length))
      throw new ProviderError('INTEGRITY_MISMATCH', 'Journal does not match upload bytes');
    if (prior && 'locator' in prior) {
      parseLocator(prior.locator);
      if (!this.policy.receipt_public_keys.includes(receipt(prior.receipt).public))
        throw new ProviderError('INTEGRITY_MISMATCH', 'Journal receipt key no longer trusted');
      return prior;
    }
    if (!prior && reconcileOnly)
      throw new ProviderError(
        'OUTCOME_UNKNOWN',
        'No prior signed transaction for this permit. No upload submitted.',
        'unknown',
      );
    const sdk = typeof this.sdk === 'function' ? await this.sdk() : this.sdk;
    validateNativeSdk(sdk);
    let transaction: NativeTransaction | undefined;
    let locator: StorageLocator;
    if (prior) {
      // A v1 prepared file may already have reached Irys. Never sign or submit on replay.
      locator = parseLocator({ backend: 'irys', network: 'irys-devnet', tx_id: prior.tx_id });
    } else {
      transaction = sdk.createTransaction(Buffer.from(data), { tags: normalized });
      await transaction.sign();
      locator = parseLocator({ backend: 'irys', network: 'irys-devnet', tx_id: transaction.id });
      await admitNativeTransaction(sdk, this.policy, transaction);
      await this.beforeClaim?.();
      const completed = await this.journal.claim(operation, {
        request_sha256: requestHash,
        tx_id: locator.tx_id,
        signed_transaction_base64: Buffer.from(transaction.getRaw()).toString('base64'),
        content_sha256: expectedDigest,
        size: data.length,
      });
      if (completed) return completed;
    }
    try {
      let uploaded: unknown;
      if (!transaction) {
        if (!sdk.getReceipt) throw new ProviderError('OUTCOME_UNKNOWN', 'Receipt lookup unavailable');
        uploaded = await sdk.getReceipt(locator.tx_id);
      } else {
        try {
          uploaded = await transaction.upload({ getReceiptSignature: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : '';
          if (/^402 error:/.test(message)) throw new ProviderError('FUNDING_REQUIRED', 'Provider declined free upload');
          if (/^whilst uploading Irys transaction: 429\b/.test(message))
            throw new ProviderError('RATE_LIMITED', 'Provider rate limited upload');
          if (!sdk.getReceipt) throw error;
          uploaded = await sdk.getReceipt(locator.tx_id);
        }
      }
      const proof = await verifyNativeReceipt(sdk, this.policy, locator.tx_id, uploaded);
      const readback = await readStorage(
        locator,
        expectedDigest,
        data.length,
        { native: this.policy.gateway, legacy: 'https://turbo-gateway.com' },
        this.fetcher,
      );
      if (readback.length !== data.length) throw new ProviderError('INTEGRITY_MISMATCH', 'Readback length mismatch');
      const result: VerifiedWrite = {
        schema_version: 1,
        locator,
        sdk: IRYS_SDK,
        content_sha256: expectedDigest,
        size: data.length,
        receipt: proof,
        receipt_sha256: await sha256(Buffer.from(JSON.stringify(proof))),
        verified_at: new Date().toISOString(),
        verification: 'receipt_signature_and_readback',
      };
      await this.journal.complete(operation, result);
      return result;
    } catch (error) {
      if (process.env.PERMAHUB_DEBUG_UPLOAD === '1')
        console.error(
          'Upload verification diagnostic:',
          error instanceof Error ? error.message.slice(0, 240) : 'unknown',
        );
      throw new ProviderError(
        error instanceof ProviderError ? error.code : 'PROVIDER_UNAVAILABLE',
        `${error instanceof ProviderError ? error.code : 'PROVIDER_UNAVAILABLE'}: Native upload requires reconciliation for ${locator.tx_id}; do not repeat the write`,
        'unknown',
        encodeLocator(locator),
      );
    }
  }
}
/** Read-only compatibility port. Never routes writes or falls back between networks. */
export async function readStorage(
  input: StorageLocator,
  expectedDigest: string,
  maximum: number,
  gateways: { native: string; legacy: string },
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const locator = parseLocator(input);
  digest(expectedDigest);
  integer(maximum);
  const base = https(locator.backend === 'irys' ? gateways.native : gateways.legacy);
  const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  const response =
    locator.backend === 'irys'
      ? await fetchNativeGateway(base.origin, locator.tx_id, fetcher, deadline)
      : await fetcher(`${base.href.replace(/\/$/, '')}/${locator.tx_id}`, {
          redirect: 'error',
          signal: deadline,
          headers: { 'Accept-Encoding': 'identity' },
        });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError('PROVIDER_UNAVAILABLE', `Storage read unavailable (${response.status})`);
  }
  const data = await boundedBody(response, maximum, deadline);
  if ((await sha256(data)) !== expectedDigest)
    throw new ProviderError('INTEGRITY_MISMATCH', 'Storage readback hash mismatch');
  return data;
}
