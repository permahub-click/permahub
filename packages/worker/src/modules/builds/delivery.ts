import {
  buildObservationSchema,
  buildPolicySchema,
  createBuildClient,
  hashJSON,
  integer,
  requireValue,
  verifyCompletedBuild,
  type BuildObservation,
  type BuildResult,
  type VerifiedBuild,
} from '@permahub/builds';
import { ControlError, type SqlGuard } from '../control-plane/commands';
import { projectPermission } from '../access/policy';
import {
  admitInbox,
  assertCommandAuthorization,
  markOutboxDelivered,
  type OutboxEvent,
} from '../control-plane/delivery';
import { approvedPolicy, assertPipelineConfigured, guard, loadBuild, policyGuard, verifyOwnedSource } from './domain';
import type { BuildPipeline, BuildRow, StoredBuildRequest } from './ports';

const terminal = (state: string) => ['ready', 'failed', 'cancelled', 'expired'].includes(state);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const ranks: Record<string, number> = { queued: 0, fetching: 1, building: 2, scanning: 3, publishing: 4, ready: 5 };
async function buildAuthorizationGuard(db: D1DatabaseSession, stored: StoredBuildRequest): Promise<SqlGuard> {
  const actor = await db
    .prepare('SELECT account_id FROM commands WHERE id=?')
    .bind(stored.row.operation_id)
    .first<{ account_id: string }>();
  if (!actor) throw new ControlError('FORBIDDEN', 403, 'Build actor is unavailable');
  const access = projectPermission('?', actor.account_id, 'write');
  return guard(
    'build-command-authorization',
    `EXISTS(SELECT 1 FROM commands c JOIN accounts a ON a.id=c.account_id JOIN account_keys k ON k.id=c.key_id AND k.account_id=c.account_id WHERE c.id=? AND c.account_id=? AND c.auth_version=a.auth_version AND a.status='active' AND k.status='active' AND k.role='owner' AND c.status IN ('accepted','running')) AND ${access.predicate}`,
    [stored.row.operation_id, actor.account_id, stored.request.project_id, ...access.values],
    'FORBIDDEN',
    403,
    'Build actor no longer has write permission',
  );
}
async function assertBuildAuthorization(db: D1DatabaseSession, stored: StoredBuildRequest): Promise<SqlGuard> {
  await assertCommandAuthorization(db, stored.row.operation_id);
  const authorization = await buildAuthorizationGuard(db, stored);
  if (
    !(await db
      .prepare(`SELECT 1 WHERE ${authorization.predicate}`)
      .bind(...authorization.values)
      .first())
  )
    throw new ControlError('FORBIDDEN', 403, 'Build actor no longer has write permission');
  return authorization;
}
function buildGuardStatement(db: D1DatabaseSession, id: string, g: SqlGuard): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO command_guards(command_id,guard_name,allowed) SELECT ?,?,CASE WHEN (${g.predicate}) THEN 1 ELSE 0 END`,
    )
    .bind(id, g.name, ...g.values);
}

async function storedPolicy(stored: StoredBuildRequest, pipeline: BuildPipeline) {
  assertPipelineConfigured(pipeline);
  const policy = buildPolicySchema.parse(pipeline.configuration.policy);
  requireValue(
    policy.version === stored.row.policy_version && (await hashJSON(policy)) === stored.row.policy_sha256,
    'Configured pipeline does not match immutable build policy',
  );
  return policy;
}
function resultTime(result: BuildResult): string {
  return result.state === 'ready' ? result.verified_at : result.observed_at;
}

/** Private persistence receives only output verified by the package client or callback
 * verifier below. No HTTP handler accepts a preconstructed `ready` DTO from a client.
 */
async function persistResult(
  db: D1DatabaseSession,
  stored: StoredBuildRequest,
  sequence: number,
  result: BuildResult,
  evidenceHash: string,
  pipeline: BuildPipeline,
): Promise<BuildRow> {
  const { row, request } = stored;
  integer(sequence, 1);
  if (sequence <= row.observation_sequence) {
    if (sequence === row.observation_sequence && evidenceHash === row.observation_sha256) return row;
    throw new ControlError('VERSION_CONFLICT', 409, 'Stale or conflicting build observation');
  }
  if (terminal(row.state)) throw new ControlError('CONFLICT', 409, 'Build already has a terminal observation');
  requireValue(
    result.build_id === request.build_id &&
      result.operation_id === request.operation_id &&
      result.request_sha256 === row.request_sha256,
    'Build observation binding mismatch',
    'INTEGRITY_MISMATCH',
  );
  const at = resultTime(result);
  requireValue(
    Date.parse(at) <= Date.now() && at >= request.created_at && (!row.observed_at || at >= row.observed_at),
    'Build observation timestamp is stale or invalid',
  );
  const nextRank = ranks[result.state];
  const previousRank = ranks[row.state];
  requireValue(
    nextRank === undefined || previousRank === undefined || nextRank >= previousRank,
    'Build phase cannot regress',
  );
  const batchId = crypto.randomUUID();
  const guards = [
    guard(
      'observation-version',
      'EXISTS(SELECT 1 FROM source_builds WHERE id=? AND version=? AND observation_sequence=? AND cancel_requested=?)',
      [row.id, row.version, row.observation_sequence, row.cancel_requested],
    ),
  ];
  let ready: VerifiedBuild | null = null;
  if (result.state === 'ready') {
    ready = result;
    if (row.cancel_requested)
      throw new ControlError('CONFLICT', 409, 'Build was cancelled; late completion cannot become ready');
    const approved = await approvedPolicy(db, row.account_id, pipeline);
    guards.push(
      policyGuard(row.account_id, approved),
      await buildAuthorizationGuard(db, stored),
      guard(
        'build-cancellation-fence',
        'EXISTS(SELECT 1 FROM source_builds WHERE id=? AND cancel_requested=0)',
        [row.id],
        'CONFLICT',
        409,
        'Build cancellation prevents publication readiness',
      ),
    );
  }
  const reason = result.state === 'ready' ? null : result.reason_code;
  const commandStatus =
    result.state === 'ready'
      ? 'succeeded'
      : result.state === 'cancelled'
        ? 'cancelled'
        : result.state === 'failed' || result.state === 'expired'
          ? 'failed'
          : 'running';
  const stepState =
    result.state === 'ready' || result.state === 'cancelled'
      ? 'succeeded'
      : result.state === 'failed' || result.state === 'expired'
        ? 'failed'
        : result.state === 'unknown'
          ? 'outcome_unknown'
          : 'waiting_external';
  const time = nowSeconds();
  const dispatchState =
    result.state === 'queued'
      ? 'submitted'
      : ['fetching', 'building', 'scanning', 'publishing'].includes(result.state)
        ? 'running'
        : terminal(result.state)
          ? 'completed'
          : row.dispatch_state;
  const cancelOutcome = result.state === 'cancelled' ? 'cancelled' : 'already_terminated';
  const cancelEvent = result.state === 'cancelled' ? 'build.cancel.completed' : 'build.cancel.auto_completed';
  try {
    await db.batch([
      ...guards.map((g) =>
        db
          .prepare(
            'INSERT INTO command_guards(command_id,guard_name,allowed) SELECT ?,?,CASE WHEN (' +
              g.predicate +
              ') THEN 1 ELSE 0 END',
          )
          .bind(batchId, g.name, ...g.values),
      ),
      db
        .prepare(
          'UPDATE source_builds SET state=?,dispatch_state=?,version=version+1,observation_sequence=?,observation_sha256=?,observed_at=?,reason_code=?,image_json=?,provenance_json=?,provenance_sha256=?,verified_at=? WHERE id=? AND version=?',
        )
        .bind(
          result.state,
          dispatchState,
          sequence,
          evidenceHash,
          at,
          reason,
          ready ? JSON.stringify(ready.image) : null,
          ready ? JSON.stringify(ready.provenance) : null,
          ready?.provenance_sha256 ?? null,
          ready?.verified_at ?? null,
          row.id,
          row.version,
        ),
      ...(ready
        ? [
            db
              .prepare(
                "INSERT INTO build_artifacts(id,build_id,artifact_type,digest,registry_ref,created_at) SELECT ?,id,'oci_image',?,?,? FROM source_builds WHERE id=? AND state='ready' ON CONFLICT(build_id,artifact_type,digest) DO NOTHING",
              )
              .bind(crypto.randomUUID(), ready.image.digest, ready.image.registry_ref, time, row.id),
          ]
        : []),
      db
        .prepare('UPDATE commands SET status=?,error_code=? WHERE id=?')
        .bind(commandStatus, result.state === 'failed' || result.state === 'expired' ? reason : null, row.operation_id),
      db
        .prepare(
          "INSERT INTO operation_steps(command_id,step,state,version,updated_at,receipt_ref) VALUES(?,'build',?,1,?,?) ON CONFLICT(command_id,step) DO UPDATE SET state=excluded.state,version=operation_steps.version+1,updated_at=excluded.updated_at,receipt_ref=excluded.receipt_ref",
        )
        .bind(row.operation_id, stepState, time, evidenceHash),
      db
        .prepare('UPDATE reconcile_jobs SET state=?,next_run_at=?,version=version+1 WHERE command_id=?')
        .bind(
          terminal(result.state) ? 'complete' : result.state === 'unknown' ? 'outcome_unknown' : 'due',
          time + Math.ceil(pipeline.configuration.policy!.requestTimeoutMs / 1000),
          row.operation_id,
        ),
      db
        .prepare(
          'INSERT INTO audit_events(id,account_id,actor,operation_id,event_type,resource_id,redacted_detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
        )
        .bind(
          crypto.randomUUID(),
          row.account_id,
          pipeline.configuration.publisher!.publisher_id,
          row.operation_id,
          'builds.observed',
          row.id,
          JSON.stringify({ state: result.state, sequence, evidence_sha256: evidenceHash }),
          time,
        ),
      ...(terminal(result.state)
        ? [
            db
              .prepare(
                "INSERT INTO audit_events(id,account_id,actor,operation_id,event_type,resource_id,redacted_detail,created_at) SELECT lower(hex(randomblob(16))),account_id,'system:build-observer',id,?,?,?,? FROM commands WHERE resource_id=? AND type='builds.cancel' AND status='accepted'",
              )
              .bind(
                cancelEvent,
                row.id,
                JSON.stringify({ outcome: cancelOutcome, terminal_status: result.state }),
                time,
                row.id,
              ),
            db
              .prepare(
                "UPDATE operation_steps SET state='succeeded',version=version+1,updated_at=?,receipt_ref=? WHERE step='cancel' AND command_id IN (SELECT id FROM commands WHERE resource_id=? AND type='builds.cancel' AND status='accepted')",
              )
              .bind(time, evidenceHash, row.id),
            db
              .prepare(
                "UPDATE commands SET status='succeeded',result=json_set(result,'$.status','succeeded','$.outcome',?) WHERE resource_id=? AND type='builds.cancel' AND status='accepted'",
              )
              .bind(cancelOutcome, row.id),
          ]
        : []),
    ]);
  } catch (error) {
    if (String(error).includes('CHECK constraint failed')) {
      if (ready) {
        const latest = await loadBuild(db, row.id);
        if (latest.row.cancel_requested)
          throw new ControlError('CONFLICT', 409, 'Build cancellation prevents readiness');
        await assertBuildAuthorization(db, stored);
        await approvedPolicy(db, row.account_id, pipeline);
      }
      throw new ControlError('VERSION_CONFLICT', 409, 'Build observation raced with another command');
    }
    throw error;
  }
  return (await loadBuild(db, row.id)).row;
}

/** Call ONLY from an authenticated internal builder/publisher ingress. Deliberately no
 * public callback route: the caller must bind service identity, account and sequence.
 * A `completed` DTO is always verified again; plain `ready` input is rejected.
 */
export async function applyTrustedBuildObservation(
  db: D1DatabaseSession,
  buildId: string,
  sequence: number,
  observation: unknown,
  pipeline: BuildPipeline,
): Promise<BuildRow> {
  const stored = await loadBuild(db, buildId);
  const policy = await storedPolicy(stored, pipeline);
  const project = await db
    .prepare('SELECT kind FROM projects WHERE id=? AND account_id=?')
    .bind(stored.request.project_id, stored.row.account_id)
    .first<{ kind: string }>();
  if (!project) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Build project not found');
  const freeOutputLimit = project.kind === 'sites' ? 104_857_600 : 209_715_200;
  const boundedPolicy = { ...policy, maxOutputBytes: Math.min(policy.maxOutputBytes, freeOutputLimit) };
  const evidenceHash = await hashJSON(observation);
  if (sequence === stored.row.observation_sequence && evidenceHash === stored.row.observation_sha256) return stored.row;
  let result: BuildObservation | VerifiedBuild;
  if (observation && typeof observation === 'object' && 'state' in observation && observation.state === 'completed') {
    result = await verifyCompletedBuild(
      observation,
      stored.request,
      boundedPolicy,
      pipeline.configuration.publisher!,
      pipeline.configuration.registry!,
      Date.now(),
    );
  } else result = buildObservationSchema.parse(observation);
  return persistResult(db, stored, sequence, result, evidenceHash, pipeline);
}

/** Existing outbox dispatcher passes a fenced claimed event. Build dispatch phase and
 * submit-attempt journal are persisted before remote effects; inbox is recorded only
 * after a confirmed builder observation. Duplicate/ambiguous submits QUERY, never blindly resubmit.
 * This module does not claim unrelated domains' events or release uncertain usage.
 */
export async function dispatchBuildEvent(
  db: D1DatabaseSession,
  event: OutboxEvent,
  pipeline: BuildPipeline,
): Promise<BuildRow> {
  if (!['builds.submit', 'builds.cancel'].includes(event.type))
    throw new ControlError('INVALID_ARGUMENT', 400, 'Not a build event');
  const ownedEvent = await db
    .prepare(
      'SELECT 1 FROM outbox WHERE event_id=? AND command_id=? AND account_id=? AND resource_id=? AND type=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL',
    )
    .bind(
      event.event_id,
      event.command_id,
      event.account_id,
      event.resource_id,
      event.type,
      event.version,
      event.lease_owner,
      nowSeconds(),
    )
    .first();
  if (!ownedEvent) throw new ControlError('VERSION_CONFLICT', 409, 'Build outbox lease is stale');
  const stored = await loadBuild(db, event.resource_id, event.account_id);
  await storedPolicy(stored, pipeline);
  if (event.type === 'builds.submit') {
    // Persist the preflight phase before authorization or transport. The receipt
    // marker moves to attempted atomically with the authorized dispatch transition.
    await db
      .prepare(
        "INSERT INTO operation_steps(command_id,step,state,version,updated_at,receipt_ref) VALUES(?,'submit-dispatch','pending',1,?,?) ON CONFLICT DO NOTHING",
      )
      .bind(event.command_id, nowSeconds(), 'prepared')
      .run();
  }
  if (terminal(stored.row.state)) {
    await markOutboxDelivered(db, event);
    return stored.row;
  }
  const client = createBuildClient(pipeline.configuration);
  const dispatch = await db
    .prepare("SELECT receipt_ref FROM operation_steps WHERE command_id=? AND step='submit-dispatch'")
    .bind(event.command_id)
    .first<{ receipt_ref: string }>();
  let result: BuildResult;
  if (stored.row.cancel_requested) result = await client.cancel(stored.request);
  else if (dispatch?.receipt_ref !== 'prepared' || event.type === 'builds.cancel')
    result = await client.getStatus(stored.request);
  else {
    await assertBuildAuthorization(db, stored);
    const approved = await approvedPolicy(db, stored.row.account_id, pipeline);
    await verifyOwnedSource(pipeline, stored.request, approved.policy);
    // A concurrent cancellation after this check remains fenced at persistence and
    // arrives as a separate durable cancel event. Builder capability is job-scoped.
    const latest = await loadBuild(db, stored.row.id);
    if (latest.row.cancel_requested) result = await client.cancel(stored.request);
    else {
      await assertBuildAuthorization(db, stored);
      const claimId = crypto.randomUUID();
      const actorGuard = await buildAuthorizationGuard(db, stored);
      if (stored.row.dispatch_state === 'created') {
        await db.batch([
          buildGuardStatement(db, `${claimId}:authorize`, actorGuard),
          db
            .prepare(
              "INSERT INTO command_guards VALUES(?,'dispatch-lease',CASE WHEN EXISTS(SELECT 1 FROM outbox WHERE event_id=? AND command_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL) THEN 1 ELSE 0 END)",
            )
            .bind(claimId, event.event_id, event.command_id, event.version, event.lease_owner, nowSeconds()),
          db
            .prepare(
              "INSERT INTO command_guards VALUES(?,'dispatch-phase',CASE WHEN EXISTS(SELECT 1 FROM source_builds WHERE id=? AND dispatch_state='created') THEN 1 ELSE 0 END)",
            )
            .bind(claimId, stored.row.id),
          db
            .prepare("UPDATE source_builds SET dispatch_state='authorized' WHERE id=? AND dispatch_state='created'")
            .bind(stored.row.id),
          db
            .prepare('INSERT INTO command_guards VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)')
            .bind(claimId, 'dispatch-phase-update'),
        ]);
      }
      await db.batch([
        buildGuardStatement(db, `${claimId}:attempt`, actorGuard),
        db
          .prepare(
            "INSERT INTO command_guards VALUES(?,'dispatch-attempt-lease',CASE WHEN EXISTS(SELECT 1 FROM outbox WHERE event_id=? AND command_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL) THEN 1 ELSE 0 END)",
          )
          .bind(claimId, event.event_id, event.command_id, event.version, event.lease_owner, nowSeconds()),
        db
          .prepare(
            "INSERT INTO command_guards VALUES(?,'dispatch-attempt-phase',CASE WHEN EXISTS(SELECT 1 FROM source_builds WHERE id=? AND dispatch_state='authorized') THEN 1 ELSE 0 END)",
          )
          .bind(claimId, stored.row.id),
        db
          .prepare(
            "UPDATE operation_steps SET receipt_ref='attempted',version=version+1,updated_at=? WHERE command_id=? AND step='submit-dispatch' AND receipt_ref='prepared'",
          )
          .bind(nowSeconds(), event.command_id),
        db
          .prepare('INSERT INTO command_guards VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)')
          .bind(claimId, 'dispatch-attempt-claim'),
      ]);
      const claimed = true;
      result = claimed ? await client.submit(stored.request) : await client.getStatus(stored.request);
    }
  }
  // Reload so a cancellation committed during transport is visible. Ready evidence
  // is still rejected when cancel_requested=1; cancellation retains an outbox retry.
  const latest = await loadBuild(db, stored.row.id);
  const row = await persistResult(
    db,
    latest,
    latest.row.observation_sequence + 1,
    result,
    await hashJSON(result),
    pipeline,
  );
  if (result.state !== 'unknown')
    await admitInbox(db, 'source-builds-v1', event, event.type === 'builds.cancel' ? 'cancel' : 'build');
  await markOutboxDelivered(db, event);
  return row;
}

/** Bounded scheduler calls this for an owned pending build. No submit/redeploy occurs.
 * Expired unknown jobs retain their reservations and reconciliation responsibility.
 */
export async function reconcileBuild(
  db: D1DatabaseSession,
  buildId: string,
  pipeline: BuildPipeline,
): Promise<BuildRow> {
  const stored = await loadBuild(db, buildId);
  await storedPolicy(stored, pipeline);
  if (terminal(stored.row.state)) return stored.row;
  const client = createBuildClient(pipeline.configuration);
  const result = stored.row.cancel_requested
    ? await client.cancel(stored.request)
    : await client.getStatus(stored.request);
  const latest = await loadBuild(db, buildId);
  return persistResult(db, latest, latest.row.observation_sequence + 1, result, await hashJSON(result), pipeline);
}
