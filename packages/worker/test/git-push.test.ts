import { permitWindow, GIT_PUSH_BATCH_SIZE, MAX_GIT_PUSH_OBJECTS } from '../src/modules/git-push/contracts';
import { env, SELF, fetchMock, runInDurableObject } from 'cloudflare:test';
import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encoder, fromBase64, gitSha, hex, privateKey, signEnvelope, type KeyFile } from '@permahub/shared';
import { signV2Envelope } from '@permahub/shared/contracts/v2';
import { catalog, repoStub, type Env } from '../src/core';
import { expireGitPushes } from '../src/modules/git-push/admission';
import { gitPushRouter } from '../src/modules/git-push/router';
import { Hono } from 'hono';
const app=new Hono<{Bindings:Env}>().route('/api/v2',gitPushRouter);
import { ZERO_SHA } from '../src/modules/git-push/contracts';

const db=env.CONTROL_DB;
const gateway='https://git-fixture.invalid';
const runtime={...env,ENABLE_V2_IRYS_WRITE:'true',IRYS_DEVNET_GATEWAY:gateway} as Env;
const account=(key:KeyFile)=>`acct_${key.public_key}`;
const owner=(key:KeyFile)=>`ed25519:${key.public_key}`;
async function identity(seed:string) {
  const secret=seed.repeat(32), jwk=await crypto.subtle.exportKey('jwk',await privateKey(secret));
  const key:KeyFile={version:1,algorithm:'ed25519',private_key:secret,public_key:hex(fromBase64(jwk.x!))};
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,1)").bind(account(key)),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind(`key_${key.public_key}`,account(key),key.public_key),
    db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(owner(key),account(key)),
  ]);
  return key;
}
async function setup() {
  const key=await identity('73'), id=account(key);
  await db.batch([
    db.prepare("INSERT INTO workspaces VALUES('workspace',?,'Workspace','active',1,1)").bind(id),
    db.prepare("INSERT INTO projects VALUES('project',?,'workspace','project','bucket','active',1,1)").bind(id),
    db.prepare("INSERT INTO product_resources VALUES('bucket',?,'project','bucket','bucket',1,1)").bind(id),
    db.prepare("INSERT INTO bucket_git VALUES('repo',?,'bucket','repo','public','trunk','legacy-do',1,1)").bind(id),
    db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,100000,'fixture',1)").bind(id),
  ]);
  const data=encoder.encode('git content'), object={git_sha1:await gitSha('blob',data),object_type:'blob',size:data.length,chunked:false};
  const mapping={...object,tx_id:'x'.repeat(43),backend:'irys',network:'irys-devnet'};
  const update={name:'refs/tags/start',old:ZERO_SHA,new:object.git_sha1,force:false};
  const payload={repo:'repo',idempotency_key:'push',updates:[update],objects:[object]};
  return {key,object,mapping,update,payload,data};
}
async function post(key:KeyFile,phase:string,payload:Record<string,unknown>,status=200,bindings=runtime){
  const path=`/api/v2/bucket/bucket/git/push/${phase}`;
  const envelope=await signV2Envelope(key,{path,action:`bucket.git.push.${phase}`,environment:'local',account_id:account(key),key_id:`key_${key.public_key}`},payload);
  const result=await app.request('https://test.invalid'+path,{method:'POST',body:JSON.stringify(envelope)},bindings);
  const response=await result.json() as any;
  expect(result.status,JSON.stringify(response)).toBe(status);
  return response;
}
const usage=()=>db.prepare("SELECT used,reserved FROM usage_counters WHERE meter='storage_bytes'").first();
const count=(table:string)=>db.prepare(`SELECT count(*) n FROM ${table}`).first('n');
beforeEach(async()=>{
  fetchMock.activate();fetchMock.disableNetConnect();
  await runInDurableObject(catalog(runtime),async(instance)=>{
    (instance as any).env={...(instance as any).env,ENABLE_V2_IRYS_WRITE:'true',IRYS_DEVNET_GATEWAY:gateway};
  });
});
afterEach(()=>{fetchMock.deactivate();});

