import { createPublicKey, verify } from 'node:crypto';
import {
  AdapterError,
  AUDIENCE,
  COMMAND_PATH,
  OBSERVATION_PATH,
  authenticationBytes,
  assertChain,
  finite,
  strict,
  text,
  timestamp,
  validateCommand,
  validateObservationQuery,
} from './protocol.mjs';

function errorResponse(error, requestId, operationId) {
  const e =
  error instanceof AdapterError
  ? error
  : new AdapterError('DEPENDENCY_UNAVAILABLE', 503, 'Adapter dependency unavailable.', true);
  return Response.json(
    {
      error: {
        code: e.code,
        message: e.message,
        retryable: false,
        outcome_unknown: e.outcomeUnknown,
        request_id: requestId,
        ...(operationId ? { operation_id: operationId } : {}),
      },
    },
    { status: e.status },
  );
}
export function createAdapter({ config, journal, reader, executor, authorize, now = Date.now }) {
  for (const k of ['maxRequestBytes', 'maxCredentialTtlMs', 'maxClockSkewMs', 'maxInflight']) finite(config[k]);
  if (!Array.isArray(config.allowedChainIds) || !config.allowedChainIds.length || typeof authorize !== 'function')
    throw new AdapterError(
      'POLICY_UNCONFIGURED',
      503,
      'Approved chains and authoritative authorization lookup required.',
    );
  for (const id of config.allowedChainIds) assertChain(id, config.allowedChainIds);
  const keys = new Map(
    Object.entries(config.callerPublicKeys ?? {}).map(([id, pem]) => {
      if (typeof pem !== 'string' || !pem.startsWith('-----BEGIN PUBLIC KEY-----'))
        throw new Error('Only caller public verification PEM keys are accepted.');
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType !== 'ed25519') throw new Error('Caller key must be Ed25519 public key.');
      return [id, key];
    }),
  );
  if (!keys.size) throw new Error('At least one caller public key required.');
  let inflight = 0;
  return async function handle(request) {
    const requestId = request.headers.get('x-request-id') ?? 'missing';
    let operationId;
    try {
      const url = new URL(request.url);
      if (request.method !== 'POST' || url.search || ![COMMAND_PATH, OBSERVATION_PATH].includes(url.pathname))
        throw new AdapterError('RESOURCE_NOT_FOUND', 404, 'Unknown adapter route.');
      text(requestId);
      if (inflight >= config.maxInflight)
        throw new AdapterError('RESOURCE_BUSY', 503, 'Adapter concurrency capacity reached.');
      inflight++;
      try {
        const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.get('authorization') ?? '');
        if (!token || token[1].length > config.maxRequestBytes)
          throw new AdapterError('UNAUTHENTICATED', 401, 'Scoped service credential required.');
        let credential;
        try {
          credential = JSON.parse(Buffer.from(token[1], 'base64url').toString('utf8'));
        } catch {
          throw new AdapterError('UNAUTHENTICATED', 401, 'Malformed credential.');
        }
        strict(credential, [
          'key_id',
          'audience',
          'account_id',
          'workload_id',
          'operation_id',
          'issued_at',
          'expires_at',
          'signature',
        ]);
        const key = keys.get(credential.key_id);
        if (
          !key ||
          credential.audience !== AUDIENCE ||
          timestamp(credential.issued_at) > now() + config.maxClockSkewMs ||
          timestamp(credential.expires_at) <= now() ||
          timestamp(credential.expires_at) - timestamp(credential.issued_at) > config.maxCredentialTtlMs ||
          timestamp(credential.expires_at) <= timestamp(credential.issued_at)
        )
          throw new AdapterError('UNAUTHENTICATED', 401, 'Invalid or expired service credential.');
          if (!request.headers.get('content-type')?.startsWith('application/json'))
            throw new AdapterError('INVALID_ARGUMENT', 400, 'JSON request required.');
        const declared = request.headers.get('content-length');
        if (declared && Number(declared) > config.maxRequestBytes)
          throw new AdapterError('PAYLOAD_TOO_LARGE', 413, 'Request exceeds configured transport bound.');
        const chunks = [];
        let size = 0;
        const stream = request.body?.getReader();
        if (!stream) throw new AdapterError('INVALID_ARGUMENT', 400, 'Body required.');
        try {
          while (true) {
            const { done, value } = await stream.read();
            if (done) break;
            size += value.byteLength;
            if (size > config.maxRequestBytes) {
              await stream.cancel();
              throw new AdapterError('PAYLOAD_TOO_LARGE', 413, 'Request exceeds configured transport bound.');
            }
            chunks.push(value);
          }
        } finally {
          stream.releaseLock();
        }
        let body;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          throw new AdapterError('INVALID_ARGUMENT', 400, 'Malformed JSON.');
        }
        if (
          typeof credential.signature !== 'string' ||
          !/^[A-Za-z0-9_-]{86}$/.test(credential.signature) ||
          !verify(
            null,
            authenticationBytes(body, credential, url.pathname),
                  key,
                  Buffer.from(credential.signature, 'base64url'),
          )
        )
          throw new AdapterError('UNAUTHENTICATED', 401, 'Service signature invalid.');
          const isQuery = url.pathname === OBSERVATION_PATH;
          const command = isQuery ? validateObservationQuery(body, config) : validateCommand(body, config);
          operationId = command.operation_id;
          if (
            credential.operation_id !== operationId ||
            credential.workload_id !== command.workload_id ||
            (!isQuery && credential.account_id !== command.account_id)
          )
            throw new AdapterError('FORBIDDEN', 403, 'Credential scope mismatch.');
            // Must recheck live ownership, caller revocation, generation/digest and policy on every replay too.
            const binding = await authorize({ command, credential, path: url.pathname });
            if (!binding || binding.account_id !== credential.account_id)
              throw new AdapterError('FORBIDDEN', 403, 'Current resource authorization unavailable.');
        const storedCommand = isQuery
        ? { ...command, account_id: binding.account_id, kind: 'observe_deployment' }
        : command;
        const storageId = isQuery ? `observation:${operationId}` : operationId;
        const admitted = journal.admit(
          storedCommand,
          { ...credential, request_id: requestId },
          new Date(now()).toISOString(),
                                       storageId,
        );
        const existing = admitted.operation;
        if (existing && (existing.account_id !== credential.account_id || existing.workload_id !== command.workload_id))
          throw new AdapterError('RESOURCE_NOT_FOUND', 404, 'Operation not found.');
        if (command.kind === 'operation_status') {
          if (!existing) throw new AdapterError('RESOURCE_NOT_FOUND', 404, 'Operation not found.');
          return Response.json({
            schema_version: 1,
            operation_id: operationId,
            state: existing.state,
            result: existing.result,
          });
        }
        if (
          existing?.result &&
          (!isQuery || admitted.replay) &&
          !['accepted', 'reconciling', 'outcome_unknown'].includes(existing.state)
        )
          return Response.json(existing.result.body, { status: existing.result.status });
          if (!isQuery) {
            // A restart without its former fixture capability must not erase a
            // may-have-dispatched marker or turn uncertainty into a safe block.
            if (['dispatching', 'reconciling', 'outcome_unknown'].includes(existing?.state))
              return errorResponse(new AdapterError('OUTCOME_UNKNOWN', 503, 'Prior dispatch requires observation reconciliation.', true), requestId, operationId);
            if (timestamp(command.expires_at) <= now())
              throw new AdapterError('POLICY_REJECTED', 422, 'Command authorization expired.');
            if (executor?.mode === 'sandbox-fixture' || executor?.mode === 'sandbox-live') {
              // Persist before crossing the effect boundary. Crash/unknown replay must never resubmit.
              if (!journal.claimDispatch(storageId, new Date(now()).toISOString()))
                return errorResponse(
                  new AdapterError(
                    'OUTCOME_UNKNOWN',
                    503,
                    'Dispatch may already have occurred; reconcile by observation.',
                    true,
                  ),
                  requestId,
                  operationId,
                );
              try {
                const result = await executor.execute(command, binding);
                const body = {
                  schema_version: 1,
                  operation_id: operationId,
                  state: 'observed',
                  fixture: executor.mode === 'sandbox-fixture',
                  ...result,
                };
                journal.record(storageId, 'observed', { status: 200, body }, new Date(now()).toISOString());
                return Response.json(body);
              } catch {
                const response = errorResponse(
                  new AdapterError(
                    'OUTCOME_UNKNOWN',
                    503,
                    'Dispatch outcome unknown; reconcile by observation.',
                    true,
                  ),
                  requestId,
                  operationId,
                );
                const body = await response.json();
                journal.record(
                  storageId,
                  'outcome_unknown',
                  { status: response.status, body },
                  new Date(now()).toISOString(),
                );
                return Response.json(body, { status: response.status });
              }
            }
            const response = errorResponse(
              new AdapterError(
                'POLICY_UNCONFIGURED',
                503,
                'Lifecycle unavailable: approved environment, bounded policy and independent signer service capability are not implemented.',
              ),
              requestId,
              operationId,
            );
            const body = await response.json();
            journal.record(storageId, 'blocked', { status: response.status, body }, new Date(now()).toISOString());
            return Response.json(body, { status: response.status });
          }
          // Persist the inbox and query step before any outbound SDK access. Unknown/crash resumes queries only.
          journal.record(storageId, 'reconciling', null, new Date(now()).toISOString());
          try {
            const d = binding.deployment;
            if (
              binding.chain_id !== command.chain_id ||
              binding.desired_generation !== command.desired_generation ||
              binding.image_digest !== command.image_digest
            )
              throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Owned workload binding does not match query.', true);
              if (!reader || !d)
                throw new AdapterError(
                  'DEPENDENCY_UNAVAILABLE',
                  503,
                  'Approved deployment binding or query transport unavailable.',
                  true,
                );
              strict(d, ['owner', 'dseq']);
              if (
                !/^akash1[023456789acdefghjklmnpqrstuvwxyz]{38}$/.test(d.owner) ||
                !/^[1-9]\d{0,19}$/.test(d.dseq) ||
                BigInt(d.dseq) > 18446744073709551615n
              )
                throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Invalid owned deployment binding.', true);
                const observed = await reader.observe(d);
                const observation = { ...command, ...observed, observed_at: new Date(now()).toISOString() };
                journal.record(storageId, 'observed', { status: 200, body: observation }, observation.observed_at);
                return Response.json(observation);
          } catch (error) {
            const response = errorResponse(
              error instanceof AdapterError
              ? error
              : new AdapterError(
                'PROVIDER_UNAVAILABLE',
                503,
                'Chain query unavailable; outcome remains unknown.',
                true,
              ),
              requestId,
              operationId,
            );
            const body = await response.json();
            journal.record(
              storageId,
              'outcome_unknown',
              { status: response.status, body },
              new Date(now()).toISOString(),
            );
            return Response.json(body, { status: response.status });
          }
      } finally {
        inflight--;
      }
    } catch (error) {
      return errorResponse(error, requestId, operationId);
    }
  };
}
