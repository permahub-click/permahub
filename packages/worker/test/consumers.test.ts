import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { cleanupOrphanResources, dispatchOutboxEvents, dispatchPendingBuilds, scheduleRenewals, type ConsumerEnv } from '../src/modules/control-plane/consumers';

const db = env.CONTROL_DB.withSession('first-primary');
async function seedOutbox(prefix: string) {
  const account = prefix + '-account', key = prefix + '-key', command = prefix + '-command', event = prefix + '-event';
  const publicKey = crypto.randomUUID().replaceAll('-', '').padEnd(64, '0');
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,1)").bind(account),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind(key, account, publicKey),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES(?,?,?,1,'fixture','fixture','hash','resource',1,'running','{}',1)").bind(command, account, key),
    db.prepare("INSERT INTO outbox(event_id,command_id,account_id,type,resource_id,created_at) VALUES(?,?,?,'fixture.notice','resource',1)").bind(event, command, account),
  ]);
  return { account, command, event };
}

it('claims and delivers outbox events, then stops retrying and audits after six failed attempts', async () => {
  const success = await seedOutbox('consumer-success'), delivered: string[] = [];
  const successResult = await dispatchOutboxEvents(db, { OUTBOX_EVENTS: { send: async event => { delivered.push(event.event_id); } } } as ConsumerEnv, { limit: 25, now: 100, owner: 'consumer' });
  expect(successResult).toMatchObject({ claimed: 1, delivered: 1, retried: 0 });
  expect(delivered).toEqual([success.event]);
  expect(await db.prepare('SELECT delivered_at FROM outbox WHERE event_id=?').bind(success.event).first()).toMatchObject({ delivered_at: 100 });

  const failed = await seedOutbox('consumer-failure');
  for (const now of [200, 202, 206, 214, 230, 262]) {
    const outcome = await dispatchOutboxEvents(db, { OUTBOX_EVENTS: { send: async () => { throw new Error('downstream unavailable'); } } } as ConsumerEnv, { limit: 25, now, owner: 'retry-consumer' });
    if (now < 262) expect(outcome).toMatchObject({ retried: 1, failed: 0 });
    else expect(outcome).toMatchObject({ failed: 1, retried: 0 });
  }
  expect(await db.prepare('SELECT failed_at,failure_reason,delivered_at,attempts FROM outbox WHERE event_id=?').bind(failed.event).first()).toMatchObject({ failed_at: 262, failure_reason: 'retry_limit_exceeded', delivered_at: null, attempts: 6 });
  expect(await db.prepare("SELECT event_type,redacted_detail FROM audit_events WHERE operation_id=?").bind(failed.command).first()).toMatchObject({ event_type: 'outbox.delivery.failed' });
});

it('does not claim build events until a trusted build pipeline is supplied', async () => {
  const seeded = await seedOutbox('consumer-build');
  await db.prepare("UPDATE outbox SET type='builds.submit' WHERE event_id=?").bind(seeded.event).run();
  const result = await dispatchPendingBuilds(db, {} as ConsumerEnv, { limit: 10, now: 300 });
  expect(result).toMatchObject({ skipped: 'trusted build pipeline unavailable', claimed: 0 });
  expect(await db.prepare('SELECT lease_owner,delivered_at,attempts FROM outbox WHERE event_id=?').bind(seeded.event).first()).toEqual({ lease_owner: null, delivered_at: null, attempts: 0 });
});

it('renewal poll requires its trusted storage adapter and polls real D1 when configured', async () => {
  expect(await scheduleRenewals(db, {} as ConsumerEnv, { limit: 10, now: 100 }))
    .toMatchObject({ skipped: 'storage renewal adapter unavailable', claimed: 0 });
  const adapter = {
    network: 'irys-devnet' as const,
    prepare: async () => { throw new Error('no due generations should be prepared'); },
    writeReceipt: async () => { throw new Error('no write expected'); },
    readback: async () => { throw new Error('no readback expected'); },
    verify: async () => { throw new Error('no verification expected'); },
  };
  expect(await scheduleRenewals(db, { STORAGE_RENEWAL: adapter } as ConsumerEnv, { limit: 10, now: 100 }))
    .toMatchObject({ claimed: 0, activated: 0, failed: 0 });
});

it('moves overdue reconcile work to manual attention and writes its audit event', async () => {
  const account = 'consumer-cleanup-account', key = 'consumer-cleanup-key', command = 'consumer-cleanup-command', job = 'consumer-cleanup-job';
  const publicKey = crypto.randomUUID().replaceAll('-', '').padEnd(64, '1');
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,1)").bind(account),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind(key, account, publicKey),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES(?,?,?,1,'fixture','fixture','hash','resource',1,'running','{}',1)").bind(command, account, key),
    db.prepare("INSERT INTO reconcile_jobs(id,account_id,command_id,resource_id,state,next_run_at,deadline_at) VALUES(?,?,?,'resource','due',1,50)").bind(job, account, command),
    db.prepare("INSERT INTO reconcile_jobs(id,account_id,command_id,resource_id,state,next_run_at,deadline_at) VALUES(?,?,?,'missing-owner-resource','due',1,500)").bind(job + '-orphan', account, command),
    db.prepare("INSERT INTO operation_steps(command_id,step,state,version,updated_at) VALUES(?,'external','waiting_external',1,1)").bind(command),
  ]);
  expect(await cleanupOrphanResources(db, {} as ConsumerEnv, { limit: 25, now: 100 })).toEqual({ scanned: 2, marked_manual_attention: 2, raced: 0 });
  expect(await db.prepare('SELECT state FROM reconcile_jobs WHERE id=?').bind(job).first()).toEqual({ state: 'manual_attention' });
  const orphanAudit = await db.prepare("SELECT redacted_detail FROM audit_events WHERE operation_id=? AND redacted_detail LIKE ?").bind(command, '%consumer-cleanup-job-orphan%').first<{ redacted_detail: string }>();
  expect(orphanAudit?.redacted_detail).toContain('resource_owner_missing');
  expect(await db.prepare("SELECT state FROM operation_steps WHERE command_id=? AND step='external'").bind(command).first()).toEqual({ state: 'manual_attention' });
  expect(await db.prepare("SELECT event_type FROM audit_events WHERE operation_id=?").bind(command).first()).toEqual({ event_type: 'reconcile.manual_attention' });
});
