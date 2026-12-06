import {
  bindObservation,
  buildObservationSchema,
  buildPolicySchema,
  buildRequestSchema,
  verifyBuildRequest,
  type BuildObservation,
  type BuildPolicy,
  type BuildRequest,
} from './protocol.ts';
import { verifyCompletedBuild, type PublisherTrust, type RegistryReader, type VerifiedBuild } from './provenance.ts';
import {
  abortable,
  BuildError,
  canonical,
  digest,
  hashJSON,
  id,
  immutable,
  integer,
  record,
  requireValue,
  sha256,
  timestamp,
  type Digest,
} from './validation.ts';

export type BuildAction = 'submit' | 'query' | 'cancel' | 'logs';
export type BuildFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export interface ServiceCredentialScope {
  audience: string;
  action: BuildAction;
  build_id: string;
  account_id: string;
  request_sha256: Digest;
  request_id: Digest;
  expires_at: string;
}
export interface BuilderConfiguration {
  endpoint: string;
  audience: string;
  isolation_review_ref: string;
  recipes: readonly { version: string; recipe_sha256: Digest; builder_image_sha256: Digest }[];
  credential: (scope: ServiceCredentialScope) => Promise<string>;
}
export interface BuildLogPage {
  schema_version: 1;
  build_id: string;
  operation_id: string;
  request_sha256: Digest;
  kind: 'build';
  observed_at: string;
  retention_until: string;
  state: 'available' | 'pending' | 'unavailable';
  cursor: string | null;
  next_cursor: string | null;
  truncated: boolean;
  gapped: boolean;
  chunks: readonly { sequence: number; timestamp: string; text: string; sha256: Digest }[];
}
export type BuildResult = BuildObservation | VerifiedBuild;
export interface BuildPort {
  submit(request: BuildRequest): Promise<BuildResult>;
  getStatus(request: BuildRequest): Promise<BuildResult>;
  cancel(request: BuildRequest): Promise<BuildObservation>;
  readBuildLog(request: BuildRequest, cursor: string | null): Promise<BuildLogPage>;
}
export interface BuildClientOptions {
  policy: BuildPolicy | null;
  builder: BuilderConfiguration | null;
  publisher: PublisherTrust | null;
  registry: RegistryReader | null;
  fetch?: BuildFetch;
  now?: () => number;
}
/** No default provider, registry, limits, shell or source execution path. No automatic retry. */
export function createBuildClient(options: BuildClientOptions): BuildPort {
  const clock = options.now ?? Date.now;
  const transport = options.fetch ?? fetch;
  const configured = () => {
    if (!options.policy) throw new BuildError('POLICY_UNCONFIGURED', 'Build policy is not configured');
    const policy = buildPolicySchema.parse(options.policy);
    if (!options.builder) throw new BuildError('DEPENDENCY_UNAVAILABLE', 'Isolated builder is not configured');
    const builder = options.builder;
    let endpoint: URL;
    try {
      endpoint = new URL(builder.endpoint);
    } catch {
      throw new BuildError('INVALID_ARGUMENT', 'Invalid builder endpoint');
    }
    requireValue(
      endpoint.protocol === 'https:' &&
        !endpoint.username &&
        !endpoint.password &&
        !endpoint.search &&
        !endpoint.hash &&
        (endpoint.pathname === '/' || endpoint.pathname === ''),
      'Builder endpoint must be a configured HTTPS origin',
    );
    id(builder.audience);
    id(builder.isolation_review_ref);
    requireValue(policy.requestTimeoutMs <= 2_147_483_647, 'Request timeout exceeds runtime timer bound');
    return { policy, builder, endpoint };
  };
  const unknown = async (request: BuildRequest): Promise<BuildObservation> =>
    immutable({
      schema_version: 1,
      build_id: request.build_id,
      operation_id: request.operation_id,
      request_sha256: await hashJSON(request),
      observed_at: new Date(clock()).toISOString(),
      state: 'unknown',
      reason_code: 'OUTCOME_UNKNOWN',
    });
  const send = async (action: BuildAction, input: BuildRequest, cursor?: string | null): Promise<unknown> => {
    const { policy, builder, endpoint } = configured();
    const request = buildRequestSchema.parse(input);
    const requestHash = await hashJSON(request);
    const payload = {
      schema_version: 1,
      action,
      request,
      policy,
      ...(action === 'logs' ? { cursor: cursor ?? null, max_bytes: policy.maxLogBytes } : {}),
    };
    const requestId = await hashJSON(payload);
    const scope: ServiceCredentialScope = {
      audience: builder.audience,
      action,
      build_id: request.build_id,
      account_id: request.account_id,
      request_sha256: requestHash,
      request_id: requestId,
      expires_at: new Date(clock() + policy.requestTimeoutMs).toISOString(),
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), policy.requestTimeoutMs);
    try {
      const credential = await abortable(builder.credential(scope), controller.signal);
      requireValue(
        typeof credential === 'string' &&
          credential.length > 0 &&
          credential.length <= 16384 &&
          /^[A-Za-z0-9._~+\/-]+=*$/.test(credential),
        'Invalid scoped builder credential',
      );
      const response = await abortable(
        transport(new URL(`/internal/builds/v1/${action}`, endpoint), {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${credential}`,
            'x-permahub-request-id': requestId,
          },
          body: canonical(payload),
        }),
        controller.signal,
      );
      // Non-2xx says nothing about whether a submitted/cancelled job took effect.
      if (!response.ok) {
        if (response.body) await abortable(response.body.cancel(), controller.signal).catch(() => {});
        return null;
      }
      requireValue(
        response.headers.get('content-type')?.split(';')[0]?.trim() === 'application/json',
        'Expected builder JSON response',
      );
      const length = response.headers.get('content-length');
      requireValue(
        length === null || (/^\d+$/.test(length) && Number(length) <= policy.maxResponseBytes),
        'Builder response exceeds limit',
      );
      requireValue(response.body, 'Missing builder response body');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const chunk = await abortable(reader.read(), controller.signal);
          if (chunk.done) break;
          total += chunk.value.length;
          requireValue(total <= policy.maxResponseBytes, 'Builder response exceeds limit');
          chunks.push(chunk.value);
        }
      } finally {
        await abortable(reader.cancel(), controller.signal).catch(() => {});
        reader.releaseLock();
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      try {
        return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
      } catch {
        throw new BuildError('PROTOCOL_INVALID', 'Malformed builder JSON');
      }
    } catch (error) {
      if (error instanceof BuildError) throw error;
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  const status = async (action: 'submit' | 'query', request: BuildRequest): Promise<BuildResult> => {
    const { policy } = configured();
    const raw = await send(action, request);
    if (raw === null) return unknown(request);
    requireValue(raw !== null && typeof raw === 'object', 'Invalid builder observation');
    if ((raw as Record<string, unknown>).state === 'completed') {
      if (!options.publisher || !options.registry)
        throw new BuildError('DEPENDENCY_UNAVAILABLE', 'Publisher trust or OCI registry is not configured');
      return verifyCompletedBuild(raw, request, policy, options.publisher, options.registry, clock());
    }
    const observation = buildObservationSchema.parse(raw);
    bindObservation(observation, request, await hashJSON(request));
    requireValue(
      Date.parse(observation.observed_at) <= clock() && observation.observed_at >= request.created_at,
      'Invalid observation timestamp',
    );
    return observation;
  };
  return {
    async submit(input) {
      const { policy, builder } = configured();
      if (!options.publisher || !options.registry)
        throw new BuildError('DEPENDENCY_UNAVAILABLE', 'Publisher trust or OCI registry is not configured');
      const request = await verifyBuildRequest(input, policy, clock());
      requireValue(
        builder.recipes.some(
          (recipe) =>
            recipe.version === request.recipe_version &&
            recipe.recipe_sha256 === request.recipe_sha256 &&
            recipe.builder_image_sha256 === request.builder_image_sha256,
        ),
        'Build recipe or builder image is not approved',
      );
      return status('submit', request);
    },
    async getStatus(input) {
      return status('query', buildRequestSchema.parse(input));
    },
    async cancel(input) {
      const request = buildRequestSchema.parse(input);
      const raw = await send('cancel', request);
      if (raw === null) return unknown(request);
      const observation = buildObservationSchema.parse(raw);
      bindObservation(observation, request, await hashJSON(request));
      requireValue(
        Date.parse(observation.observed_at) <= clock() && observation.observed_at >= request.created_at,
        'Invalid cancellation timestamp',
      );
      // A cancellation acknowledgement may still be publishing/queued/unknown. Backend must
      // persist its cancellation fence BEFORE this call so late completion cannot activate.
      return observation;
    },
    async readBuildLog(input, cursor) {
      const { policy } = configured();
      const request = buildRequestSchema.parse(input);
      if (cursor !== null) id(cursor);
      const raw = await send('logs', request, cursor);
      if (raw === null) throw new BuildError('DEPENDENCY_UNAVAILABLE', 'Build logs are unavailable');
      const item = record(raw, [
        'schema_version',
        'build_id',
        'operation_id',
        'request_sha256',
        'kind',
        'observed_at',
        'retention_until',
        'state',
        'cursor',
        'next_cursor',
        'truncated',
        'gapped',
        'chunks',
      ]);
      requireValue(
        item.schema_version === 1 &&
          item.kind === 'build' &&
          ['available', 'pending', 'unavailable'].includes(String(item.state)) &&
          typeof item.truncated === 'boolean' &&
          typeof item.gapped === 'boolean' &&
          Array.isArray(item.chunks) &&
          item.chunks.length <= policy.maxLogBytes,
        'Invalid build log page',
      );
      const page: BuildLogPage = {
        schema_version: 1,
        kind: 'build',
        build_id: id(item.build_id),
        operation_id: id(item.operation_id),
        request_sha256: digest(item.request_sha256),
        observed_at: timestamp(item.observed_at),
        retention_until: timestamp(item.retention_until),
        state: item.state as BuildLogPage['state'],
        cursor: item.cursor === null ? null : id(item.cursor),
        next_cursor: item.next_cursor === null ? null : id(item.next_cursor),
        truncated: item.truncated,
        gapped: item.gapped,
        chunks: [],
      };
      bindObservation(page, request, await hashJSON(request));
      requireValue(
        page.cursor === cursor &&
          (page.next_cursor === null || page.next_cursor !== cursor) &&
          Date.parse(page.observed_at) <= clock() &&
          page.observed_at >= request.created_at,
        'Invalid log cursor or timestamp',
      );
      requireValue(
        page.state === 'available' || (item.chunks.length === 0 && page.next_cursor === null),
        'Unavailable logs cannot contain entries',
      );
      let total = 0;
      let previous = -1;
      const chunks: BuildLogPage['chunks'][number][] = [];
      for (const rawChunk of item.chunks) {
        const chunk = record(rawChunk, ['sequence', 'timestamp', 'text', 'sha256']);
        const sequence = integer(chunk.sequence);
        const at = timestamp(chunk.timestamp);
        requireValue(typeof chunk.text === 'string', 'Invalid log text');
        const bytes = new TextEncoder().encode(chunk.text);
        total += bytes.length;
        requireValue(
          total <= policy.maxLogBytes &&
            sequence > previous &&
            (previous < 0 || page.gapped || sequence === previous + 1) &&
            at >= request.created_at &&
            at <= page.observed_at,
          'Log bounds or ordering mismatch',
        );
        const expected = digest(chunk.sha256);
        requireValue((await sha256(bytes)) === expected, 'Log content mismatch', 'INTEGRITY_MISMATCH');
        // Preserve exact verified text; UI must render text nodes and apply its redaction policy.
        chunks.push({ sequence, timestamp: at, text: chunk.text, sha256: expected });
        previous = sequence;
      }
      return immutable({ ...page, chunks });
    },
  };
}