describe('signed Git push',()=>{
  it('admits once, permits once and replays registration and commit without a second charge',async()=>{
    const {key,payload,object,mapping,data}=await setup();
    const [a,b]=await Promise.all([post(key,'admit',payload),post(key,'admit',payload)]);
    expect(b.operation_id).toBe(a.operation_id);
    expect(a.batches).toEqual([{batch_index:0,shas:[object.git_sha1],state:'admitted'}]);
    const op={operation_id:a.operation_id},batch={...op,batch_index:0};
    await post(key,'admit',{...payload,objects:[{...object,size:1}]},409);
    await post(key,'commit',op,409);
    await post(key,'register',{...batch,objects:[mapping]},409);
    const permits=await Promise.all([post(key,'permit',batch),post(key,'permit',batch)]);
    expect(permits.map(p=>p.state).sort()).toEqual(['outcome_unknown','upload_attempted']);
    expect(await usage()).toEqual({used:0,reserved:data.length});
    await post(key,'register',{...batch,objects:[{...mapping,size:1}]},400);
    fetchMock.get(gateway).intercept({path:`/${mapping.tx_id}`,method:'GET'}).reply(200,Buffer.from(data)).persist();
    const register={...batch,objects:[mapping]};
    const regs=await Promise.all([post(key,'register',register),post(key,'register',register)]);
    expect(regs[0]).toEqual(regs[1]);
    await post(key,'register',{...batch,objects:[{...mapping,tx_id:'y'.repeat(43)}]},409);
    const results=await Promise.all([post(key,'commit',op),post(key,'commit',op)]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0].receipt).toMatchObject({head:'refs/heads/trunk',refs:{'refs/tags/start':object.git_sha1}});
    expect((await post(key,'admit',payload)).state).toBe('committed');
    expect(await post(key,'commit',op)).toEqual(results[0]);
    expect(await count('commands')).toBe(1);
    expect(await count('usage_receipts')).toBe(1);
    expect(await usage()).toEqual({used:data.length,reserved:0});
    const reuse=await post(key,'admit',{...payload,idempotency_key:'reuse',updates:[{...payload.updates[0],name:'refs/tags/reuse'}]});
    expect(reuse.batches).toEqual([]);
    await post(key,'commit',{operation_id:reuse.operation_id});
    expect(await usage()).toEqual({used:data.length,reserved:0});
    expect(await db.prepare("SELECT source_kind,bytes FROM storage_byte_attribution").all().then(r=>r.results)).toEqual([{source_kind:'git-object',bytes:data.length}]);
  });
  it('status observes a lost commit reply without starting a ref mutation or needing the upload gate',async()=>{
    const {key,payload,update}=await setup();
    const intent={...payload,objects:[],updates:[{...update,new:ZERO_SHA}]};
    const {operation_id}=await post(key,'admit',intent),op={operation_id};
    const disabled={...runtime,ENABLE_V2_IRYS_WRITE:'false'};
    const check=()=>post(key,'status',op,200,disabled);
    expect(await check()).toEqual({...op,bucket_id:'bucket',repo:'repo',state:'admitted'});
    await db.prepare("UPDATE git_pushes SET state='committing' WHERE id=?").bind(operation_id).run();
    expect((await check()).state).toBe('committing');
    const stub=repoStub(runtime,owner(key),'repo');
    await runInDurableObject(stub,async(_instance,state)=>{
      expect(state.storage.sql.exec('SELECT * FROM ref_commands').toArray()).toHaveLength(0);
    });
    const lost=await stub.fetch('https://coordinator/git-commit',{method:'POST',body:JSON.stringify(op)});
    expect(await lost.json()).toMatchObject({...op,status:'committed'});
    expect(lost.status).toBe(200);
    expect((await check()).state).toBe('committed');
    expect((await check()).state).toBe('committed');
    expect(await db.prepare('SELECT status FROM commands WHERE id=?').bind(operation_id).first('status')).toBe('succeeded');
    await runInDurableObject(stub,async(_instance,state)=>{
      expect(state.storage.sql.exec('SELECT * FROM ref_commands').toArray()).toHaveLength(1);
    });
  });
  it('keeps a ref conflict terminal across a lost reply and a later return to the original ref',async()=>{
    const {key,payload,mapping,data,update}=await setup();
    const {operation_id}=await post(key,'admit',payload);
    const batch={operation_id,batch_index:0};
    await post(key,'permit',batch);
    fetchMock.get(gateway).intercept({path:`/${mapping.tx_id}`,method:'GET'}).reply(200,Buffer.from(data));
    await post(key,'register',{...batch,objects:[mapping]});
    const other=await post(key,'admit',{...payload,idempotency_key:'other'});
    await post(key,'commit',{operation_id:other.operation_id});
    await post(key,'commit',{operation_id},409);
    expect((await post(key,'admit',payload)).state).toBe('failed');
    const deletion=await post(key,'admit',{...payload,idempotency_key:'delete',objects:[],updates:[{...update,old:update.new,new:ZERO_SHA}]});
    await post(key,'commit',{operation_id:deletion.operation_id});
    // Recreate a lost response after the DO decision but before the D1 projection.
    await db.prepare("UPDATE git_pushes SET state='committing',receipt_json=NULL WHERE id=?").bind(operation_id).run();
    await post(key,'commit',{operation_id},409);
    expect(await db.prepare('SELECT status FROM commands WHERE id=?').bind(operation_id).first('status')).toBe('failed');
    await runInDurableObject(repoStub(runtime,owner(key),'repo'),async(_instance,state)=>{
      expect(state.storage.sql.exec('SELECT * FROM refs').toArray()).toEqual([]);
      expect(state.storage.sql.exec('SELECT * FROM command_receipts WHERE operation_id=?',operation_id).toArray()).toEqual([]);
    });
    expect(await usage()).toEqual({used:data.length,reserved:0});
    expect(await count('usage_receipts')).toBe(1);
  });
  it('bootstraps the declared Free byte allowance once without overriding an existing restriction',async()=>{
    const {key,payload}=await setup();
    await db.prepare("DELETE FROM meter_policies WHERE account_id=? AND meter='storage_bytes'").bind(account(key)).run();
    const bindings={...runtime,GIT_STORAGE_MODE:'free' as const};
    const admitted=await post(key,'admit',payload,200,bindings);
    await post(key,'abort',{operation_id:admitted.operation_id},200,bindings);
    expect(await db.prepare("SELECT limit_amount,approved_by FROM meter_policies WHERE account_id=? AND meter='storage_bytes'").bind(account(key)).first()).toEqual({limit_amount:536870912,approved_by:'free-plan-zero-spend'});
    await db.prepare("UPDATE meter_policies SET approved_by=NULL,approved_at=NULL WHERE account_id=? AND meter='storage_bytes'").bind(account(key)).run();
    await post(key,'admit',{...payload,idempotency_key:'revoked'},503,bindings);
    expect(await db.prepare("SELECT approved_by FROM meter_policies WHERE account_id=? AND meter='storage_bytes'").bind(account(key)).first('approved_by')).toBeNull();
  });
  it('rejects stale refs, viewers, disabled gate, malformed input, missing or exhausted policy before reservation',async()=>{
    const {key,payload,update}=await setup(),other=await identity('74');
    await db.prepare("INSERT INTO access_members VALUES('workspace','workspace',?,'viewer',1,1,NULL)").bind(account(other)).run();
    await post(other,'admit',payload,404);
    await post(key,'admit',payload,503,{...runtime,ENABLE_V2_IRYS_WRITE:'false'});
    await post(key,'admit',{...payload,updates:[{...update,old:'1'.repeat(40),force:true}]},409);
    await post(key,'admit',{...payload,objects:[]},400);
    await db.prepare('UPDATE meter_policies SET limit_amount=1').run();
    await post(key,'admit',payload,429);
    await db.prepare('DELETE FROM meter_policies').run();
    await post(key,'admit',payload,503);
    for(const table of ['commands','git_pushes','git_object_claims','reservations'])expect(await count(table)).toBe(0);
  });
  it('releases expired unused claims and retains attempted uploads after an ambiguous abort',async()=>{
    const {key,payload,data}=await setup();
    await post(key,'admit',payload);
    await db.prepare('UPDATE git_pushes SET expires_at=unixepoch()-1').run();
    const second=await post(key,'admit',{...payload,idempotency_key:'fresh'});
    expect((await post(key,'admit',payload)).state).toBe('expired');
    expect(await usage()).toEqual({used:0,reserved:data.length});
    const op={operation_id:second.operation_id};
    await post(key,'permit',{...op,batch_index:0});
    expect((await post(key,'abort',op)).state).toBe('outcome_unknown');
    await post(key,'admit',{...payload,idempotency_key:'different'},409);
    expect(await usage()).toEqual({used:0,reserved:data.length});
    expect(await db.prepare('SELECT state FROM git_object_claims').first('state')).toBe('outcome_unknown');
  });
  it('sweeps abandoned pushes once and keeps the entire ambiguous permit liability',async()=>{
    const {key,payload,data,update,object}=await setup();
    const first=await post(key,'admit',payload);
    await post(key,'permit',{operation_id:first.operation_id,batch_index:0});
    const sha='b'.repeat(40);
    const second=await post(key,'admit',{...payload,idempotency_key:'idle',objects:[{...object,git_sha1:sha}],updates:[{...update,new:sha}]});
    const session=db.withSession('first-primary');
    expect(await expireGitPushes(session)).toEqual({expired:0,unknown:0});
    await db.prepare('UPDATE git_pushes SET expires_at=unixepoch()-1').run();
    const outcomes=await Promise.all([expireGitPushes(session),expireGitPushes(db.withSession('first-primary'))]);
    expect(outcomes.map(o=>o.expired).sort()).toEqual([0,1]);
    expect(outcomes.map(o=>o.unknown).sort()).toEqual([0,1]);
    expect((await post(key,'status',{operation_id:second.operation_id})).state).toBe('expired');
    expect((await post(key,'status',{operation_id:first.operation_id})).state).toBe('outcome_unknown');
    expect(await usage()).toEqual({used:0,reserved:data.length});
    expect(await count('git_object_claims')).toBe(1);
    expect(await count('usage_receipts')).toBe(1);
  });
  it('reserves 1,600 descriptors in one command and releases only the 99 unattempted batches',async()=>{
    const {key,payload,update}=await setup();
    const objects=Array.from({length:1600},(_,i)=>({git_sha1:(i+1).toString(16).padStart(40,'0'),object_type:'blob',size:2,chunked:false}));
    const intent={...payload,updates:[{...update,new:objects[0]!.git_sha1}],objects};
    const a=await post(key,'admit',intent);
    expect(a.batches).toHaveLength(100);
    expect(await count('git_object_claims')).toBe(1600);
    const op={operation_id:a.operation_id};
    await post(key,'permit',{...op,batch_index:1});
    await post(key,'abort',op);
    expect(await count('commands')).toBe(1);
    expect(await count('git_object_claims')).toBe(16);
    expect(await usage()).toEqual({used:0,reserved:32});
  });
  it('PH-GIT-005 commits a connected 1,600-object closure with one daily write left',async()=>{
    const {key,payload,update}=await setup();
    await db.prepare('UPDATE meter_policies SET limit_amount=1000000').run();
    await db.prepare(`WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<99)
      INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at)
      SELECT 'prior-'||i,?,?,1,'fixture','prior-'||i,'fixture','bucket',1,'succeeded','{}',unixepoch() FROM ids`).bind(account(key),`key_${key.public_key}`).run();
    const fixtures=new Map<string,Buffer>();
    const add=async(object_type:'blob'|'tree'|'commit',data:Buffer)=>{
      const git_sha1=await gitSha(object_type,data);
      fixtures.set('/'+git_sha1+'aaa',data);
      return {git_sha1,object_type,size:data.length,chunked:false};
    };
    const blobs=await Promise.all(Array.from({length:1598},(_,i)=>add('blob',Buffer.from(`file ${i}`))));
    const tree=await add('tree',Buffer.concat(blobs.flatMap((blob,i)=>[Buffer.from(`100644 f${String(i).padStart(4,'0')}\0`),Buffer.from(blob.git_sha1,'hex')])));
    const commit=await add('commit',Buffer.from(`tree ${tree.git_sha1}\nauthor Fixture <f@example.test> 1 +0000\ncommitter Fixture <f@example.test> 1 +0000\n\ninitial\n`));
    const objects=[...blobs,tree,commit], bySha=new Map(objects.map(o=>[o.git_sha1,o]));
    let reads=0;
    fetchMock.get(gateway).intercept({path:/^\/[a-f0-9]{40}aaa$/,method:'GET'}).reply(200,({path})=>{reads++;return fixtures.get(path)!;}).persist();
    const intent={...payload,objects,updates:[{...update,name:'refs/heads/trunk',new:commit.git_sha1}]};
    const {operation_id,batches}=await post(key,'admit',intent);
    expect(batches).toHaveLength(100);
    for(const {batch_index,shas} of batches) {
      const input={operation_id,batch_index};
      expect((await post(key,'permit',input)).shas).toEqual(shas);
      const mappings=shas.map((sha:string)=>({...bySha.get(sha)!,tx_id:sha+'aaa',backend:'irys',network:'irys-devnet'}));
      expect((await post(key,'register',{...input,objects:mappings})).state).toBe('registered');
    }
    expect((await post(key,'commit',{operation_id})).receipt.refs).toEqual({'refs/heads/trunk':commit.git_sha1});
    expect(reads).toBe(1600);
    expect(await count('commands')).toBe(100);
    expect(await count('usage_receipts')).toBe(1);
    expect(await usage()).toEqual({used:objects.reduce((sum,o)=>sum+o.size,0),reserved:0});
    expect(await db.prepare("SELECT count(*) FROM storage_byte_attribution WHERE source_kind='git-object' AND state='verified'").first('count(*)')).toBe(1600);
    await post(key,'admit',{...payload,idempotency_key:'over-limit'},429);
    expect(await count('git_pushes')).toBe(1);
  },180_000);
  it('denies former-owner v1 updates and deletes after transfer, allows current v2 principal, and rechecks on permit',async()=>{
    const {key,payload,update}=await setup(),next=await identity('75');
    const admission=await post(key,'admit',payload);
    await db.batch([
      db.prepare('UPDATE workspace_access SET owner_account_id=?').bind(account(next)),
      db.prepare("UPDATE access_members SET role='admin' WHERE account_id=?").bind(account(key)),
      db.prepare("INSERT INTO access_members VALUES('workspace','workspace',?,'owner',1,1,NULL)").bind(account(next)),
    ]);
    const path=`/api/v1/bucket/${owner(key)}/repo/refs`;
    for(const value of [update,{...update,new:ZERO_SHA}]) {
      const envelope=await signEnvelope(key,'refs',path,{updates:[value]});
      expect((await SELF.fetch('https://api.permahub.click'+path,{method:'POST',body:JSON.stringify(envelope)})).status).toBe(403);
    }
    const op={operation_id:admission.operation_id,batch_index:0};
    await post(next,'permit',op,403);
    await db.prepare("UPDATE access_members SET removed_at=2 WHERE account_id=?").bind(account(key)).run();
    await post(key,'permit',op,404);
    const result=await post(next,'admit',{...payload,updates:[{...update,new:ZERO_SHA}],objects:[]});
    await post(next,'commit',{operation_id:result.operation_id});
    await runInDurableObject(repoStub(runtime,owner(key),'repo'),async(_instance,state)=>{
      expect(state.storage.sql.exec('SELECT * FROM ref_commands').toArray()).toHaveLength(1);
    });
  });
  it.each(['before permit','before registration','before commit'])('rechecks member removal %s',async(point)=>{
    const {key,payload,mapping,data}=await setup(),member=await identity('76');
    await db.prepare("INSERT INTO access_members VALUES('workspace','workspace',?,'collaborator',1,1,NULL)").bind(account(member)).run();
    const {operation_id}=await post(member,'admit',payload);
    const batch={operation_id,batch_index:0};
    if(point!=='before permit')await post(member,'permit',batch);
    if(point==='before commit') {
      fetchMock.get(gateway).intercept({path:`/${mapping.tx_id}`,method:'GET'}).reply(200,Buffer.from(data));
      await post(member,'register',{...batch,objects:[mapping]});
    }
    await db.prepare('UPDATE access_members SET removed_at=unixepoch() WHERE account_id=?').bind(account(member)).run();
    await post(member,'permit',batch,404);
    await post(member,'register',{...batch,objects:[mapping]},404);
    await post(member,'commit',{operation_id},404);
    await post(member,'status',{operation_id},404);
    await db.prepare('UPDATE git_pushes SET expires_at=unixepoch()-1').run();
    await expireGitPushes(db.withSession('first-primary'));
    expect(await usage()).toEqual({used:point==='before commit'?data.length:0,reserved:point==='before registration'?data.length:0});
    await runInDurableObject(repoStub(runtime,owner(key),'repo'),async(_instance,state)=>{
      expect(state.storage.sql.exec('SELECT * FROM refs').toArray()).toEqual([]);
    });
  });
  it('rejects legacy native object routes even when native registration is enabled',async()=>{
    const {key,mapping}=await setup(),target='/api/v1/bucket/objects/register';
    const envelope=await signEnvelope(key,'objects.register',target,{objects:[mapping]});
    expect((await SELF.fetch('https://api.permahub.click'+target,{method:'POST',body:JSON.stringify(envelope)})).status).toBe(403);
    const path='/api/v2/legacy-alias/write';
    const alias=await signV2Envelope(key,{path,action:'legacy_alias_write',environment:'local',account_id:account(key),key_id:`key_${key.public_key}`},{idempotency_key:'legacy',action:'objects.register',legacy_owner:owner(key),repo:'repo',payload:{objects:[mapping]}});
    expect((await SELF.fetch('https://api.permahub.click'+path,{method:'POST',body:JSON.stringify(alias)})).status).toBe(403);
    expect(await count('commands')).toBe(0);
  });
});

