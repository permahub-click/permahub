import { CHUNK_SIZE, DIRECT_LIMIT, fetchNativeGateway, canonicalize, hex, sha256 } from '@permahub/shared';
import { strictObject, literal, opaqueId, text, integer } from '@permahub/shared/contracts/v2';
import { ControlError, resourceAccount, type ControlContext } from '../control-plane/commands';
import { content, digest, list, positive, uniquePaths } from './contracts';
import type { ProductPorts, VerificationEvidence } from './domain';
import {
  MAX_SITE_CHUNKED_BYTES,
  MAX_SITE_CHUNKS,
  MAX_SITE_RAW_BYTES,
  readPublishedSiteAsset,
  siteChunkLocator,
} from './site-assets';

export const readbackSummary = strictObject({
  schema_version: literal(1),
  verification_scope: literal('gateway-content-readback'),
  backend: literal('irys'),
  network: literal('irys-devnet'),
  receipt_verification: literal('not-performed'),
  account_id: opaqueId,
  generation_id: opaqueId,
  manifest_sha256: digest,
  content_scope: text(/^[a-z-]{1,64}$/, 64),
  gateway: text(/^https:\/\/[^\s]+$/, 512),
  checked_at: integer,
  required_count: positive,
  verified_count: positive,
  total_bytes: integer,
  contents: list(content),
});
export type ReadbackSummary = ReturnType<typeof readbackSummary>;
export interface ReadbackOptions {
  network: 'irys-devnet';
  gateway: string;
  fetcher?: typeof fetch;
  /** Technical read budgets, not product allowances or funded-write permission. */
  maxObjectBytes?: number;
  maxTotalBytes?: number;
  timeoutMs?: number;
}
const failure = (message: string) => new ControlError('INTEGRITY_MISMATCH', 422, message);
const unavailable = (message: string) => new ControlError('DEPENDENCY_UNAVAILABLE', 503, message, true);
function trustedGateway(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw unavailable('Irys Devnet gateway configuration is invalid');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    ['arweave.net', 'turbo-gateway.com'].some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
  )
    throw unavailable('Irys Devnet readback requires a trusted HTTPS origin, without legacy fallback');
  return url.origin;
}
function bound(value: number, min: number, max: number, label: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw unavailable(`Invalid ${label} readback budget`);
  return value;
}

/** Native network reads only: no uploader, SDK graph, wallet or legacy resolver.
 * Gateway network identity is trusted operator configuration, not inferred from
 * an object ID or an HTTP response. DigestStream retains no complete object. */
