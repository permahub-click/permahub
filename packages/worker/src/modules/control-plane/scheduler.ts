import { MAX_PENDING_DEVICES } from '../account-auth/service';
import type { Env } from '../../core';
import { recordTrustedWorkloadObservation } from '../products/reconciliation';

const counters = [
  'device_pending',
  'claimed',
  'retried',
  'failed',
  'unknown',
  'completed',
  'marked_manual_attention',
  'delivered',
  'stale',
  'submitted',
  'running',
  'stopped',
  'raced',
  'expired',
  'activated',
  'scanned',
  'duplicate',
  'outbox_pending',
  'outbox_failed',
  'renewal_unknown',
  'renewal_manual',
  'renewal_due',
  'observation_due',
  'cursor_conflicts',
] as const;

// Explicit projection prevents operation IDs, provider responses and exceptions reaching logs.
export async function reportScheduled(consumer: string, task: () => Promise<unknown>) {
  const metrics: Record<string, number> = {};
  let skipped = false;
  try {
    const value = (await task()) as Record<string, unknown> | undefined;
    skipped = Boolean(value?.skipped);
    for (const key of counters) {
      const count = value?.[key];
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) metrics[key] = count;
    }
  } catch {
    const event = { event: 'scheduler.consumer', consumer, status: 'failed', alert: true };
    console.error(event);
    return event;
  }
  const alert =
    skipped ||
    (metrics.device_pending ?? 0) >= MAX_PENDING_DEVICES ||
    [
      'failed',
      'unknown',
      'marked_manual_attention',
      'outbox_failed',
      'renewal_unknown',
      'renewal_manual',
      'cursor_conflicts',
    ].some((key) => metrics[key]) ||
    ['outbox_pending', 'renewal_due', 'observation_due'].some((key) => (metrics[key] ?? 0) >= 101);
  const status = skipped ? 'skipped' : metrics.failed ? 'failed' : 'completed';
  const event = { event: 'scheduler.consumer', consumer, status, alert, ...metrics };
  if (alert) console.warn(event);
  else console.info(event);
  return event;
}

// A sample of 101 means at least 101. No unbounded COUNT of historical evidence.
export async function backlog(db: D1DatabaseSession) {
  const row = await db
    .prepare(`SELECT
 (SELECT count(*) FROM (SELECT 1 FROM account_auth_devices WHERE status='pending' AND expires_at>unixepoch() LIMIT ${MAX_PENDING_DEVICES})) AS device_pending,
 (SELECT count(*) FROM (SELECT 1 FROM outbox WHERE delivered_at IS NULL AND failed_at IS NULL LIMIT 101)) AS outbox_pending,
 (SELECT count(*) FROM (SELECT 1 FROM outbox WHERE failed_at IS NOT NULL LIMIT 101)) AS outbox_failed,
 (SELECT count(*) FROM (SELECT 1 FROM storage_renewal_jobs WHERE state='outcome_unknown' LIMIT 101)) AS renewal_unknown,
 (SELECT count(*) FROM (SELECT 1 FROM storage_renewal_jobs WHERE manual_attention=1 LIMIT 101)) AS renewal_manual,
 (SELECT count(*) FROM (SELECT 1 FROM storage_renewal_jobs WHERE manual_attention=0 AND state IN ('prepared','failed','publishing','outcome_unknown') AND next_run_at<=unixepoch() AND (lease_until IS NULL OR lease_until<=unixepoch()) LIMIT 101)) AS renewal_due,
 (SELECT count(*) FROM (SELECT 1 FROM product_workloads WHERE network='akash-sandbox' AND desired_state='running' AND (expires_at IS NULL OR expires_at>unixepoch()) LIMIT 101)) AS observation_due`)
    .first();
  if (!row) throw new Error('Missing backlog snapshot');
  return row;
}

export async function observePage(
  db: D1DatabaseSession,
  port: Env['AKASH_OBSERVATION_ADAPTER'],
  now = Math.floor(Date.now() / 1000),
) {
  if (!port) return { skipped: true };
  // Freeze an upper bound per sweep so new high IDs cannot postpone wraparound.
  const cursor = await db
    .prepare(`SELECT after_id, version, COALESCE(NULLIF(through_id,''),
 (SELECT max(id) FROM product_workloads WHERE network='akash-sandbox' AND desired_state='running'),'') AS high
 FROM observation_cursor WHERE singleton=1`)
    .first<{ after_id: string; version: number; high: string }>();
  if (!cursor) throw new Error('Missing observation cursor');
  const { results } = await db
    .prepare(`SELECT id,account_id FROM product_workloads
 WHERE network='akash-sandbox' AND desired_state='running' AND id>? AND id<=?
 AND (expires_at IS NULL OR expires_at>?) ORDER BY id LIMIT 26`)
    .bind(cursor.after_id, cursor.high, now)
    .all<{ id: string; account_id: string }>();
  const result = { scanned: 0, completed: 0, duplicate: 0, failed: 0, cursor_conflicts: 0 };
  for (const row of results.slice(0, 25)) {
    result.scanned++;
    try {
      const observation = await recordTrustedWorkloadObservation(db, row.account_id, row.id, port, now);
      if (observation.status === 'duplicate') result.duplicate++;
      else result.completed++;
    } catch {
      result.failed++;
    }
  }
  // Advance past failed attempts as well. An overlapping older tick must not rewind the cursor.
  const next = results.length > 25 ? results[24]!.id : '';
  const changed = await db
    .prepare('UPDATE observation_cursor SET after_id=?,through_id=?,version=version+1 WHERE singleton=1 AND version=?')
    .bind(next, next ? cursor.high : '', cursor.version)
    .run();
  if (!changed.meta.changes) result.cursor_conflicts++;
  return result;
}