it('advertises the managed default for an empty public repository and ignores a stale cached HEAD after a change',async()=>{
  const {key}=await setup();
  const url='https://api.permahub.click/api/v1/bucket/'+owner(key)+'/repo/refs';
  expect(await (await SELF.fetch(url)).json()).toEqual({head:'refs/heads/trunk',refs:{}});
  await env.PERMAHUB_KV.put('refs:'+owner(key)+'/repo',JSON.stringify({head:'refs/heads/trunk',refs:{}}));
  await db.prepare("UPDATE bucket_git SET default_branch='feature',version=version+1 WHERE id='repo'").run();
  expect(await (await SELF.fetch(url)).json()).toEqual({head:'refs/heads/feature',refs:{}});
});

it('ignores a legacy client HEAD when committing to a managed public repository',async()=>{
  const {key}=await setup();
  const path = '/api/v1/bucket/'+owner(key)+'/repo/refs';
  const sha='7'.repeat(40);
  await runInDurableObject(catalog(runtime),async(_,state)=>{
    state.storage.sql.exec('INSERT INTO objects VALUES(?,?)',sha,JSON.stringify({git_sha1:sha,object_type:'commit'}));
    state.storage.sql.exec('INSERT INTO repository_objects VALUES(?,?,?)',owner(key),'repo',sha);
  });
  const envelope=await signEnvelope(key,'refs',path,{head:'refs/heads/local',updates:[{name:'refs/heads/local',old:ZERO_SHA,new:sha,force:false}]});
  const reply=await SELF.fetch('https://api.permahub.click'+path,{method:'POST',body:JSON.stringify(envelope)});
  expect(reply.status,await reply.clone().text()).toBe(200);
  expect(await reply.json()).toMatchObject({head:'refs/heads/trunk',refs:{'refs/heads/local':sha}});
});

