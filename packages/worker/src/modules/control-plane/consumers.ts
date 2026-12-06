import type { Env } from '../../core';
import { dispatchBuildEvent } from '../builds/delivery';
import type { BuildPipeline } from '../builds/ports';
import { expireProductWorkloads, renewStorageGenerations } from '../products/reconciliation';
import { markOutboxDelivered, type OutboxEvent } from './delivery';

export interface ConsumerEnv extends Env {
  /** Trusted application adapter, constructed from approved builder configuration. */
  BUILD_PIPELINE?: BuildPipeline;
}
export interface ConsumerOptions {
  limit: number;
  now?: number;
  owner?: string;
}
const unixNow = () => Math.floor(Date.now() / 1000);
function boundedLimit(limit: number, max: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > max)
    throw new Error('Consumer limit must be between 1 and ' + max);
}
function eventOwner(options: ConsumerOptions) {
  return options.owner || crypto.randomUUID();
}

async function claimOutboxBatch(
  db: D1DatabaseSession,
  options: ConsumerOptions,
  where: string,
  values: (string | number)[],
): Promise<OutboxEvent[]> {
  const now = options.now ?? unixNow();
  const owner = eventOwner(options);
  const until = now + 300;
  const result = await db
    .prepare(
      'UPDATE outbox SET lease_owner=?,lease_until=?,version=version+1,attempts=attempts+1 ' +
        'WHERE event_id IN (SELECT event_id FROM outbox WHERE delivered_at IS NULL AND failed_at IS NULL AND (lease_until IS NULL OR lease_until<=?) AND ' +
        where +
        ' ORDER BY created_at,event_id LIMIT ?) AND delivered_at IS NULL AND failed_at IS NULL AND (lease_until IS NULL OR lease_until<=?) RETURNING *',
    )
    .bind(owner, until, now, ...values, options.limit, now)
    .all<OutboxEvent>();
  return result.results;
}

async function retryOrFailOutbox(db: D1DatabaseSession, event: OutboxEvent, now: number) {
  if (event.attempts > 5) {
    await db.batch([
      db
        .prepare(
          'UPDATE outbox SET failed_at=?,failure_reason=?,lease_owner=NULL,lease_until=NULL,version=version+1 WHERE event_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL AND failed_at IS NULL',
        )
        .bind(now, 'retry_limit_exceeded', event.event_id, event.version, event.lease_owner, now),
      db
        .prepare(
          'INSERT INTO audit_events(id,account_id,actor,operation_id,event_type,resource_id,redacted_detail,created_at) ' +
            "SELECT lower(hex(randomblob(16))),account_id,'system:outbox',command_id,'outbox.delivery.failed',resource_id,?,? " +
            'FROM outbox WHERE event_id=? AND version=? AND failed_at=? AND failure_reason=?',
        )
        .bind(
          JSON.stringify({ event_id: event.event_id, attempts: event.attempts, reason: 'retry_limit_exceeded' }),
          now,
          event.event_id,
          event.version + 1,
          now,
          'retry_limit_exceeded',
        ),
    ]);
    return 'failed' as const;
  }
  const retryAt = now + Math.min(3600, 2 ** Math.min(12, event.attempts));
  const result = await db
    .prepare(
      'UPDATE outbox SET lease_owner=NULL,lease_until=?,version=version+1 WHERE event_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL AND failed_at IS NULL',
    )
    .bind(retryAt, event.event_id, event.version, event.lease_owner, now)
    .run();
  return result.meta.changes === 1 ? ('retried' as const) : ('stale' as const);
}

/** Bounded generic outbox consumer. Build events are reserved for the trusted build pipeline consumer. */
export async function dispatchOutboxEvents(db: D1DatabaseSession, env: ConsumerEnv, options: ConsumerOptions) {
  boundedLimit(options.limit, 100);
  if (!env.OUTBOX_EVENTS)
    return { claimed: 0, delivered: 0, retried: 0, failed: 0, stale: 0, skipped: 'outbox adapter unavailable' };
  const events = await claimOutboxBatch(db, options, "type NOT IN ('builds.submit','builds.cancel')", []);
  const result = { claimed: events.length, delivered: 0, retried: 0, failed: 0, stale: 0 };
  for (const event of events) {
    try {
      await env.OUTBOX_EVENTS.send(event);
      if (await markOutboxDelivered(db, event, options.now ?? unixNow())) result.delivered++;
      else result.stale++;
    } catch {
      const outcome = await retryOrFailOutbox(db, event, options.now ?? unixNow());
      if (outcome === 'retried') result.retried++;
      else if (outcome === 'failed') result.failed++;
      else result.stale++;
    }
  }
  return result;
}

