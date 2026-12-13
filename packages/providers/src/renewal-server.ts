import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {
  admitNativeTransaction,
  readStorage,
  validateNativePolicy,
  validateNativeSdk,
  verifyNativeReceipt,
  type NativePolicy,
  type NativeSdk,
  type NativeTransaction,
} from './storage';
import { digest, https, integer, ProviderError, record, sha256, text } from './validation';
import { RenewalJournal, type RenewalStage } from './renewal-journal';

export interface RenewalServerOptions {
  sdk: NativeSdk;
  policy: NativePolicy;
  authToken: string;
  /** Durable, private SQLite journal; required before any signing/publication. */
  journal: RenewalJournal;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}
interface RenewalContentInput {
  path: string;
  locator: string;
  sha256: string;
  size: number;
}
const wireContent = (value: unknown): RenewalContentInput => {
  const item = record(value, ['path', 'locator', 'sha256', 'size']);
  const path = text(item.path, 512),
    locator = text(item.locator, 43);
  if (
    path.startsWith('/') ||
    /[\x00-\x20\\?#%]/.test(path) ||
    path.split('/').some((p) => !p || p === '.' || p === '..') ||
    !/^[A-Za-z0-9_-]{43,44}$/.test(locator)
  )
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid renewal content path or locator');
  return { path, locator, sha256: digest(item.sha256), size: integer(item.size) };
};
function contents(value: unknown, maximum: number): RenewalContentInput[] {
  if (!Array.isArray(value) || !value.length || value.length > 128)
    throw new ProviderError('INVALID_ARGUMENT', 'Expected 1–128 renewal contents');
  const result = value.map(wireContent).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const total = result.reduce((n, c) => n + c.size, 0);
  if (new Set(result.map((c) => c.path)).size !== result.length || !Number.isSafeInteger(total) || total > maximum)
    throw new ProviderError('PAYLOAD_TOO_LARGE', 'Renewal content set exceeds bound or repeats paths');
  return result;
}
const stageContents = (stage: RenewalStage): RenewalContentInput[] =>
  stage.assets.map(({ path, locator, sha256, size }) => ({ path, locator, sha256, size }));
// Provider manifests are canonical wire documents. Bare control-plane digests
// are translated exclusively in the Worker adapter, including manifest hashing.
const manifestDigest = (items: RenewalContentInput[]) =>
  sha256(
    Buffer.from(
      JSON.stringify(items.map((c) => ({ locator: c.locator, path: c.path, sha256: c.sha256, size: c.size }))),
    ),
  );
async function readJsonBody(req: IncomingMessage, signal: AbortSignal, maxBytes = 1_048_576): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  const destroy = () => req.destroy();
  signal.addEventListener('abort', destroy, { once: true });
  try {
    for await (const chunk of req) {
      if (signal.aborted) throw new ProviderError('PROVIDER_UNAVAILABLE', 'Request timed out');
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) throw new ProviderError('PAYLOAD_TOO_LARGE', 'Request body exceeds limit');
      chunks.push(buf);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new ProviderError('INVALID_ARGUMENT', 'Invalid JSON request');
    }
  } finally {
    signal.removeEventListener('abort', destroy);
  }
}
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.destroyed || res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}
async function bounded<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new ProviderError('PROVIDER_UNAVAILABLE', 'Publisher deadline exceeded', 'unknown');
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new ProviderError('PROVIDER_UNAVAILABLE', 'Publisher deadline exceeded', 'unknown'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
export function createRenewalPublisherServer(options: RenewalServerOptions) {
  const { sdk, policy, authToken, journal, fetcher = fetch } = options;
  validateNativePolicy(policy);
  validateNativeSdk(sdk);
  if (!authToken || !journal)
    throw new ProviderError('POLICY_UNCONFIGURED', 'Private token and durable renewal journal required');
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000)
    throw new ProviderError('POLICY_UNCONFIGURED', 'Invalid renewal publisher deadline');
  const expected = Buffer.from(`Bearer ${authToken}`);
  let inFlight = 0;
  const preparing = new Set<string>();
  async function verifyReadback(stage: RenewalStage, asset: RenewalStage['assets'][number], signal: AbortSignal) {
    if (!asset.receipt) throw new ProviderError('OUTCOME_UNKNOWN', 'Receipt missing', 'unknown');
    const bytes = await bounded(
      readStorage(
        { backend: 'irys', network: 'irys-devnet', tx_id: asset.locator },
        asset.sha256,
        asset.size,
        { native: policy.gateway, legacy: 'https://turbo-gateway.com' },
        fetcher,
        signal,
      ),
      signal,
    );
    if (bytes.length !== asset.size) throw new ProviderError('INTEGRITY_MISMATCH', 'Published readback size differs');
    journal.recordAsset(stage, asset.locator, asset.receipt, true);
  }
  async function complete(stage: RenewalStage) {
    const receipts = await Promise.all(stage.assets.map((asset) => sha256(Buffer.from(JSON.stringify(asset.receipt)))));
    const receiptRef = `irys-receipt:${await sha256(Buffer.from(JSON.stringify({ generationId: stage.generationId, manifestSha256: stage.manifestSha256, receipts })))}`;
    journal.complete(stage, receiptRef);
    return receiptRef;
  }
  async function reconcileStage(stage: RenewalStage, signal: AbortSignal) {
    if (stage.state === 'verified') return stage.receiptRef;
    if (stage.assets.some((asset) => !asset.receipt)) return undefined;
    for (const asset of stage.assets) {
      await bounded(verifyNativeReceipt(sdk, policy, asset.locator, asset.receipt), signal);
      if (!asset.readbackVerified) await verifyReadback(stage, asset, signal);
    }
    return complete(stage);
  }
  const server = createServer(async (req, res) => {
    if (inFlight >= 8) return sendJson(res, 503, { error: 'Publisher busy' });
    inFlight++;
    let preparingSource: string | undefined;
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const supplied = Buffer.from(req.headers.authorization ?? '');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
        return sendJson(res, 401, { error: 'Unauthorized' });
      if (!['/prepare', '/publish', '/status'].includes(req.url ?? ''))
        return sendJson(res, 404, { error: 'Not found' });
      const raw = await readJsonBody(req, controller.signal);
      if (req.url === '/status') {
        const body = record(raw, ['generation_id', 'manifest_sha256']);
        const generationId = text(body.generation_id, 128),
          manifest = digest(body.manifest_sha256);
        const stage = journal.publication(generationId);
        if (!stage) return sendJson(res, 200, { status: 'not_found' });
        if (stage.manifestSha256 !== manifest)
          throw new ProviderError('IDEMPOTENCY_CONFLICT', 'Publication intent differs');
        const receiptRef = await reconcileStage(stage, controller.signal).catch(() => undefined);
        return sendJson(res, 200, receiptRef ? { status: 'verified', receiptRef } : { status: 'unknown' });
      }
      if (req.url === '/prepare') {
        const body = record(raw, [
          'source_generation_id',
          'resource_id',
          'source_manifest_sha256',
          'gateway',
          'contents',
        ]);
        const sourceId = text(body.source_generation_id, 128),
          resourceId = text(body.resource_id, 128);
        const sourceManifest = digest(body.source_manifest_sha256),
          gateway = https(body.gateway).href;
        // A caller holding publisher credentials still cannot choose a new fetch authority.
        if (gateway !== https(policy.gateway).href)
          throw new ProviderError('POLICY_REJECTED', 'Source gateway does not match approved policy');
        const input = contents(body.contents, policy.max_bytes);
        if ((await manifestDigest(input)) !== sourceManifest)
          throw new ProviderError('INTEGRITY_MISMATCH', 'Source manifest differs');
        const requestHash = await sha256(
          Buffer.from(
            JSON.stringify({ sourceId, resourceId, sourceManifest, gateway, input, policy: policy.policy_version }),
          ),
        );
        journal.expirePrepared(Math.floor(Date.now() / 1000));
        const prior = journal.get(sourceId);
        if (prior) {
          if (prior.requestHash !== requestHash)
            throw new ProviderError('IDEMPOTENCY_CONFLICT', 'Renewal source intent differs');
          const current =
            prior.state === 'prepared' ? journal.refresh(prior, Math.floor(Date.now() / 1000) + 3600) : prior;
          return sendJson(res, 200, { contents: stageContents(current) });
        }
        if (preparing.has(sourceId)) return sendJson(res, 503, { error: 'Preparation in progress' });
        preparing.add(sourceId);
        preparingSource = sourceId;
        const assets: RenewalStage['assets'] = [];
        for (const item of input) {
          const bytes = await bounded(
            readStorage(
              { backend: 'irys', network: 'irys-devnet', tx_id: item.locator },
              item.sha256,
              item.size,
              { native: gateway, legacy: 'https://turbo-gateway.com' },
              fetcher,
              controller.signal,
            ),
            controller.signal,
          );
          if (bytes.length !== item.size) throw new ProviderError('INTEGRITY_MISMATCH', 'Source size differs');
          const tx = sdk.createTransaction(Buffer.from(bytes), {
            tags: [
              { name: 'App-Name', value: 'Permahub' },
              { name: 'Permahub-Network', value: 'irys-devnet' },
              { name: 'Permahub-Resource', value: resourceId },
              { name: 'Permahub-Renewal-Source', value: sourceId },
              { name: 'Content-SHA256', value: item.sha256 },
              { name: 'Permahub-Path', value: item.path },
            ],
          });
          await bounded(tx.sign(), controller.signal);
          if (!/^[A-Za-z0-9_-]{43,44}$/.test(tx.id))
            throw new ProviderError('INTEGRITY_MISMATCH', 'Invalid signed transaction identity');
          await bounded(admitNativeTransaction(sdk, policy, tx), controller.signal);
          assets.push({
            path: item.path,
            sha256: item.sha256,
            size: item.size,
            locator: tx.id,
            signedTransaction: Buffer.from(tx.getRaw()).toString('base64'),
          });
        }
        if (new Set(assets.map((asset) => asset.locator)).size !== assets.length)
          throw new ProviderError('INTEGRITY_MISMATCH', 'Signed transaction identities repeat');
        const stage = journal.prepared({
          sourceId,
          requestHash,
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          assets,
          state: 'prepared',
        });
        return sendJson(res, 200, { contents: stageContents(stage) });
      }
      const body = record(raw, ['generation_id', 'manifest_sha256', 'contents']);
      const generationId = text(body.generation_id, 128),
        manifestSha256 = digest(body.manifest_sha256);
      const input = contents(body.contents, policy.max_bytes);
      if ((await manifestDigest(input)) !== manifestSha256)
        throw new ProviderError('INTEGRITY_MISMATCH', 'Publication manifest differs');
      const stage = journal.find(input.map((c) => c.locator));
      if (!stage || JSON.stringify(stageContents(stage)) !== JSON.stringify(input))
        throw new ProviderError('RESOURCE_NOT_FOUND', 'No exact staged content set');
      if (stage.generationId && (stage.generationId !== generationId || stage.manifestSha256 !== manifestSha256))
        throw new ProviderError('IDEMPOTENCY_CONFLICT', 'Publication intent differs');
      if (stage.state === 'verified') return sendJson(res, 200, { receiptRef: stage.receiptRef });
      if (stage.state !== 'prepared')
        throw new ProviderError('OUTCOME_UNKNOWN', 'Publication requires reconciliation; never resubmit', 'unknown');
      if (!sdk.transaction)
        throw new ProviderError('POLICY_UNCONFIGURED', 'SDK cannot restore durable signed transactions');
      const transactions: NativeTransaction[] = stage.assets.map((asset) => {
        const tx = sdk.transaction!.fromRaw(Buffer.from(asset.signedTransaction, 'base64'));
        if (tx.id !== asset.locator) throw new ProviderError('INTEGRITY_MISMATCH', 'Restored transaction differs');
        return tx;
      });
      for (const tx of transactions) await bounded(admitNativeTransaction(sdk, policy, tx), controller.signal);
      const attempted = journal.claim(stage, generationId, manifestSha256, Math.floor(Date.now() / 1000));
      try {
        for (let i = 0; i < transactions.length; i++) {
          const tx = transactions[i]!,
            asset = stage.assets[i]!;
          // Check before invoking the mutation: passing tx.upload() as an
          // argument would start an effect even when the deadline already expired.
          if (controller.signal.aborted)
            throw new ProviderError('OUTCOME_UNKNOWN', 'Publication deadline exceeded', 'unknown');
          const uploaded = await bounded(tx.upload(), controller.signal);
          const proof = await bounded(verifyNativeReceipt(sdk, policy, tx.id, uploaded), controller.signal);
          journal.recordAsset(attempted, tx.id, proof);
          asset.receipt = proof;
          await verifyReadback(attempted, asset, controller.signal);
        }
        const receiptRef = await complete(attempted);
        return sendJson(res, 200, { receiptRef });
      } catch {
        throw new ProviderError('OUTCOME_UNKNOWN', 'Publication requires reconciliation; never resubmit', 'unknown');
      }
    } catch (error) {
      const known = error instanceof ProviderError;
      const status = known
        ? error.code === 'PAYLOAD_TOO_LARGE'
          ? 413
          : error.code === 'OUTCOME_UNKNOWN'
            ? 503
            : 422
        : 500;
      sendJson(res, status, {
        error: {
          code: known ? error.code : 'INTERNAL_ERROR',
          message: known ? error.message : 'Publisher request failed',
          outcome: known ? error.outcome : 'unknown',
        },
      });
    } finally {
      clearTimeout(timer);
      inFlight--;
      if (preparingSource !== undefined) preparing.delete(preparingSource);
    }
  });
  server.requestTimeout = timeoutMs;
  server.headersTimeout = timeoutMs;
  return server;
}
