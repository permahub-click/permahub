import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canonicalize, sha256 } from '@permahub/shared';
import { renewStorageGenerations, type StorageRenewalPort } from '../src/modules/products/reconciliation';

const db = env.CONTROL_DB.withSession('first-primary');
async function fixture(size = 2, paths = ['index.html']) {
  const prefix = crypto.randomUUID();
  const account = `a-${prefix}`, workspace = `w-${prefix}`, project = `p-${prefix}`, resource = `r-${prefix}`;
  const source = `g-${prefix}`, key = `k-${prefix}`;
  const contents = paths.map(path => ({ path, locator: 'x'.repeat(43), sha256: 'c'.repeat(64), size }))
    .sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const prepared = { contents, manifestSha256: await sha256(new TextEncoder().encode(canonicalize(contents))) };
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,1)").bind(account),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind(key,account,prefix.replaceAll('-','').padEnd(64,'a')),
    db.prepare("INSERT INTO workspaces VALUES(?,?,'Fixture','active',1,1)").bind(workspace,account),
    db.prepare("INSERT INTO projects VALUES(?,?,?,'fixture','bucket','active',1,1)").bind(project,account,workspace),
    db.prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket','Fixture',1,1)").bind(resource,account,project),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES(?,?,?,1,'generations.create',?,'fixture',?,1,'succeeded','{}',1)").bind(`c-${prefix}`,account,key,prefix,source),
    db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,100000,'fixture',1)").bind(account),
    db.prepare("INSERT INTO product_generations VALUES(?,?,?,NULL,'preparing','objects','irys-devnet',?,1,1,NULL,NULL,NULL,NULL)").bind(source,account,resource,prepared.manifestSha256),
    ...contents.map(c => db.prepare('INSERT INTO product_generation_contents VALUES(?,?,?,?,?)').bind(source,c.path,c.locator,c.sha256,c.size)),
    db.prepare("UPDATE product_generations SET state='verified',version=2,verified_at=1,evidence_ref='fixture',prepare_due_at=100,cycle_due_at=200 WHERE id=?").bind(source),
    db.prepare('INSERT INTO product_active_generations VALUES(?,?,?,1,NULL)').bind(resource,account,source),
  ]);
  const calls = { prepare: 0, publish: 0, reconcile: 0, readback: 0, verify: 0 };
  const port: StorageRenewalPort = {
    network:'irys-devnet',
    prepare: async () => { calls.prepare++; return prepared; },
    writeReceipt: async () => { calls.publish++; return { receiptRef:`receipt-${prefix}` }; },
    reconcile: async () => { calls.reconcile++; return {status:'verified',receiptRef:`receipt-${prefix}`}; },
    readback: async () => { calls.readback++; return {evidenceRef:`readback-${prefix}`}; },
    verify: async () => { calls.verify++; },
  };
  const run = (now=100, owner='scheduler', session=db) => renewStorageGenerations(session,port,{owner,now,limit:100});
  const job = () => db.prepare('SELECT * FROM storage_renewal_jobs WHERE source_generation_id=?').bind(source).first<any>();
  const pointer = () => db.prepare('SELECT generation_id,version FROM product_active_generations WHERE resource_id=?').bind(resource).first<{generation_id:string;version:number}>();
  return {account,resource,source,prepared,calls,port,run,job,pointer,size:size*paths.length};
}

