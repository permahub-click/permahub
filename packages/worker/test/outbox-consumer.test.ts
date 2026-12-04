import { env } from 'cloudflare:test';
import { it, expect, vi } from 'vitest';
import { dispatchOutbox } from '../src/modules/control-plane/delivery';

const db = env.CONTROL_DB.withSession('first-primary');
async function seed() {
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES('outbox-account','active',1,1)"),
    db.prepare("INSERT INTO account_keys VALUES('outbox-key','outbox-account',?,'owner','active',1,NULL)").bind('f'.repeat(64)),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES('outbox-command','outbox-account','outbox-key',1,'test','test','hash','resource',1,'running','{}',1)"),
    ...['a', 'b'].map(id => db.prepare("INSERT INTO outbox(event_id,command_id,account_id,type,resource_id,created_at) VALUES(?,'outbox-command','outbox-account','test','resource',1)").bind(id)),
  ]);
}
it('delivers independently, backs off failures, and fences stale acknowledgements', async () => {
  await seed();
  const sent: string[] = [];
  const result = await dispatchOutbox(db, { owner: 'first', leaseSeconds: 10, limit: 10, now: 100, send: async e => { sent.push(e.event_id); if (e.event_id === 'a') throw new Error('fixture failure'); } });
  expect(result).toEqual({ claimed: 2, delivered: 1, retried: 1, stale: 0 });
  expect(await db.prepare("SELECT delivered_at FROM outbox WHERE event_id='b'").first()).toEqual({ delivered_at: 100 });
  expect((await dispatchOutbox(db, { owner: 'early', leaseSeconds: 10, limit: 10, now: 101, send: async () => {} })).claimed).toBe(0);
  expect((await dispatchOutbox(db, { owner: 'retry', leaseSeconds: 10, limit: 10, now: 102, send: async () => {} })).delivered).toBe(1);
});
it('does not acknowledge an event reclaimed during delivery', async () => {
  await seed();
  const result = await dispatchOutbox(db, { owner: 'first', leaseSeconds: 10, limit: 1, now: 100, send: async e => { await db.prepare('UPDATE outbox SET lease_owner=?,version=version+1 WHERE event_id=?').bind('replacement', e.event_id).run(); } });
  expect(result.stale).toBe(1);
  expect(await db.prepare("SELECT delivered_at FROM outbox WHERE event_id='a'").first()).toEqual({ delivered_at: null });
});
it('does not release an expired lease when a failed send advances the clock', async () => {
  await seed();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
  try {
    const result = await dispatchOutbox(db, { owner: 'first', leaseSeconds: 10, limit: 1, send: async () => {
      clock.mockReturnValue(111_000);
      throw new Error('fixture delayed delivery failure');
    } });
    expect(result).toEqual({ claimed: 1, delivered: 0, retried: 0, stale: 1 });
    expect(await db.prepare("SELECT lease_owner,lease_until FROM outbox WHERE event_id='a'").first()).toEqual({ lease_owner: 'first', lease_until: 110 });
  } finally { clock.mockRestore(); }
});
