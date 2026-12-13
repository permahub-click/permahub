import { canonicalize, sha256 } from '@permahub/shared';
import { ControlError } from '../control-plane/commands';
import { createNativeDevnetReadbackPort } from './readback';
import { content, list, uniquePaths } from './contracts';
import type { StorageRenewalContent, StorageRenewalPort } from './reconciliation';

export interface RuntimeRenewalEnv {
  IRYS_DEVNET_GATEWAY?: string;
  RENEWAL_PUBLISHER_URL?: string;
  RENEWAL_PUBLISHER_TOKEN?: string;
}
export interface RenewalTransportOptions {
  timeoutMs?: number;
  maxResponseBytes?: number;
}
const unavailable = () =>
  new ControlError(
    'DEPENDENCY_UNAVAILABLE',
    503,
    'Renewal publisher unavailable; inspect operation before retry',
    false,
  );
function origin(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error();
    return url.origin;
  } catch {
    throw new ControlError('POLICY_UNCONFIGURED', 503, 'Renewal publisher requires a configured HTTPS origin');
  }
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((k) => !keys.includes(k)))
    throw unavailable();
  return value as Record<string, unknown>;
}
// Exactly this adapter owns digest representation conversion. Control-plane
// records remain bare hex; the provider HTTP wire is strictly sha256:<hex>.
const wireDigest = (value: string): string => {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new ControlError('INTEGRITY_MISMATCH', 422, 'Invalid control-plane SHA-256');
  return `sha256:${value}`;
};
const wireContents = (items: StorageRenewalContent[]) =>
  items.map((item) => ({ ...item, sha256: wireDigest(item.sha256) }));
const wireManifest = async (items: StorageRenewalContent[]) =>
  wireDigest(await sha256(new TextEncoder().encode(canonicalize(wireContents(items)))));