it('exhausts all legal closure sizes against D1 and protocol bounds', () => {
  for (let n = 0; n <= MAX_GIT_PUSH_OBJECTS; n++) {
    const width = permitWindow(n);
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(GIT_PUSH_BATCH_SIZE);
    expect(Math.ceil(n / width)).toBeLessThanOrEqual(100);
    if (n <= 200) expect(width).toBe(2);
  }
});

it('settles an aborted permit exactly once with validated evidence and never reopens refs', async()=>{
  const {key,payload,mapping,data}=await setup();
  const {operation_id}=await post(key,'admit',payload);
  const op={operation_id}, batch={...op,batch_index:0};
  await post(key,'permit',batch);
  await post(key,'abort',op);
  expect((await post(key,'admit',payload)).state).toBe('outcome_unknown');
  await post(key,'permit',batch,409);
  await post(key,'commit',op,409);
  expect(await usage()).toEqual({used:0,reserved:data.length});
  fetchMock.get(gateway).intercept({path:'/'+mapping.tx_id,method:'GET'}).reply(200,Buffer.from(data)).persist();
  const evidence={...batch,objects:[mapping]};
  await post(key,'register',evidence);
  await post(key,'register',evidence);
  expect(await usage()).toEqual({used:data.length,reserved:0});
  expect((await post(key,'status',op)).state).toBe('failed');
  await post(key,'commit',op,409);
  const next=await post(key,'admit',{...payload,idempotency_key:'after-recovery'});
  expect(next.batches).toEqual([]);
});

it('rejects oversized Free plans before creating any command or claim',async()=>{
  const {key,payload,object}=await setup();
  for (const [n,size] of [[1,593*90_000],[3,45*1024*1024],[1501,95_001]] as const) {
    const objects=Array.from({length:n},(_,i)=>({...object,size,chunked:true,git_sha1:i===0?object.git_sha1:i.toString(16).padStart(40,'0')}));
    await post(key,'admit',{...payload,objects},400,{...runtime,GIT_STORAGE_MODE:'free'});
    expect(await count('commands')).toBe(0);
    expect(await count('git_object_claims')).toBe(0);
  }
});