/** Dispatches only persisted build outbox work. A missing trusted pipeline leaves leases and phases untouched. */
export async function dispatchPendingBuilds(db: D1DatabaseSession, env: ConsumerEnv, options: ConsumerOptions) {
  boundedLimit(options.limit, 100);
  if (!env.BUILD_PIPELINE)
    return { claimed: 0, submitted: 0, running: 0, failed: 0, skipped: 'trusted build pipeline unavailable' };
  const filter =
    "type IN ('builds.submit','builds.cancel') AND EXISTS(SELECT 1 FROM source_builds b WHERE ((outbox.type='builds.submit' AND b.operation_id=outbox.command_id AND b.dispatch_state IN ('created','authorized')) OR (outbox.type='builds.cancel' AND b.id=outbox.resource_id AND b.dispatch_state IN ('created','authorized','submitted','running'))))";
  const events = await claimOutboxBatch(db, options, filter, []);
  const result = { claimed: events.length, submitted: 0, running: 0, failed: 0 };
  for (const event of events) {
    try {
      const build = await dispatchBuildEvent(db, event, env.BUILD_PIPELINE);
      if (build.dispatch_state === 'submitted') result.submitted++;
      if (build.dispatch_state === 'running') result.running++;
    } catch {
      if ((await retryOrFailOutbox(db, event, options.now ?? unixNow())) === 'failed') result.failed++;
    }
  }
  return result;
}

/** Expiry persists stopped desired-state and a durable workloads.stop outbox intent. */
export async function pollExpiredWorkloads(db: D1DatabaseSession, _env: ConsumerEnv, options: ConsumerOptions) {
  boundedLimit(options.limit, 100);
  return expireProductWorkloads(db, { now: options.now, limit: options.limit, cleanupDeadlineSeconds: 300 });
}

/** The trusted renewal port creates/claims due jobs before it performs any publication. */
export async function scheduleRenewals(db: D1DatabaseSession, env: ConsumerEnv, options: ConsumerOptions) {
  boundedLimit(options.limit, 100);
  if (!env.STORAGE_RENEWAL)
    return { claimed: 0, activated: 0, failed: 0, skipped: 'storage renewal adapter unavailable' };
  return renewStorageGenerations(db, env.STORAGE_RENEWAL, {
    owner: eventOwner(options),
    now: options.now,
    limit: options.limit,
  });
}

/** Retains overdue or ownerless external work for an operator; never deletes it. */
export async function cleanupOrphanResources(db: D1DatabaseSession, _env: ConsumerEnv, options: ConsumerOptions) {
  boundedLimit(options.limit, 100);
  const now = options.now ?? unixNow();
  const due = await db
    .prepare(
      'SELECT j.id,j.account_id,j.command_id,j.resource_id,j.version, ' +
        "CASE WHEN j.deadline_at<=? THEN 'deadline_expired' ELSE 'resource_owner_missing' END AS reason FROM reconcile_jobs j " +
        "WHERE j.state NOT IN ('complete','manual_attention') AND (j.deadline_at<=? OR (" +
        'NOT EXISTS(SELECT 1 FROM source_builds b WHERE b.id=j.resource_id AND b.account_id=j.account_id) AND ' +
        'NOT EXISTS(SELECT 1 FROM product_workloads w WHERE w.id=j.resource_id AND w.account_id=j.account_id))) ' +
        'AND (j.lease_until IS NULL OR j.lease_until<=?) ' +
        'ORDER BY deadline_at,id LIMIT ?',
    )
    .bind(now, now, now, options.limit)
    .all<{
      id: string;
      account_id: string;
      command_id: string;
      resource_id: string;
      version: number;
      reason: string;
    }>();
  let marked = 0,
    raced = 0;
  for (const job of due.results) {
    const guardId = crypto.randomUUID();
    try {
      await db.batch([
        db
          .prepare(
            "UPDATE reconcile_jobs SET state='manual_attention',lease_owner=NULL,lease_until=NULL,version=version+1 WHERE id=? AND version=? AND (deadline_at<=? OR (NOT EXISTS(SELECT 1 FROM source_builds b WHERE b.id=reconcile_jobs.resource_id AND b.account_id=reconcile_jobs.account_id) AND NOT EXISTS(SELECT 1 FROM product_workloads w WHERE w.id=reconcile_jobs.resource_id AND w.account_id=reconcile_jobs.account_id))) AND (lease_until IS NULL OR lease_until<=?) AND state NOT IN ('complete','manual_attention')",
          )
          .bind(job.id, job.version, now, now),
        db
          .prepare('INSERT INTO command_guards VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)')
          .bind(guardId, 'orphan-reconcile-deadline'),
        db
          .prepare(
            "UPDATE operation_steps SET state='manual_attention',version=version+1,updated_at=? WHERE command_id=? AND state NOT IN ('succeeded','failed','manual_attention')",
          )
          .bind(now, job.command_id),
        db
          .prepare(
            'INSERT INTO audit_events(id,account_id,actor,operation_id,event_type,resource_id,redacted_detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
          )
          .bind(
            crypto.randomUUID(),
            job.account_id,
            'system:cleanup',
            job.command_id,
            'reconcile.manual_attention',
            job.resource_id,
            JSON.stringify({ reconcile_job_id: job.id, reason: job.reason }),
            now,
          ),
      ]);
      marked++;
    } catch (error) {
      if (!String(error).includes('CHECK constraint failed: allowed=1')) throw error;
      raced++;
    }
  }
  return { scanned: due.results.length, marked_manual_attention: marked, raced };
}
