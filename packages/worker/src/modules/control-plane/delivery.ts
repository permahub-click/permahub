import { ControlError } from './commands';
export interface OutboxEvent {
  event_id: string;
  command_id: string;
  account_id: string;
  type: string;
  resource_id: string;
  version: number;
  lease_owner: string;
  lease_until: number;
  attempts: number;
}
export interface ReconcileJob {
  id: string;
  account_id: string;
  command_id: string;
  resource_id: string;
  state: string;
  next_run_at: number;
  deadline_at: number;
  attempt: number;
  lease_owner: string;
  lease_until: number;
  version: number;
}
function validLease(owner: string, seconds: number) {
  if (!owner || !Number.isSafeInteger(seconds) || seconds <= 0)
    throw new ControlError('INVALID_ARGUMENT', 400, 'Finite lease and owner required');
}
// At-least-once dispatcher. Notifications are hints; this indexed SQL poll is recovery.
export async function claimOutbox(
  db: D1DatabaseSession,
  owner: string,
  leaseSeconds: number,
  limit: number,
  now = Math.floor(Date.now() / 1000),
): Promise<OutboxEvent[]> {
  validLease(owner, leaseSeconds);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new ControlError('INVALID_ARGUMENT', 400, 'Invalid poll limit');
  const result = await db
    .prepare(
      `UPDATE outbox SET lease_owner=?,lease_until=?,version=version+1,attempts=attempts+1 WHERE event_id IN(SELECT event_id FROM outbox WHERE delivered_at IS NULL AND (lease_until IS NULL OR lease_until<=?) ORDER BY created_at,event_id LIMIT ?) AND delivered_at IS NULL AND (lease_until IS NULL OR lease_until<=?) RETURNING *`,
    )
    .bind(owner, now + leaseSeconds, now, limit, now)
    .all<OutboxEvent>();
  return result.results;
}
export async function markOutboxDelivered(
  db: D1DatabaseSession,
  event: OutboxEvent,
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const result = await db
    .prepare(
      'UPDATE outbox SET delivered_at=?,lease_owner=NULL,lease_until=NULL,version=version+1 WHERE event_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL',
    )
    .bind(now, event.event_id, event.version, event.lease_owner, now)
    .run();
  return result.meta.changes === 1;
}
// Persist inbox and first step BEFORE any external effect. A duplicate delivery must
// inspect/reconcile the durable step instead of re-executing an uncertain effect.
export async function admitInbox(
  db: D1DatabaseSession,
  consumer: string,
  event: OutboxEvent,
  step: string,
  now = Math.floor(Date.now() / 1000),
): Promise<'new' | 'duplicate'> {
  if (!consumer || !step) throw new ControlError('INVALID_ARGUMENT', 400, 'Consumer and step required');
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO command_guards VALUES(?,'event',CASE WHEN EXISTS(SELECT 1 FROM outbox WHERE event_id=? AND command_id=? AND account_id=? AND resource_id=?) THEN 1 ELSE 0 END)`,
        )
        .bind(id, event.event_id, event.command_id, event.account_id, event.resource_id),
      db.prepare('INSERT INTO inbox VALUES(?,?,?)').bind(consumer, event.event_id, now),
      db
        .prepare(
          `INSERT INTO operation_steps(command_id,step,state,version,updated_at) VALUES(?,?,'pending',1,?) ON CONFLICT DO NOTHING`,
        )
        .bind(event.command_id, step, now),
    ]);
    return 'new';
  } catch (error) {
    if (await db.prepare('SELECT 1 FROM inbox WHERE consumer=? AND event_id=?').bind(consumer, event.event_id).first())
      return 'duplicate';
    throw error;
  }
}
export async function claimReconcileJob(
  db: D1DatabaseSession,
  owner: string,
  leaseSeconds: number,
  now = Math.floor(Date.now() / 1000),
): Promise<ReconcileJob | null> {
  validLease(owner, leaseSeconds);
  // Deadline expiry deliberately retains manual attention responsibility. It never
  // deletes a job or releases reservations for potentially live external resources.
  await db
    .prepare(
      "UPDATE reconcile_jobs SET state='manual_attention',version=version+1 WHERE state NOT IN ('complete','manual_attention') AND deadline_at<=? AND (lease_until IS NULL OR lease_until<=?)",
    )
    .bind(now, now)
    .run();
  return db
    .prepare(
      `UPDATE reconcile_jobs SET state='running',lease_owner=?,lease_until=?,attempt=attempt+1,version=version+1 WHERE id=(SELECT id FROM reconcile_jobs WHERE state IN ('due','running','outcome_unknown') AND next_run_at<=? AND deadline_at>? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_run_at,id LIMIT 1) AND (lease_until IS NULL OR lease_until<=?) RETURNING *`,
    )
    .bind(owner, now + leaseSeconds, now, now, now, now)
    .first<ReconcileJob>();
}
export async function finishReconcileStep(
  db: D1DatabaseSession,
  job: ReconcileJob,
  step: string,
  expectedStepVersion: number,
  state: 'waiting_external' | 'outcome_unknown' | 'reconciling' | 'succeeded' | 'failed' | 'manual_attention',
  options: { nextRunAt: number; receiptRef?: string; complete?: boolean },
  now = Math.floor(Date.now() / 1000),
): Promise<void> {
  if (!Number.isSafeInteger(options.nextRunAt))
    throw new ControlError('INVALID_ARGUMENT', 400, 'Finite reconcile schedule required');
  if (options.complete && state !== 'succeeded' && state !== 'failed')
    throw new ControlError('INVALID_ARGUMENT', 400, 'Completion requires an explicitly confirmed success or failure');
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO command_guards VALUES(?,'fence',CASE WHEN EXISTS(SELECT 1 FROM reconcile_jobs WHERE id=? AND command_id=? AND account_id=? AND resource_id=? AND state='running' AND version=? AND lease_owner=? AND lease_until>?) THEN 1 ELSE 0 END)`,
        )
        .bind(id, job.id, job.command_id, job.account_id, job.resource_id, job.version, job.lease_owner, now),
      db
        .prepare(
          `INSERT INTO command_guards VALUES(?,'step',CASE WHEN EXISTS(SELECT 1 FROM operation_steps WHERE command_id=? AND step=? AND version=? AND state NOT IN ('succeeded','failed')) THEN 1 ELSE 0 END)`,
        )
        .bind(id, job.command_id, step, expectedStepVersion),
      db
        .prepare(
          'UPDATE operation_steps SET state=?,version=version+1,updated_at=?,receipt_ref=COALESCE(?,receipt_ref) WHERE command_id=? AND step=? AND version=?',
        )
        .bind(state, now, options.receiptRef ?? null, job.command_id, step, expectedStepVersion),
      db
        .prepare(
          'UPDATE reconcile_jobs SET state=?,next_run_at=?,lease_owner=NULL,lease_until=NULL,version=version+1 WHERE id=? AND version=?',
        )
        .bind(
          options.complete
            ? 'complete'
            : state === 'manual_attention'
              ? 'manual_attention'
              : state === 'outcome_unknown'
                ? 'outcome_unknown'
                : 'due',
          options.nextRunAt,
          job.id,
          job.version,
        ),
    ]);
  } catch (error) {
    if (String(error).includes('CHECK constraint failed'))
      throw new ControlError('VERSION_CONFLICT', 409, 'Stale reconciliation lease or step');
    throw error;
  }
}
// Consumers must recheck this immediately before each new publication/spend. It
// does not grant provider/signing permission; those boundaries check separately.
export async function assertCommandAuthorization(db: D1DatabaseSession, commandId: string): Promise<void> {
  const row = await db
    .prepare(
      `SELECT 1 FROM commands c JOIN accounts a ON a.id=c.account_id JOIN account_keys k ON k.id=c.key_id AND k.account_id=c.account_id WHERE c.id=? AND a.status='active' AND a.auth_version=c.auth_version AND k.status='active' AND k.role='owner' AND c.status IN ('accepted','running')`,
    )
    .bind(commandId)
    .first();
  if (!row) throw new ControlError('FORBIDDEN', 403, 'Operation authorization is no longer current');
}

