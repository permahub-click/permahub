import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readStorage, type NativePolicy, type NativeSdk, type NativeTransaction } from './storage';
import { digest, ProviderError, record, sha256, text } from './validation';

export interface RenewalServerOptions {
  sdk: NativeSdk;
  policy: NativePolicy;
  authToken: string;
  fetcher?: typeof fetch;
}

interface RenewalContentInput {
  path: string;
  locator: string;
  sha256: string;
  size: number;
}

interface StagedAsset {
  path: string;
  sha256: string;
  size: number;
  tx: NativeTransaction;
}

async function readJsonBody(req: IncomingMessage, maxBytes = 1_048_576): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new ProviderError('PAYLOAD_TOO_LARGE', 'Request body exceeds limit');
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

export function createRenewalPublisherServer(options: RenewalServerOptions) {
  const { sdk, policy, authToken, fetcher = fetch } = options;
  // Keyed by source_generation_id -> staged signed transactions awaiting /publish
  const staged = new Map<string, StagedAsset[]>();

  return createServer(async (req, res) => {
    try {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      if (req.headers.authorization !== `Bearer ${authToken}`) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }

      const body = record(await readJsonBody(req), []);

      if (req.url === '/prepare') {
        const sourceGenId = text(body.source_generation_id, 128);
        const resourceId = text(body.resource_id, 128);
        const gateway = text(body.gateway, 512);
        const contents = body.contents as RenewalContentInput[];
        if (!Array.isArray(contents) || !contents.length) {
          throw new ProviderError('INVALID_ARGUMENT', 'Renewal contents required');
        }

        const assets: StagedAsset[] = [];
        const nextContents: RenewalContentInput[] = [];

        for (const item of contents) {
          digest(item.sha256);
          const bytes = await readStorage(
            { backend: 'irys', network: 'irys-devnet', tx_id: item.locator },
            item.sha256,
            policy.max_bytes,
            { native: gateway, legacy: 'https://turbo-gateway.com' },
            fetcher,
          );
          const tx = sdk.createTransaction(Buffer.from(bytes), {
            tags: [
              { name: 'App-Name', value: 'Permahub' },
              { name: 'Permahub-Network', value: 'irys-devnet' },
              { name: 'Permahub-Resource', value: resourceId },
              { name: 'Permahub-Renewal-Source', value: sourceGenId },
              { name: 'Content-SHA256', value: item.sha256 },
            ],
          });
          await tx.sign();
          assets.push({ path: item.path, sha256: item.sha256, size: bytes.length, tx });
          nextContents.push({ path: item.path, locator: tx.id, sha256: item.sha256, size: bytes.length });
        }

        staged.set(sourceGenId, assets);
        return sendJson(res, 200, { contents: nextContents });
      }

      if (req.url === '/publish') {
        const generationId = text(body.generation_id, 128);
        const manifestSha256 = digest(body.manifest_sha256);
        const contents = body.contents as RenewalContentInput[];
        if (!Array.isArray(contents) || !contents.length) {
          throw new ProviderError('INVALID_ARGUMENT', 'Publish contents required');
        }

        // Match staged transactions by locator (tx.id)
        const expectedIds = new Set(contents.map((c) => c.locator));
        let matchedKey: string | undefined;
        let matchedAssets: StagedAsset[] | undefined;
        for (const [key, list] of staged.entries()) {
          if (list.length === expectedIds.size && list.every((a) => expectedIds.has(a.tx.id))) {
            matchedKey = key;
            matchedAssets = list;
            break;
          }
        }
        if (!matchedAssets || !matchedKey) {
          throw new ProviderError('RESOURCE_NOT_FOUND', 'No staged transactions match publish request');
        }

        const receiptIds: string[] = [];
        for (const asset of matchedAssets) {
          const uploaded = (await asset.tx.upload()) as { id?: string; public?: string };
          if (!uploaded?.id || uploaded.id !== asset.tx.id) {
            throw new ProviderError('INTEGRITY_MISMATCH', 'Uploaded receipt ID mismatch');
          }
          receiptIds.push(uploaded.id);
        }

        staged.delete(matchedKey);
        const receiptHash = await sha256(
          Buffer.from(JSON.stringify({ generationId, manifestSha256, receiptIds: receiptIds.sort() })),
        );
        return sendJson(res, 200, { receiptRef: `irys-receipt:${receiptHash}` });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = error instanceof ProviderError ? 422 : 500;
      const message = error instanceof Error ? error.message : 'Internal error';
      return sendJson(res, status, { error: message });
    }
  });
}