export function createNativeDevnetReadbackPort(options: ReadbackOptions): Pick<ProductPorts, 'verifyGeneration'> {
  if (options.network !== 'irys-devnet')
    throw new ControlError('NETWORK_DISABLED', 403, 'Readback only supports explicitly configured Irys Devnet');
  const gateway = trustedGateway(options.gateway),
    fetcher = options.fetcher ?? fetch;
  const maxObject = bound(options.maxObjectBytes ?? 64 * 1024 * 1024, 1, Number.MAX_SAFE_INTEGER, 'object');
  const maxTotal = bound(options.maxTotalBytes ?? 64 * 1024 * 1024, 1, Number.MAX_SAFE_INTEGER, 'generation');
  const timeout = bound(options.timeoutMs ?? 30_000, 1, 60_000, 'timeout');
  return {
    verifyGeneration: async (input) => {
      const contents = list(content)(input.contents).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      uniquePaths(contents);
      const manifestSha256 = await sha256(new TextEncoder().encode(canonicalize(contents)));
      if (manifestSha256 !== input.manifestSha256)
        throw failure('Generation manifest digest does not match its declared content set');
      let total = 0,
        chunkReads = 0;
      for (const c of contents) {
        // Native IDs are checked here, independently of the looser metadata locator
        // grammar used for legacy-compatible drafts. URLs/encoded schemes never pass.
        const chunkedSite = input.scope === 'site-assets' && siteChunkLocator(c.locator);
        if (!chunkedSite && !/^[A-Za-z0-9_-]{43,44}$/.test(c.locator))
          throw new ControlError(
            'ARTIFACT_INVALID',
            422,
            'Native Irys Devnet readback requires an explicit native object ID',
          );
        if (chunkedSite) {
          chunkReads += Math.ceil(c.size / CHUNK_SIZE);
          if (c.size <= DIRECT_LIMIT || c.size > MAX_SITE_CHUNKED_BYTES || chunkReads > MAX_SITE_CHUNKS)
            throw new ControlError('PAYLOAD_TOO_LARGE', 413, 'Chunked Site content exceeds readback bounds');
        } else if (input.scope === 'site-assets' && c.size > MAX_SITE_RAW_BYTES) {
          throw new ControlError('PAYLOAD_TOO_LARGE', 413, 'Site object exceeds the serving size limit');
        }
        total += c.size;
        if (c.size > maxObject || !Number.isSafeInteger(total) || total > maxTotal)
          throw new ControlError('PAYLOAD_TOO_LARGE', 413, 'Declared generation exceeds configured readback budget');
      }
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), timeout);
      try {
        for (const c of contents) {
          if (input.scope === 'site-assets' && siteChunkLocator(c.locator)) {
            try {
              await readPublishedSiteAsset(gateway, c, fetcher, controller.signal);
            } catch {
              throw failure('Chunked Site object is unavailable or does not match its declared digest');
            }
            continue;
          }
          let response: Response;
          try {
            response = await fetchNativeGateway(gateway, c.locator, fetcher, controller.signal);
          } catch {
            throw unavailable('Irys Devnet gateway readback is unavailable');
          }
          if (response.status !== 200 || response.redirected) {
            await response.body?.cancel();
            throw unavailable('Irys Devnet object unavailable; untrusted redirects and network fallback are disabled');
          }
          const length = response.headers.get('Content-Length');
          if (length !== null && (!/^(0|[1-9][0-9]*)$/.test(length) || Number(length) !== c.size)) {
            await response.body?.cancel();
            throw failure('Readback Content-Length does not match declared object size');
          }
          const reader = response.body?.getReader();
          if (!reader) {
            if (c.size === 0) {
              if ((await sha256(new Uint8Array())) !== c.sha256) throw failure('Empty object digest mismatch');
              continue;
            }
            throw failure('Gateway response omitted required object bytes');
          }
          const digestStream = new crypto.DigestStream('SHA-256'),
            writer = digestStream.getWriter();
          // Aborting a stream rejects digest; attach a handler before any possible abort.
          const calculated = digestStream.digest.then((value) => hex(new Uint8Array(value)));
          calculated.catch(() => {});
          let received = 0,
            finished = false;
          const onAbort = () => {
            void reader.cancel().catch(() => {});
          };
          controller.signal.addEventListener('abort', onAbort, { once: true });
          try {
            while (true) {
              if (controller.signal.aborted) throw unavailable('Irys Devnet readback timed out');
              const part = await reader.read();
              if (part.done) break;
              received += part.value.byteLength;
              if (received > c.size || received > maxObject) throw failure('Gateway streamed more bytes than declared');
              await writer.write(part.value);
            }
            if (controller.signal.aborted) throw unavailable('Irys Devnet readback timed out');
            if (received !== c.size) throw failure('Gateway readback is truncated');
            await writer.close();
            finished = true;
            if ((await calculated) !== c.sha256) throw failure('Gateway content SHA-256 mismatch');
          } catch (error) {
            if (error instanceof ControlError) throw error;
            throw unavailable('Irys Devnet object stream failed');
          } finally {
            controller.signal.removeEventListener('abort', onAbort);
            await reader.cancel().catch(() => {});
            if (!finished) await writer.abort().catch(() => {});
            writer.releaseLock();
            reader.releaseLock();
          }
        }
        const summary: ReadbackSummary = {
          schema_version: 1,
          verification_scope: 'gateway-content-readback',
          backend: 'irys',
          network: 'irys-devnet',
          receipt_verification: 'not-performed',
          account_id: input.accountId,
          generation_id: input.generationId,
          manifest_sha256: manifestSha256,
          content_scope: input.scope,
          gateway,
          checked_at: Math.floor(Date.now() / 1000),
          required_count: contents.length,
          verified_count: contents.length,
          total_bytes: total,
          contents,
        };
        const evidenceHash = await sha256(new TextEncoder().encode(canonicalize(summary)));
        return {
          manifestSha256,
          evidenceRef: `irys-readback:${evidenceHash}`,
          verifiedAt: summary.checked_at,
          readbackSummary: summary,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Persist evidence in the SAME authority transaction as verify/activation. A
 * failed CAS stores neither an activation nor an orphan successful evidence row. */
export async function readbackEvidenceStatements(
  ctx: ControlContext,
  g: { id: string; manifest_sha256: string; content_scope: string },
  e: VerificationEvidence,
): Promise<D1PreparedStatement[]> {
  if (!e.readbackSummary) return [];
  const s = readbackSummary(e.readbackSummary),
    hash = await sha256(new TextEncoder().encode(canonicalize(s)));
  if (
    s.account_id !== resourceAccount(ctx) ||
    s.generation_id !== g.id ||
    s.manifest_sha256 !== g.manifest_sha256 ||
    s.content_scope !== g.content_scope ||
    s.checked_at !== e.verifiedAt ||
    e.evidenceRef !== `irys-readback:${hash}` ||
    s.required_count !== s.contents.length ||
    s.verified_count !== s.required_count ||
    s.total_bytes !== s.contents.reduce((n, c) => n + c.size, 0) ||
    (await sha256(new TextEncoder().encode(canonicalize(s.contents)))) !== s.manifest_sha256
  )
    throw failure('Readback summary does not bind the complete owned generation');
  return [
    ctx.db
      .prepare(
        "INSERT INTO product_readback_evidence VALUES(?,?,?,?,?,'gateway-content-readback','irys','irys-devnet',?,?,?,?,?,'not-performed',?) ON CONFLICT(id) DO NOTHING",
      )
      .bind(
        e.evidenceRef,
        resourceAccount(ctx),
        g.id,
        hash,
        s.manifest_sha256,
        s.gateway,
        s.checked_at,
        s.required_count,
        s.verified_count,
        s.total_bytes,
        canonicalize(s),
      ),
  ];
}
