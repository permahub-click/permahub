import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import fc from 'fast-check';

// Compare the real migration's closing transition with a byte-conservation model.
// The two unrelated meter balances ensure a failed push cannot refund another operation.
const db = env.CONTROL_DB.withSession('first-primary');
async function exercise(verified: number, attempted: number, untouched: number, abort: boolean) {
  const id = crypto.randomUUID();
  const amount = verified + attempted + untouched;
  // A meter receipt is indivisible. Keep the whole affected balance held if
  // any positive-sized permit lacks a definitive outcome. Attribution still
  // records each verified object immediately, independent of settlement.
  const held = attempted > 0 ? verified + attempted : 0;
  const settled = attempted > 0 ? 0 : verified;
  const state = attempted ? 'outcome_unknown' : abort ? 'failed' : untouched ? 'expired' : 'committing';
  const claims = [['verified', verified], ['attempted', attempted], ['reserved', untouched]] as const;
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,1)").bind(id),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind(id,id,id),
    db.prepare("INSERT INTO workspaces VALUES(?,?,'Space','active',1,1)").bind(id,id),
    db.prepare("INSERT INTO projects VALUES(?,?,?,'project','bucket','active',1,1)").bind(id,id,id),
    db.prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket','Bucket',1,1)").bind(id,id,id),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES(?,?,?,1,'git.push.admit',?,'fixture',?,1,'accepted','{}',1)").bind(id,id,id,id,id),
    db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,100000,'fixture',1)").bind(id),
    db.prepare("INSERT INTO usage_counters(account_id,meter,window,used,reserved) VALUES(?,'storage_bytes','irys-devnet',13,?)").bind(id,7+amount),
    ...(amount ? [db.prepare("INSERT INTO reservations VALUES(?,?,?,'storage_bytes','irys-devnet',1,?,'held',NULL,1)").bind(id,id,id,amount)] : []),
    db.prepare(`INSERT INTO git_pushes(id,actor_account_id,key_id,auth_version,storage_account_id,bucket_id,repo,legacy_owner,request_sha256,objects_json,batches_json,updates_json,object_count,reserved_bytes,state,expires_at,created_at,updated_at)
      VALUES(?,?,?,1,?,?,'repo',?,?,'[]','[]','[]',?,?, 'uploading',1,1,1)`).bind(id,id,id,id,id,id,'a'.repeat(64),claims.filter(([,size])=>size>0).length,amount),
    ...claims.filter(([,size])=>size>0).map(([phase,size],i)=>db.prepare(`INSERT INTO git_object_claims(storage_account_id,bucket_id,sha,project_id,workspace_id,size,object_type,operation_id,state,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'blob',?,?,1,1,1)`).bind(id,id,String(i+1).repeat(40),id,id,size,id,phase)),
  ]);
  for (let replay=0; replay<2; replay++) {
    await db.prepare('UPDATE git_pushes SET state=? WHERE id=?').bind(state,id).run();
    expect(await db.prepare('SELECT used,reserved FROM usage_counters WHERE account_id=?').bind(id).first()).toEqual({used:13+settled,reserved:7+held});
    expect(await db.prepare("SELECT COALESCE(SUM(bytes),0) AS total,COALESCE(SUM(CASE WHEN state='verified' THEN bytes ELSE 0 END),0) AS verified FROM storage_byte_attribution WHERE account_id=?").bind(id).first()).toEqual({total:verified+attempted,verified});
    expect(await db.prepare("SELECT COALESCE(SUM(amount),0) AS held FROM reservations WHERE account_id=? AND state='held'").bind(id).first()).toEqual({held});
    expect(await db.prepare("SELECT COUNT(*) AS n FROM git_object_claims WHERE operation_id=? AND state='reserved'").bind(id).first()).toEqual({n:0});
    expect(await db.prepare('SELECT COUNT(*) AS n FROM usage_receipts WHERE reservation_id=?').bind(id).first()).toEqual({n:amount && !attempted ? 1:0});
  }
}

it('PH-GIT-002 - closing a push attributes verified bytes once, keeps unknown liabilities and releases unattempted bytes',async()=>{
  await fc.assert(fc.asyncProperty(fc.nat(100),fc.nat(100),fc.nat(100),fc.boolean(),exercise),{
    seed:2002,numRuns:24,examples:[[0,0,0,false],[0,0,13,false],[7,0,0,false],[5,3,2,false],[3,0,7,true],[0,1,0,true]],
  });
});