function localContents(value: unknown): StorageRenewalContent[] {
  if (!Array.isArray(value)) throw unavailable();
  const result = list(content)(
    value.map((item) => {
      const row = object(item, ['path', 'locator', 'sha256', 'size']);
      if (typeof row.sha256 !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(row.sha256)) throw unavailable();
      return { ...row, sha256: row.sha256.slice(7) };
    }),
  );
  uniquePaths(result);
  if (result.some((c) => !/^[A-Za-z0-9_-]{43,44}$/.test(c.locator))) throw unavailable();
  return result.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
function receipt(value: unknown): { receiptRef: string } {
  const row = object(value, ['receiptRef']);
  if (typeof row.receiptRef !== 'string' || !/^irys-receipt:sha256:[a-f0-9]{64}$/.test(row.receiptRef))
    throw unavailable();
  return { receiptRef: row.receiptRef };
}
export function createRuntimeStorageRenewalPort(
  db: D1DatabaseSession,
  env: RuntimeRenewalEnv,
  fetcher: typeof fetch = fetch,
  options: RenewalTransportOptions = {},
): StorageRenewalPort | undefined {
  if (!env.IRYS_DEVNET_GATEWAY || !env.RENEWAL_PUBLISHER_URL || !env.RENEWAL_PUBLISHER_TOKEN) return undefined;
  const baseUrl = origin(env.RENEWAL_PUBLISHER_URL);
  if (env.RENEWAL_PUBLISHER_TOKEN.length > 16_384 || /[\x00-\x20\x7f]/.test(env.RENEWAL_PUBLISHER_TOKEN))
    throw new ControlError('POLICY_UNCONFIGURED', 503, 'Invalid renewal credential configuration');
  const timeoutMs = options.timeoutMs ?? 30_000,
    maximum = options.maxResponseBytes ?? 1_048_576;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60_000 ||
    !Number.isSafeInteger(maximum) ||
    maximum < 1 ||
    maximum > 1_048_576
  )
    throw new ControlError('POLICY_UNCONFIGURED', 503, 'Invalid renewal transport bounds');
  const readbackPort = createNativeDevnetReadbackPort({
    network: 'irys-devnet',
    gateway: env.IRYS_DEVNET_GATEWAY,
    fetcher,
  });
  async function callPublisher(path: string, body: unknown): Promise<unknown> {
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), timeoutMs);
    const abortable = <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        const abort = () => reject(unavailable());
        if (controller.signal.aborted) return abort();
        controller.signal.addEventListener('abort', abort, { once: true });
        work.then(resolve, reject).finally(() => controller.signal.removeEventListener('abort', abort));
      });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const res = await abortable(
        fetcher(`${baseUrl}${path}`, {
          method: 'POST',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${env.RENEWAL_PUBLISHER_TOKEN}`,
          },
          body: JSON.stringify(body),
        }),
      );
      const length = res.headers.get('Content-Length');
      if (
        !res.ok ||
        res.redirected ||
        res.headers.get('Content-Type')?.split(';')[0]?.trim() !== 'application/json' ||
        (length !== null && (!/^(0|[1-9][0-9]*)$/.test(length) || Number(length) > maximum)) ||
        !res.body
      ) {
        void res.body?.cancel().catch(() => {});
        throw unavailable();
      }
      reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const part = await abortable(reader.read());
        if (part.done) break;
        size += part.value.length;
        if (size > maximum) throw unavailable();
        chunks.push(part.value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
    } catch {
      throw unavailable();
    } finally {
      clearTimeout(timer);
      void reader?.cancel().catch(() => {});
    }
  }
  return {
    network: 'irys-devnet',
    async prepare({ id, resourceId, manifestSha256 }) {
      const rows = await db
        .prepare(
          'SELECT path, locator, content_sha256 AS sha256, size FROM product_generation_contents WHERE generation_id=? ORDER BY path',
        )
        .bind(id)
        .all<StorageRenewalContent>();
      const source = list(content)(rows.results).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      uniquePaths(source);
      if ((await sha256(new TextEncoder().encode(canonicalize(source)))) !== manifestSha256)
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Stored source manifest differs');
      const response = object(
        await callPublisher('/prepare', {
          source_generation_id: id,
          resource_id: resourceId,
          source_manifest_sha256: await wireManifest(source),
          gateway: env.IRYS_DEVNET_GATEWAY,
          contents: wireContents(source),
        }),
        ['contents'],
      );
      const prepared = localContents(response.contents);
      const identity = (items: StorageRenewalContent[]) =>
        canonicalize(items.map(({ path, sha256, size }) => ({ path, sha256, size })));
      if (identity(source) !== identity(prepared))
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Publisher changed required content set');
      return { manifestSha256: await sha256(new TextEncoder().encode(canonicalize(prepared))), contents: prepared };
    },
    async writeReceipt({ generationId, manifestSha256, contents }) {
      if ((await sha256(new TextEncoder().encode(canonicalize(contents)))) !== manifestSha256)
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Publication manifest differs');
      return receipt(
        await callPublisher('/publish', {
          generation_id: generationId,
          manifest_sha256: await wireManifest(contents),
          contents: wireContents(contents),
        }),
      );
    },
    async reconcile({ generationId, manifestSha256, contents }) {
      if ((await sha256(new TextEncoder().encode(canonicalize(contents)))) !== manifestSha256)
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Reconciliation manifest differs');
      const row = object(
        await callPublisher('/status', { generation_id: generationId, manifest_sha256: await wireManifest(contents) }),
        ['status', 'receiptRef'],
      );
      if (row.status === 'verified') return { status: 'verified' as const, ...receipt({ receiptRef: row.receiptRef }) };
      if ((row.status === 'unknown' || row.status === 'not_found') && row.receiptRef === undefined)
        return { status: row.status };
      throw unavailable();
    },
    async readback({ receiptRef, contents }) {
      const manifestSha256 = await sha256(new TextEncoder().encode(canonicalize(contents)));
      const verified = await readbackPort.verifyGeneration!({
        accountId: 'system-renewal',
        generationId: receiptRef,
        scope: 'site-assets',
        manifestSha256,
        contents,
      });
      return { evidenceRef: verified.evidenceRef };
    },
    async verify({ receiptRef, evidenceRef, manifestSha256 }) {
      receipt({ receiptRef });
      if (!/^irys-readback:[a-f0-9]{64}$/.test(evidenceRef) || !/^[a-f0-9]{64}$/.test(manifestSha256))
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Invalid renewal receipt or readback evidence');
    },
  };
}
