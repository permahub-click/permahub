// packages/worker/src/modules/products/renewal-port.ts
import { canonicalize, sha256 } from '@permahub/shared';
import { ControlError } from '../control-plane/commands';
import { createNativeDevnetReadbackPort } from './readback';
import type { StorageRenewalContent, StorageRenewalPort } from './reconciliation';

export interface RuntimeRenewalEnv {
  IRYS_DEVNET_GATEWAY?: string;
  RENEWAL_PUBLISHER_URL?: string;
  RENEWAL_PUBLISHER_TOKEN?: string;
}

export function createRuntimeStorageRenewalPort(
  db: D1DatabaseSession,
  env: RuntimeRenewalEnv,
  fetcher: typeof fetch = fetch,
): StorageRenewalPort | undefined {
  if (!env.IRYS_DEVNET_GATEWAY || !env.RENEWAL_PUBLISHER_URL || !env.RENEWAL_PUBLISHER_TOKEN) {
    return undefined;
  }

  const baseUrl = env.RENEWAL_PUBLISHER_URL.replace(/\/$/, '');
  const readbackPort = createNativeDevnetReadbackPort({
    network: 'irys-devnet',
    gateway: env.IRYS_DEVNET_GATEWAY,
    fetcher,
  });

  async function callPublisher<T>(path: string, body: unknown): Promise<T> {
    const res = await fetcher(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.RENEWAL_PUBLISHER_TOKEN}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, `Renewal publisher ${path} failed (${res.status})`, true);
    }
    return (await res.json()) as T;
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

      if (!rows.results.length) {
        throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Source generation has no contents');
      }

      // Publisher đọc bytes từ gateway cũ, ký trước tx mới (chưa upload) và trả về locator mới
      const prepared = await callPublisher<{ contents: StorageRenewalContent[] }>('/prepare', {
        source_generation_id: id,
        resource_id: resourceId,
        source_manifest_sha256: manifestSha256,
        gateway: env.IRYS_DEVNET_GATEWAY,
        contents: rows.results,
      });

      const sorted = [...prepared.contents].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const nextManifest = await sha256(new TextEncoder().encode(canonicalize(sorted)));
      return { manifestSha256: nextManifest, contents: sorted };
    },

    async writeReceipt({ generationId, manifestSha256, contents }) {
      // Publisher upload các tx đã ký lên Irys Devnet (có FileWriteJournal) và trả về receiptRef
      return callPublisher<{ receiptRef: string }>('/publish', {
        generation_id: generationId,
        manifest_sha256: manifestSha256,
        contents,
      });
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
      if (!receiptRef || !evidenceRef.startsWith('irys-readback:') || !/^[a-f0-9]{64}$/.test(manifestSha256)) {
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Invalid renewal receipt or readback evidence');
      }
    },
  };
}
