import { env } from 'cloudflare:test';
import { sha256, canonicalize } from '@permahub/shared';
import { it, expect } from 'vitest';
import { renewStorageGenerations } from '../src/modules/products/reconciliation';
import { scheduleRenewals, type ConsumerEnv } from '../src/modules/control-plane/consumers';
const db = env.CONTROL_DB.withSession('first-primary');
async function seed() {
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES('renew-account','active',1,1)"),
    db.prepare("INSERT INTO account_keys VALUES('renew-key','renew-account',?,'owner','active',1,NULL)").bind('d'.repeat(64)),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES('renew-origin','renew-account','renew-key',1,'generations.create','origin','hash','renew-old',1,'succeeded','{}',1)"),
    db.prepare("INSERT INTO workspaces VALUES('renew-workspace','renew-account','Test','active',1,1)"),
    db.prepare("INSERT INTO projects VALUES('renew-project','renew-account','renew-workspace','test','bucket','active',1,1)"),
    db.prepare("INSERT INTO product_resources VALUES('renew-resource','renew-account','renew-project','bucket','Test',1,1)"),
    db.prepare("INSERT INTO meter_policies VALUES('renew-account','storage_bytes','irys-devnet','STORAGE_CREDIT',1,10,'fixture',1)"),
    db.prepare("INSERT INTO product_generations VALUES('renew-old','renew-account','renew-resource',NULL,'preparing','objects','irys-devnet',?,1,1,NULL,NULL,NULL,NULL)").bind('a'.repeat(64)),
    db.prepare("INSERT INTO product_generation_contents VALUES('renew-old','file',?,?,2)").bind('x'.repeat(43),'c'.repeat(64)),
    db.prepare("UPDATE product_generations SET state='verified',version=2,verified_at=1,evidence_ref='old-evidence',prepare_due_at=100,cycle_due_at=200 WHERE id='renew-old'"),
    db.prepare("INSERT INTO product_active_generations VALUES('renew-resource','renew-account','renew-old',1,NULL)"),
  ]);
}
function port(fail = false) { return { network: 'irys-devnet' as const,
  prepare: async () => { const contents = [{ path: 'file', locator: 'x'.repeat(43), sha256: 'c'.repeat(64), size: 2 }]; return { contents, manifestSha256: await sha256(new TextEncoder().encode(canonicalize(contents))) }; },
  writeReceipt: async () => ({ receiptRef: 'fixture-receipt' }),
  readback: async () => ({ evidenceRef: 'fixture-readback' }),
  verify: async () => { if (fail) throw new Error('fixture receipt mismatch'); },
}; }
it('does not publish renewal when existing usage exhausts the approved allowance', async () => {
  await seed();
  await db.prepare("INSERT INTO usage_counters(account_id,meter,window,used) VALUES('renew-account','storage_bytes','irys-devnet',10)").run();
  const p = port(); let writes = 0;
  p.writeReceipt = async () => { writes++; return { receiptRef: 'forbidden-quota-receipt' }; };
  expect(await renewStorageGenerations(db, p, { owner: 'scheduler', now: 100 })).toMatchObject({ failed: 1, activated: 0 });
  expect(writes).toBe(0);
});
it('fences policy revocation during prepare before attempting publication', async () => {
  await seed();
  const p = port(); const prepare = p.prepare; let writes = 0;
  p.prepare = async () => {
    const prepared = await prepare();
    await db.prepare("UPDATE meter_policies SET approved_by=NULL WHERE account_id='renew-account'").run();
    return prepared;
  };
  p.writeReceipt = async () => { writes++; return { receiptRef: 'forbidden-receipt' }; };
  expect(await renewStorageGenerations(db, p, { owner: 'scheduler', now: 100 })).toMatchObject({ failed: 1, activated: 0 });
  expect(writes).toBe(0);
  expect(await db.prepare('SELECT generation_id FROM product_active_generations').first()).toEqual({ generation_id: 'renew-old' });
  expect(await db.prepare('SELECT state FROM storage_renewal_jobs').first()).toEqual({ state: 'failed' });
});
it('keeps old active generation on failed verification and resumes readback without another publication', async () => {
  await seed();
  const failing = port(true); let writes = 0;
  failing.writeReceipt = async () => { writes++; return { receiptRef: 'fixture-receipt' }; };
  expect(await renewStorageGenerations(db, failing, { owner: 'scheduler', now: 100 })).toMatchObject({ failed: 1, activated: 0 });
  expect(await db.prepare('SELECT generation_id FROM product_active_generations').first()).toEqual({ generation_id: 'renew-old' });
  const resumed = port();
  resumed.prepare = async () => { throw new Error('Persisted preparation must be reused'); };
  resumed.writeReceipt = async () => { writes++; throw new Error('Publication must not be repeated'); };
  expect(await renewStorageGenerations(db, resumed, { owner: 'retry', now: 200 })).toEqual({ claimed: 1, activated: 1, failed: 0 });
  expect(writes).toBe(1);
  expect(await db.prepare("SELECT state,manual_attention,attempts FROM storage_renewal_jobs").first()).toEqual({ state: 'verified', manual_attention: 0, attempts: 2 });
  expect(await db.prepare('SELECT COUNT(*) AS n FROM usage_receipts').first()).toEqual({ n: 1 });
});
it('does not activate after account suspension during trusted verification', async () => {
  await seed();
  const p = port();
  p.verify = async () => { await db.prepare("UPDATE accounts SET status='suspended' WHERE id='renew-account'").run(); };
  expect(await renewStorageGenerations(db, p, { owner: 'scheduler', now: 100 })).toMatchObject({ failed: 1, activated: 0 });
  expect(await db.prepare('SELECT generation_id FROM product_active_generations').first()).toEqual({ generation_id: 'renew-old' });
});
it('runs receipt/readback verification before guarded active pointer switch', async () => {
  await seed();
  const p = port(); const calls: string[] = [];
  for (const method of ['prepare', 'writeReceipt', 'readback', 'verify'] as const) { const original = p[method]; (p as any)[method] = async (...args: any[]) => { calls.push(method); return (original as any)(...args); }; }
  expect(await scheduleRenewals(db, { STORAGE_RENEWAL: p } as ConsumerEnv, { owner: 'scheduler', now: 100, limit: 10 })).toMatchObject({ activated: 1 });
  expect(calls).toEqual(['prepare', 'writeReceipt', 'readback', 'verify']);
  const pointer = await db.prepare('SELECT generation_id,version FROM product_active_generations').first<any>();
  expect(pointer.version).toBe(2); expect(pointer.generation_id).not.toBe('renew-old');
  expect(await renewStorageGenerations(db, p, { owner: 'scheduler', now: 101 })).toMatchObject({ claimed: 0 });
});