/** Transport faults wrap real D1 statements/batches, never replace business SQL. */
function interruptOnce(matcher: (sql: string, kind: string) => boolean, after: boolean) {
  let interrupted = false;
  const statements = new WeakMap<object,{sql:string;real:D1PreparedStatement}>();
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const proxy = new Proxy(statement,{
      get(target,property) {
        if (property === 'bind') return (...args: any[]) => wrap(target.bind(...args),sql);
        if (['run','first','all'].includes(String(property))) return async (...args: any[]) => {
          const interrupt = !interrupted && matcher(sql,String(property));
          if (interrupt) interrupted=true;
          if (interrupt && !after) throw new Error('injected process interruption');
          const value = await (target[property as keyof D1PreparedStatement] as Function).apply(target,args);
          if (interrupt && after) throw new Error('injected lost DB acknowledgement');
          return value;
        };
        const value=Reflect.get(target,property,target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    statements.set(proxy,{sql,real:statement});
    return proxy;
  };
  return new Proxy(db,{
    get(target,property) {
      if (property === 'prepare') return (sql: string) => wrap(target.prepare(sql),sql);
      if (property === 'batch') return async (batch: D1PreparedStatement[]) => {
        const sql = batch.map(statement => statements.get(statement)?.sql ?? '').join('\n');
        const interrupt = !interrupted && matcher(sql,'batch');
        if (interrupt) interrupted=true;
        if (interrupt && !after) throw new Error('injected process interruption');
        const value=await target.batch(batch.map(statement => statements.get(statement)?.real ?? statement));
        if (interrupt && after) throw new Error('injected lost DB acknowledgement');
        return value;
      };
      const value=Reflect.get(target,property,target);
      return typeof value==='function'?value.bind(target):value;
    },
  }) as D1DatabaseSession;
}

describe('PH-DATA-001 durable renewal state machine',()=>{
  it('uses protocol path order for Unicode content identity despite D1 binary collation',async()=>{
    const paths=['\uE000.txt','\u{1F600}.txt'];
    const f=await fixture(2,paths);
    const stored=await db.prepare('SELECT path FROM product_generation_contents WHERE generation_id=? ORDER BY path').bind(f.source).all<{path:string}>();
    expect(stored.results.map(c=>c.path)).toEqual(paths);
    expect(f.prepared.contents.map(c=>c.path)).toEqual([...paths].reverse());
    expect(await f.run()).toEqual({claimed:1,activated:1,failed:0});
    expect(f.calls.publish).toBe(1);
    expect(await db.prepare('SELECT SUM(bytes) AS bytes FROM storage_byte_attribution WHERE account_id=?').bind(f.account).first()).toEqual({bytes:8});
  });
  it.each(['none','writeReceipt','readback'] as const)('renews all-empty content through %s failure without zero reservations or duplicate publication',async(stage)=>{
    const f=await fixture(0,['empty.txt','\uE000.txt','\u{1F600}.txt']);
    await db.prepare('INSERT INTO usage_counters(account_id,meter,window,used,reserved) VALUES(?,\'storage_bytes\',\'irys-devnet\',7,3)').bind(f.account).run();
    const target=stage==='writeReceipt'?'writeReceipt':'readback';
    if(stage!=='none') {
      const original=f.port[target];let remaining=1;
      (f.port as any)[target]=async(...args:any[])=>{
        if(remaining-->0){if(target==='writeReceipt')f.calls.publish++;throw new Error('one lost empty-object response');}
        return (original as Function)(...args);
      };
    }
    expect(await f.run()).toEqual(stage==='none'?{claimed:1,activated:1,failed:0}:{claimed:1,activated:0,failed:1});
    const first=await f.job();
    if(stage!=='none') {
      expect(await f.pointer()).toEqual({generation_id:f.source,version:1});
      expect(await f.run(160)).toEqual({claimed:1,activated:1,failed:0});
    }
    expect((await f.job()).generation_id).toBe(first.generation_id);
    expect((await f.job()).state).toBe('verified');
    expect(f.calls.publish).toBe(1);
    expect((await f.pointer())?.version).toBe(2);
    expect(await f.run(200)).toEqual({claimed:0,activated:0,failed:0});
    expect(await db.prepare('SELECT COUNT(*) AS n FROM reservations WHERE account_id=?').bind(f.account).first()).toEqual({n:0});
    expect(await db.prepare('SELECT COUNT(*) AS n FROM usage_receipts u JOIN reservations r ON r.id=u.reservation_id WHERE r.account_id=?').bind(f.account).first()).toEqual({n:0});
    expect(await db.prepare('SELECT used,reserved FROM usage_counters WHERE account_id=?').bind(f.account).first()).toEqual({used:7,reserved:3});
    expect(await db.prepare("SELECT COUNT(*) AS generations,SUM(bytes) AS bytes FROM storage_byte_attribution WHERE account_id=? AND source_kind='generation'").bind(f.account).first()).toEqual({generations:2,bytes:0});
    expect(await db.prepare("SELECT status FROM commands WHERE id=? AND type='storage.renew'").bind(first.generation_id).first()).toEqual({status:'succeeded'});
  });
  it('still rejects zero-byte publication without approved policy and keeps a durable retry',async()=>{
    const f=await fixture(0);
    await db.prepare('UPDATE meter_policies SET approved_by=NULL WHERE account_id=?').bind(f.account).run();
    expect(await f.run()).toEqual({claimed:1,activated:0,failed:1});
    expect(f.calls.publish).toBe(0);
    expect(await f.job()).toMatchObject({state:'failed',manual_attention:0,last_error:'POLICY_UNCONFIGURED'});
  });
  it('applies the forward migration to legacy states without deleting history or retrying unknown effects',async()=>{
    const migration=env.TEST_MIGRATIONS.find((item:D1Migration)=>item.name==='0021_renewal_reconciliation.sql');
    expect(migration).toBeDefined();
    const stub=env.REPOS.get(env.REPOS.idFromName('renewal-migration-'+crypto.randomUUID()));
    await runInDurableObject(stub,async(_instance,state)=>{
      const sql=state.storage.sql;
      sql.exec("CREATE TABLE storage_renewal_jobs(source_generation_id TEXT PRIMARY KEY,generation_id TEXT UNIQUE NOT NULL,owner TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('prepared','publishing','verified','failed','outcome_unknown')),receipt_ref TEXT,evidence_ref TEXT,created_at INTEGER NOT NULL)");
      for(const phase of ['prepared','publishing','verified','failed','outcome_unknown'])
        sql.exec('INSERT INTO storage_renewal_jobs VALUES(?,?,?, ?,NULL,NULL,100)',phase,'g-'+phase,'old',phase);
      for(const query of migration!.queries)sql.exec(query);
      const rows=sql.exec<{state:string;manual_attention:number;next_run_at:number;last_error:string|null}>('SELECT state,manual_attention,next_run_at,last_error FROM storage_renewal_jobs ORDER BY state').toArray();
      expect(rows).toHaveLength(5);
      for(const row of rows){
        expect(row.manual_attention).toBe(['publishing','outcome_unknown'].includes(row.state)?1:0);
        if(row.manual_attention)expect(row.last_error).toBe('LEGACY_RENEWAL_REQUIRES_RECONCILIATION');
        if(['prepared','failed'].includes(row.state))expect(row.next_run_at).toBe(100);
      }
      // Old code's explicit-column insertion remains accepted by the new schema.
      sql.exec("INSERT INTO storage_renewal_jobs(source_generation_id,generation_id,owner,state,created_at) VALUES('later','later','old','prepared',200)");
      expect(sql.exec('SELECT COUNT(*) AS n FROM storage_renewal_jobs').one()).toEqual({n:6});
    });
  });
  it('retries missing policy after bounded backoff without losing the active generation',async()=>{
    const f=await fixture();
    await db.prepare('UPDATE meter_policies SET approved_by=NULL WHERE account_id=?').bind(f.account).run();
    expect(await f.run()).toEqual({claimed:1,activated:0,failed:1});
    expect(f.calls.publish).toBe(0);
    const failed=await f.job();
    expect(failed).toMatchObject({state:'failed',manual_attention:0,next_run_at:160,last_error:'POLICY_UNCONFIGURED'});
    expect(await f.run(159)).toEqual({claimed:0,activated:0,failed:0});
    await db.prepare("UPDATE meter_policies SET approved_by='fixture' WHERE account_id=?").bind(f.account).run();
    expect(await f.run(160)).toEqual({claimed:1,activated:1,failed:0});
    expect((await f.job()).generation_id).toBe(failed.generation_id);
    expect(f.calls.publish).toBe(1);
  });
  it('recovers an expired prepared lease but cannot take an unexpired lease',async()=>{
    const f=await fixture();
    await db.prepare("INSERT INTO storage_renewal_jobs(source_generation_id,generation_id,owner,state,created_at,lease_until,next_run_at) VALUES(?,?,'crashed','prepared',100,150,100)")
      .bind(f.source,'successor-'+f.source).run();
    expect(await f.run(149)).toEqual({claimed:0,activated:0,failed:0});
    expect(await f.run(150)).toEqual({claimed:1,activated:1,failed:0});
    expect(f.calls.publish).toBe(1);
  });
  it('refreshes identical pre-effect staging on retry and rejects a changed staged identity',async()=>{
    for(const changed of [false,true]){
      const f=await fixture();const original=f.port.prepare;
      f.port.prepare=async(input)=>{
        const prepared=await original(input);
        await db.prepare('UPDATE meter_policies SET approved_by=NULL WHERE account_id=?').bind(f.account).run();
        return prepared;
      };
      await f.run();
      expect(f.calls.publish).toBe(0);
      await db.prepare("UPDATE meter_policies SET approved_by='fixture' WHERE account_id=?").bind(f.account).run();
      f.port.prepare=async(input)=>{
        const prepared=await original(input);
        if(!changed)return prepared;
        const contents=prepared.contents.map(c=>({...c,locator:'y'.repeat(43)}));
        return {contents,manifestSha256:await sha256(new TextEncoder().encode(canonicalize(contents)))};
      };
      expect(await f.run(160)).toEqual(changed?{claimed:1,activated:0,failed:1}:{claimed:1,activated:1,failed:0});
      expect(f.calls.prepare).toBe(2);
      expect(f.calls.publish).toBe(changed?0:1);
      if(changed)expect(await f.job()).toMatchObject({manual_attention:1,last_error:'PREPARED_IDENTITY_CHANGED'});
    }
  });
  it('records unknown publication and recovers a lost acknowledgement only by read-only lookup',async()=>{
    const f=await fixture();
    f.port.writeReceipt=async()=>{f.calls.publish++;throw new Error('lost response after remote write');};
    expect(await f.run()).toEqual({claimed:1,activated:0,failed:1});
    const failed=await f.job();
    expect(failed).toMatchObject({state:'outcome_unknown',receipt_ref:null,publication_attempted_at:100});
    expect(await f.pointer()).toEqual({generation_id:f.source,version:1});
    expect(await f.run(160)).toEqual({claimed:1,activated:1,failed:0});
    expect(f.calls).toMatchObject({publish:1,reconcile:1,prepare:1});
    expect((await f.job()).generation_id).toBe(failed.generation_id);
  });
  it.each(['unknown','not_found'] as const)('never republishes provider status %s and records alertable responsibility',async(status)=>{
    const f=await fixture();
    f.port.writeReceipt=async()=>{f.calls.publish++;throw new Error('ambiguous upload');};
    f.port.reconcile=async()=>{f.calls.reconcile++;return {status};};
    await f.run();
    for(let attempt=0;attempt<8;attempt++) await f.run(10000+attempt*10000);
    expect(f.calls.publish).toBe(1);
    expect((await f.job()).manual_attention).toBe(1);
    expect((await f.job()).state).toBe('outcome_unknown');
    expect(await f.pointer()).toEqual({generation_id:f.source,version:1});
    expect(await db.prepare('SELECT state,amount FROM reservations WHERE command_id=?').bind((await f.job()).generation_id).first()).toEqual({state:'held',amount:f.size});
  });
  it('marks attempted work without a reconciliation capability for manual attention',async()=>{
    const f=await fixture(); delete f.port.reconcile;
    f.port.writeReceipt=async()=>{f.calls.publish++;throw new Error('ambiguous');};
    await f.run();
    expect(await f.job()).toMatchObject({state:'outcome_unknown',manual_attention:1,last_error:'RENEWAL_ATTEMPT_FAILED'});
    expect(await f.run(10000)).toEqual({claimed:0,activated:0,failed:0});
    expect(f.calls.publish).toBe(1);
  });
  it('fences an expired preparation with current clock and the next worker can resume',async()=>{
    const f=await fixture();let at=100;
    f.port.prepare=async()=>{f.calls.prepare++;at=401;return f.prepared;};
    expect(await renewStorageGenerations(db,f.port,{owner:'slow',clock:()=>at,leaseSeconds:300})).toEqual({claimed:1,activated:0,failed:1});
    expect(f.calls.publish).toBe(0);
    f.port.prepare=async()=>f.prepared;
    expect(await f.run(401,'new')).toEqual({claimed:1,activated:1,failed:0});
    expect(f.calls.publish).toBe(1);
  });
  it('keeps a successor on manual attention when pointer authority changed after publication',async()=>{
    const f=await fixture();
    f.port.verify=async()=>{await db.prepare('UPDATE product_active_generations SET version=version+1 WHERE resource_id=?').bind(f.resource).run();};
    await f.run();
    const first=await f.job();
    expect(first).toMatchObject({state:'outcome_unknown',receipt_ref:expect.any(String),evidence_ref:expect.any(String)});
    f.port.verify=async()=>{throw new Error('Verified evidence must not be overwritten');};
    for(let attempt=0;attempt<8;attempt++) await f.run(10000+attempt*10000);
    expect((await f.job()).manual_attention).toBe(1);
    expect(f.calls.publish).toBe(1);
    expect(await f.pointer()).toEqual({generation_id:f.source,version:2});
    expect(await db.prepare('SELECT SUM(bytes) AS bytes FROM storage_byte_attribution WHERE account_id=?').bind(f.account).first()).toEqual({bytes:2*f.size});
  });
  it('admits one publication when concurrent schedulers race for an expired lease',async()=>{
    const f=await fixture();
    const results=await Promise.all([f.run(100,'one'),f.run(100,'two'),f.run(100,'one')]);
    expect(results.reduce((sum,r)=>sum+r.activated,0)).toBe(1);
    expect(f.calls.publish).toBe(1);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM usage_receipts r JOIN reservations v ON v.id=r.reservation_id WHERE v.account_id=?').bind(f.account).first()).toEqual({n:1});
  });
  it.each(['claim','prepared','admission','receipt','evidence','activation'] as const)(
    'fault injection before/after durable %s boundary retains one successor and never repeats publication',async(boundary)=>{
      for(const after of [false,true]) {
        const f=await fixture();
        f.port.reconcile=async()=>{f.calls.reconcile++;return f.calls.publish
          ? {status:'verified',receiptRef:`receipt-${f.source}`} : {status:'not_found'};};
        const session=interruptOnce((sql,kind)=>
          boundary==='claim' ? kind==='first' && sql.startsWith('UPDATE storage_renewal_jobs SET owner=') :
          boundary==='prepared' ? kind==='run' && sql.includes("state='prepared',prepared_manifest_sha256=") :
          boundary==='admission' ? kind==='batch' && sql.includes('INSERT INTO commands(id,account_id,key_id') :
          boundary==='receipt' ? kind==='run' && sql.startsWith('UPDATE storage_renewal_jobs SET receipt_ref=') :
          boundary==='evidence' ? kind==='run' && sql.startsWith('UPDATE storage_renewal_jobs SET evidence_ref=') :
          kind==='batch' && sql.includes('INSERT INTO product_generations(id,account_id,resource_id'),after);
        await Promise.allSettled([f.run(100,'interrupted',session)]);
        const first=await f.job();
        expect(first).not.toBeNull();
        if(!(boundary==='activation' && after)) expect(await f.pointer()).toEqual({generation_id:f.source,version:1});
        await f.run(1000,'restart');
        const current=await f.job();
        expect(current.generation_id).toBe(first.generation_id);
        if(boundary==='admission' && after) {
          expect(current).toMatchObject({state:'outcome_unknown',manual_attention:1,last_error:'PROVIDER_OUTCOME_NOT_FOUND'});
          expect(f.calls.publish).toBe(0);
          expect(await f.pointer()).toEqual({generation_id:f.source,version:1});
        } else {
          expect(current.state).toBe('verified');
          expect(f.calls.publish).toBe(1);
          expect(await db.prepare('SELECT SUM(bytes) AS bytes FROM storage_byte_attribution WHERE account_id=?').bind(f.account).first()).toEqual({bytes:f.size*2});
          expect(await db.prepare('SELECT COUNT(*) AS n FROM usage_receipts r JOIN reservations v ON v.id=r.reservation_id WHERE v.account_id=?').bind(f.account).first()).toEqual({n:1});
        }
      }
    },
  );
  it('detects the historical existing-job exclusion with a shrunk D1 counterexample',async()=>{
    const historical = new Proxy(db,{
      get(target,property) {
        if(property==='prepare') return (sql:string)=>target.prepare(sql.includes('SELECT g.*,a.version AS pointer_version')
          ? sql.replace("WHERE g.state='verified' AND (", "WHERE NOT EXISTS(SELECT 1 FROM storage_renewal_jobs old_job WHERE old_job.source_generation_id=g.id) AND g.state='verified' AND (")
          : sql);
        const value=Reflect.get(target,property,target);
        return typeof value==='function'?value.bind(target):value;
      },
    }) as D1DatabaseSession;
    const result=await fc.check(fc.asyncProperty(fc.integer({min:1,max:16}),async(size)=>{
      const f=await fixture(size);const prepare=f.port.prepare;let unavailable=true;
      f.port.prepare=async(input)=>{if(unavailable)throw new Error('temporary pre-effect outage');return prepare(input);};
      await f.run(100,'initial',historical);
      unavailable=false;
      await f.run(10000,'restart',historical);
      return (await f.job()).state==='verified';
    }),{seed:20261212,numRuns:1});
    expect(result.failed).toBe(true);
    expect(result.counterexample).toEqual([1]);
  });
  it.each(['prepare','readback','verify'] as const)('property: generated repeated %s failures converge without duplicate publication',async(stage)=>{
    await fc.assert(fc.asyncProperty(fc.integer({min:1,max:3}),fc.integer({min:1,max:16}),async(failures,size)=>{
      const f=await fixture(size);let remaining=failures;
      const original=f.port[stage];
      (f.port as any)[stage]=async(...args:any[])=>{
        if(remaining-->0)throw new Error('generated transient failure');
        return (original as Function)(...args);
      };
      await f.run();
      for(let attempt=0;attempt<=failures;attempt++) await f.run(10000+attempt*10000);
      expect((await f.job()).state).toBe('verified');
      expect(f.calls.publish).toBe(1);
      expect(await db.prepare('SELECT SUM(bytes) AS bytes FROM storage_byte_attribution WHERE account_id=?').bind(f.account).first()).toEqual({bytes:size*2});
      expect(await db.prepare('SELECT used,reserved FROM usage_counters WHERE account_id=?').bind(f.account).first()).toEqual({used:size,reserved:0});
    }),{seed:20261212,numRuns:8});
  });
});

describe('Historical renewal fences', () => {
  it('HB-031 / HB-033 - authority changes before or after publication preserve the original pointer', async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('prepare','verify'),fc.constantFrom('account','policy','pointer'),fc.integer({min:0,max:12}),
      async (phase,change,size)=>{
        const f = await fixture(size);
        async function invalidate() {
          const statement = change==='account' ? db.prepare("UPDATE accounts SET status='suspended' WHERE id=?").bind(f.account)
            : change==='policy' ? db.prepare('UPDATE meter_policies SET version=version+1 WHERE account_id=?').bind(f.account)
            : db.prepare('UPDATE product_active_generations SET version=version+1 WHERE resource_id=?').bind(f.resource);
          expect((await statement.run()).meta.changes).toBe(1);
        }
        const {prepare,verify}=f.port;
        if (phase==='prepare') f.port.prepare=async(input)=>{const result=await prepare(input);await invalidate();return result;};
        else f.port.verify=async(input)=>{await verify(input);await invalidate();};
        await f.run();
        expect((await f.pointer())?.generation_id).toBe(f.source);
        expect(f.calls.publish).toBe(phase==='prepare'?0:1);
        expect((await f.job()).state).not.toBe('verified');
        const total=await db.prepare('SELECT SUM(bytes) AS n FROM storage_byte_attribution WHERE account_id=?').bind(f.account).first();
        expect(total).toEqual({n:phase==='prepare'?size:2*size});
      }),{seed:31033,numRuns:12,examples:[['prepare','policy',1],['verify','account',1],['verify','pointer',0]]});
  });
  it('HB-036 - generated reservations publish exactly when the remaining allowance suffices',async()=>{
    await fc.assert(fc.asyncProperty(fc.integer({min:1,max:32}),fc.nat(24),fc.nat(24),fc.integer({min:-1,max:1}),async(size,used,reserved,delta)=>{
      const f=await fixture(size);
      const cap=used+reserved+size+delta;
      await db.batch([
        db.prepare('UPDATE meter_policies SET limit_amount=? WHERE account_id=?').bind(cap,f.account),
        db.prepare("INSERT INTO usage_counters(account_id,meter,window,used,reserved) VALUES(?,'storage_bytes','irys-devnet',?,?)").bind(f.account,used,reserved),
      ]);
      await f.run();
      const expected=delta<0?0:1;
      expect(f.calls.publish).toBe(expected);
      expect((await f.job()).state==='verified').toBe(Boolean(expected));
      expect(await db.prepare('SELECT used,reserved FROM usage_counters WHERE account_id=?').bind(f.account).first()).toEqual({used:used+size*expected,reserved});
    }),{seed:36036,numRuns:10,examples:[[1,0,0,-1],[1,3,2,0]]});
  });
});

