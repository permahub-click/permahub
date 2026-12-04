import type { BuildFetch } from './client.ts';
import { OCI_INDEX, OCI_MANIFEST, validateRepository, type RegistryReader } from './provenance.ts';
import { abortable, BuildError, digest, integer, requireValue, sha256, type Digest } from './validation.ts';

export interface RegistryConfiguration {
  repository: string;
  /** Authentication resolves only a pull capability. No challenge-directed token requests.
   * Public repositories explicitly return null; no anonymous fallback on auth failure.
   */
  pullCredential: (scope: { repository: string; digest: Digest; deadlineMs: number }) => Promise<string | null>;
  fetch?: BuildFetch;
  now?: () => number;
}
/** OCI distribution reader for one operator-configured repository, never a generic URL proxy.
 * Redirects are rejected, including blob CDN redirects, until separately reviewed/allowlisted.
 * DNS/private-network restrictions belong to the configured service's egress policy.
 */
export function createRegistryReader(config: RegistryConfiguration): RegistryReader {
  const repository = validateRepository(config.repository);
  const separator = repository.indexOf('/');
  const origin = `https://${repository.slice(0, separator)}`;
  const path = repository.slice(separator + 1);
  const transport = config.fetch ?? fetch;
  const clock = config.now ?? Date.now;
  return {
    async readByDigest(inputRepository, expectedInput, options) {
      requireValue(inputRepository === repository, 'Registry repository is outside configured scope');
      const expected = digest(expectedInput);
      const limit = integer(options.maxBytes, 1);
      requireValue(options.kind === 'manifest' || options.kind === 'blob', 'Invalid OCI object kind');
      const remaining = integer(options.deadlineMs) - clock();
      requireValue(remaining > 0 && remaining <= 2_147_483_647, 'OCI verification deadline exceeded');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remaining);
      try {
        const credential = await abortable(
          config.pullCredential({ repository, digest: expected, deadlineMs: options.deadlineMs }),
          controller.signal,
        );
        const headers: Record<string, string> = {
          accept: options.kind === 'manifest' ? `${OCI_MANIFEST}, ${OCI_INDEX}` : 'application/octet-stream',
        };
        if (credential !== null) {
          requireValue(
            typeof credential === 'string' &&
              credential.length > 0 &&
              credential.length <= 16384 &&
              /^[A-Za-z0-9._~+\/-]+=*$/.test(credential),
            'Invalid registry pull credential',
          );
          headers.authorization = `Bearer ${credential}`;
        }
        requireValue(!controller.signal.aborted, 'OCI verification deadline exceeded');
        const response = await abortable(
          transport(`${origin}/v2/${path}/${options.kind === 'manifest' ? 'manifests' : 'blobs'}/${expected}`, {
            method: 'GET',
            redirect: 'error',
            signal: controller.signal,
            headers,
          }),
          controller.signal,
        );
        if (!response.ok) {
          if (response.body) await abortable(response.body.cancel(), controller.signal).catch(() => {});
          throw new BuildError('DEPENDENCY_UNAVAILABLE', 'OCI content is unavailable');
        }
        const length = response.headers.get('content-length');
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
          if (response.body) await abortable(response.body.cancel(), controller.signal).catch(() => {});
          throw new BuildError('INTEGRITY_MISMATCH', 'OCI content exceeds byte bound');
        }
        requireValue(response.body, 'Missing OCI content');
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
          while (true) {
            const chunk = await abortable(reader.read(), controller.signal);
            if (chunk.done) break;
            total += chunk.value.length;
            requireValue(total <= limit, 'OCI content exceeds byte bound', 'INTEGRITY_MISMATCH');
            chunks.push(chunk.value);
          }
        } finally {
          await abortable(reader.cancel(), controller.signal).catch(() => {});
          reader.releaseLock();
        }
        requireValue(!controller.signal.aborted, 'OCI verification deadline exceeded');
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        requireValue((await sha256(bytes)) === expected, 'OCI content digest mismatch', 'INTEGRITY_MISMATCH');
        return bytes;
      } catch (error) {
        if (error instanceof BuildError) throw error;
        throw new BuildError('DEPENDENCY_UNAVAILABLE', 'OCI content is unavailable');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