export interface OutboxDispatchOptions {
  owner: string;
  leaseSeconds: number;
  limit: number;
  now?: number;
  send: (event: OutboxEvent) => Promise<void>;
}
/** Downstream acceptance is not evidence that a provider effect completed.
 * Consumers deduplicate deliveries by event_id. */
export async function dispatchOutbox(db: D1DatabaseSession, options: OutboxDispatchOptions) {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const events = await claimOutbox(db, options.owner, options.leaseSeconds, options.limit, now);
  const result = { claimed: events.length, delivered: 0, retried: 0, stale: 0 };
  for (const event of events) {
    try {
      await options.send(event);
    } catch {
      const failedAt = options.now ?? Math.floor(Date.now() / 1000);
      const retry = await db
        .prepare(
          'UPDATE outbox SET lease_owner=NULL,lease_until=?,version=version+1 WHERE event_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL',
        )
        .bind(
          failedAt + Math.min(3600, 2 ** Math.min(12, event.attempts)),
          event.event_id,
          event.version,
          event.lease_owner,
          failedAt,
        )
        .run();
      if (retry.meta.changes === 1) result.retried++;
      else result.stale++;
      continue;
    }
    if (await markOutboxDelivered(db, event, options.now ?? Math.floor(Date.now() / 1000))) result.delivered++;
    else result.stale++;
  }
  return result;
}