describe('PH-DATA-003 - lifetime storage attribution',()=>{
  it('keeps eight verified 60 MiB generations across seven renewal races',async()=>{
    const size=60*1024*1024;
    const f=await fixture(size);
    await db.prepare('UPDATE meter_policies SET limit_amount=? WHERE account_id=?').bind(8*size,f.account).run();
    await db.prepare("INSERT INTO usage_counters(account_id,meter,window,used,reserved) VALUES(?,'storage_bytes','irys-devnet',?,0)").bind(f.account,size).run();
    for(let cycle=1;cycle<=8;cycle++){
      const at=100+(cycle-1)*52*86400;
      const before=await f.pointer();
      await Promise.all([f.run(at,'left'),f.run(at,'right')]);
      const expected=Math.min(8,cycle+1);
      expect(f.calls.publish).toBe(expected-1);
      const after=await f.pointer();
      expect(after?.version).toBe(expected);
      if (cycle===8) expect(after).toEqual(before);
      else expect(after?.generation_id).not.toBe(before?.generation_id);
      const rows=await db.prepare('SELECT source_kind,source_id,bytes,state FROM storage_byte_attribution WHERE account_id=?').bind(f.account).all<{source_kind:string;source_id:string;bytes:number;state:string}>();
      expect(rows.results).toHaveLength(expected);
      expect(new Set(rows.results.map(x=>x.source_id)).size).toBe(expected);
      expect(rows.results.every(x=>x.source_kind==='generation'&&x.state==='verified'&&x.bytes===size)).toBe(true);
      expect(rows.results.reduce((n,x)=>n+x.bytes,0)).toBe(expected*size);
      expect(await db.prepare('SELECT used,reserved FROM usage_counters WHERE account_id=?').bind(f.account).first()).toEqual({used:expected*size,reserved:0});
    }
  });
});
