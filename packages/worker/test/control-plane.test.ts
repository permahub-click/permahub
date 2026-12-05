import { env, SELF, applyD1Migrations } from 'cloudflare:test';
import { describe,it,expect } from 'vitest';
import { privateKey,fromBase64,hex,signEnvelope,bytes,type KeyFile } from '@permahub/shared';
import { signV2Envelope,keyPossessionMessage,type V2Envelope,type CommandResult } from '@permahub/shared/contracts/v2';
import { authenticateRequest,executeDomainCommand,executePrivateQuery,settleReservation,ControlError,claimOutbox,markOutboxDelivered,admitInbox,claimReconcileJob,finishReconcileStep } from '../src/modules/control-plane';
import type { Env } from '../src/core';
const bindings=env as unknown as Env & {CONTROL_DB:D1Database;TEST_MIGRATIONS:D1Migration[]};
const runtime={...bindings,CONTROL_ENVIRONMENT:'local' as const};
async function key(seed='13'):Promise<KeyFile>{const private_key=seed.repeat(32),jwk=await crypto.subtle.exportKey('jwk',await privateKey(private_key));return{version:1,algorithm:'ed25519',private_key,public_key:hex(fromBase64(jwk.x!))};}
const account=(k:KeyFile)=>`acct_${k.public_key}`,keyId=(k:KeyFile)=>`key_${k.public_key}`;
async function signed(k:KeyFile,path:string,action:string,payload:Record<string,unknown>,acct=account(k),kid=keyId(k)){return signV2Envelope(k,{path,action,environment:'local',account_id:acct,key_id:kid},payload);}
async function post(e:V2Envelope){return SELF.fetch(`https://api.permahub.click${e.path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(e)});}
async function request(k:KeyFile,path:string,action:string,payload:Record<string,unknown>,acct=account(k),kid=keyId(k)){return post(await signed(k,path,action,payload,acct,kid));}
async function claim(k:KeyFile){const response=await request(k,'/api/v2/accounts/claim','accounts.claim',{idempotency_key:'claim',expected_version:0,legacy_owner:`ed25519:${k.public_key}`,workspace_name:'Main'});expect(response.status,await response.clone().text()).toBe(201);return response.json() as Promise<CommandResult>;}
async function context(k:KeyFile,payload:Record<string,unknown>,action='bucket.test'){const e=await signed(k,'/api/v2/bucket/test',action,payload);return authenticateRequest(runtime,e,e.path,e.action);}
async function count(table:string){return (await bindings.CONTROL_DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{n:number}>())!.n;}
describe('v2 actual D1 foundation',()=>{
 it('applies tracked migration with no defaults and reruns migration registry safely',async()=>{
   await applyD1Migrations(bindings.CONTROL_DB,bindings.TEST_MIGRATIONS);
   expect(await count('meter_policies')).toBe(0);
   const fk=await bindings.CONTROL_DB.prepare('PRAGMA foreign_key_check').all();expect(fk.results).toEqual([]);
   expect((await bindings.CONTROL_DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('outbox','inbox','reconcile_jobs','reservations')").all()).results).toHaveLength(4);
 });
 it('claims with owner proof, consumes replay nonce and retains semantic idempotency',async()=>{
   const k=await key(),payload={idempotency_key:'claim',expected_version:0,legacy_owner:`ed25519:${k.public_key}`,workspace_name:'Main'},e=await signed(k,'/api/v2/accounts/claim','accounts.claim',payload);
   const first=await post(e);expect(first.status,await first.clone().text()).toBe(201);const result=await first.json();
   expect((await post(e)).status).toBe(409);
   expect(await (await request(k,e.path,e.action,payload)).json()).toEqual(result);
   expect((await request(k,e.path,e.action,{...payload,workspace_name:'Changed'})).status).toBe(409);
   expect(await count('commands')).toBe(1);expect(await count('audit_events')).toBe(1);expect(await count('outbox')).toBe(1);
   const stranger=await key('14');expect((await request(stranger,e.path,e.action,{...payload,legacy_owner:`ed25519:${k.public_key}`})).status).toBe(403);
 });
 it('limits free-v1 workspaces and projects before command admission with numeric 429 details',async()=>{
   const k=await key('52'),claimed=await claim(k);
   for(const [id,name] of [['workspace-2','Workspace 2'],['workspace-3','Workspace 3']]){
     const response=await request(k,'/api/v2/workspaces','workspaces.create',{idempotency_key:id,expected_version:0,name});
     expect(response.status,await response.clone().text()).toBe(201);
   }
   const overWorkspace=await request(k,'/api/v2/workspaces','workspaces.create',{idempotency_key:'workspace-4',expected_version:0,name:'Workspace 4'});
   expect(overWorkspace.status).toBe(429);
   expect(await overWorkspace.json()).toMatchObject({error:{code:'QUOTA_EXCEEDED',message:'Free-v1 workspace quota exceeded (limit 3).'}});
   for(let n=1;n<=10;n++){
     const response=await request(k,'/api/v2/projects','projects.create',{idempotency_key:'project-'+n,expected_version:n,workspace_id:claimed.resource_id,slug:'project-'+n,kind:'bucket'});
     expect(response.status,await response.clone().text()).toBe(201);
   }
   const overProject=await request(k,'/api/v2/projects','projects.create',{idempotency_key:'project-11',expected_version:11,workspace_id:claimed.resource_id,slug:'project-11',kind:'bucket'});
   expect(overProject.status).toBe(429);
   expect(await overProject.json()).toMatchObject({error:{code:'QUOTA_EXCEEDED',message:'Free-v1 project per workspace quota exceeded (limit 10).'}});
 });
 it('requires signatures for queries and hides cross-tenant rows and operation IDs',async()=>{
   const a=await key('15'),b=await key('16'),ca=await claim(a);await claim(b);
   expect((await SELF.fetch('https://api.permahub.click/api/v2/projects/query')).status).toBe(404);
   const e=await signed(a,'/api/v2/workspaces/query','workspaces.query',{}),response=await post(e);expect(response.status).toBe(200);expect((await response.json() as any).items).toHaveLength(1);
   expect((await post(e)).status).toBe(409);
   const cross=await request(b,'/api/v2/workspaces/query','workspaces.query',{resource_id:ca.resource_id});expect((await cross.json() as any).items).toEqual([]);
   expect((await request(b,'/api/v2/operations/query','operations.query',{operation_id:ca.operation_id})).status).toBe(404);
   const forged=await signed(a,'/api/v2/identity/query','identity.query',{});forged.account_id=account(b);expect((await post(forged)).status).toBe(401);
   const unknown=await signed(a,'/api/v2/projects/query','projects.query',{admin:true});expect((await post(unknown)).status).toBe(400);
 });
 it('rolls back nonce/command/audit/outbox on stale CAS and unique constraints',async()=>{
   const k=await key('17'),claimed=await claim(k),db=bindings.CONTROL_DB;
   const payload={idempotency_key:'create',expected_version:1,workspace_id:claimed.resource_id,slug:'first',kind:'bucket'};
   const results=await Promise.all([request(k,'/api/v2/projects','projects.create',payload),request(k,'/api/v2/projects','projects.create',{...payload,idempotency_key:'other',slug:'second'})]);
   expect(results.map(r=>r.status).sort()).toEqual([201,409]);
   expect(await count('projects')).toBe(1);expect(await count('commands')).toBe(2);
   const duplicate=await signed(k,'/api/v2/projects','projects.create',{...payload,idempotency_key:'duplicate',expected_version:2,slug:(await db.prepare('SELECT slug FROM projects').first<{slug:string}>())!.slug});
   expect((await post(duplicate)).status).toBe(409);
   expect((await db.prepare('SELECT version FROM workspaces WHERE id=?').bind(claimed.resource_id).first<{version:number}>())!.version).toBe(2);
   expect(await db.prepare('SELECT 1 FROM auth_nonces WHERE nonce=?').bind(duplicate.nonce).first()).toBeNull();
   expect(await count('commands')).toBe(2);expect(await count('outbox')).toBe(2);
 });
 it('rechecks auth version inside transaction and signed query batch',async()=>{
   const k=await key('18');await claim(k);const p={idempotency_key:'race',expected_version:0};const ctx=await context(k,p);
   await bindings.CONTROL_DB.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(account(k)).run();
   await expect(executeDomainCommand(ctx,p,()=>({resourceId:'r',resourceVersion:1}))).rejects.toMatchObject({code:'FORBIDDEN'});
   await expect(executePrivateQuery(ctx,[ctx.db.prepare('SELECT * FROM accounts')])).rejects.toMatchObject({code:'FORBIDDEN'});
   expect(await count('commands')).toBe(1);
 });
 it('fails absent policies closed; concurrent reservations and settlement are exactly-once SQL',async()=>{
   const k=await key('19');await claim(k);const db=bindings.CONTROL_DB,until=Math.floor(Date.now()/1000)+60;
   async function reserve(id:string,creditKind:'STORAGE_CREDIT'|'COMPUTE_CREDIT'='STORAGE_CREDIT'){
     const p={idempotency_key:id,expected_version:0},ctx=await context(k,p);
     return executeDomainCommand(ctx,p,()=>({resourceId:'object',resourceVersion:1,status:'accepted',reservations:[{meter:'bytes',window:'test',amount:7,creditKind,expiresAt:until}],reconcile:{deadlineAt:until,nextRunAt:0}}));
   }
   await expect(reserve('missing')).rejects.toMatchObject({code:'POLICY_UNCONFIGURED'});expect(await count('commands')).toBe(1);
   // These values are test fixtures, not product limits or policy defaults.
   await db.prepare('INSERT INTO meter_policies VALUES(?,?,?,?,?,?,?,?)').bind(account(k),'bytes','test','STORAGE_CREDIT',1,10,'test-fixture',1).run();
   await expect(reserve('wrong-credit','COMPUTE_CREDIT')).rejects.toMatchObject({code:'POLICY_UNCONFIGURED'});
   const admissions=await Promise.allSettled([reserve('one'),reserve('two')]);expect(admissions.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(admissions.find(r=>r.status==='rejected')).toMatchObject({reason:{code:'QUOTA_EXCEEDED'}});
   expect(await count('reservations')).toBe(1);expect(await count('commands')).toBe(2);expect(await count('outbox')).toBe(2);
   const reservation=await db.prepare('SELECT id FROM reservations').first<{id:string}>();
   await Promise.all([settleReservation(db.withSession('first-primary'),reservation!.id,'receipt',5),settleReservation(db.withSession('first-primary'),reservation!.id,'receipt',5)]);
   expect(await db.prepare('SELECT used,reserved FROM usage_counters').first()).toMatchObject({used:5,reserved:0});
   await expect(settleReservation(db.withSession('first-primary'),reservation!.id,'other-receipt',4)).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
 });
 it('fences outbox leases, durable inbox and unknown reconciliation without dropping responsibility',async()=>{
   const k=await key('20');await claim(k);const db=bindings.CONTROL_DB.withSession('first-primary'),now=Math.floor(Date.now()/1000);
   const p={idempotency_key:'external',expected_version:0},ctx=await context(k,p);
   await executeDomainCommand(ctx,p,()=>({resourceId:'resource',resourceVersion:1,status:'accepted',reconcile:{nextRunAt:now,deadlineAt:now+100}}));
   const first=await claimOutbox(db,'one',10,100,now);expect(first).toHaveLength(2);expect(await claimOutbox(db,'two',10,100,now)).toHaveLength(0);
   const second=await claimOutbox(db,'two',10,100,now+11);expect(second).toHaveLength(2);
   expect(await markOutboxDelivered(db,first[0]!,now+12)).toBe(false);
   const e=second.find(r=>r.resource_id==='resource')!;expect(await admitInbox(db,'test',e,'publish',now)).toBe('new');expect(await admitInbox(db,'test',e,'publish',now)).toBe('duplicate');
   expect(await markOutboxDelivered(db,e,now+12)).toBe(true);
   const job=await claimReconcileJob(db,'worker',5,now);expect(job).not.toBeNull();
   await finishReconcileStep(db,job!,'publish',1,'outcome_unknown',{nextRunAt:now+2},now+1);
   await expect(finishReconcileStep(db,job!,'publish',1,'succeeded',{nextRunAt:now+2,complete:true},now+1)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
   expect(await claimReconcileJob(db,'worker',5,now+101)).toBeNull();
   expect(await db.prepare('SELECT state FROM reconcile_jobs').first()).toMatchObject({state:'manual_attention'});
   expect(await count('operation_steps')).toBe(1);
 });
 it('requires new-key possession and current owner, rotates and blocks revoked v1 writes while preserving public reads',async()=>{
   const old=await key('21'),next=await key('22'),claimed=await claim(old),acct=account(old),path=`/api/v2/accounts/${acct}/keys/add`;
   const proof=async(action:'keys.add'|'keys.rotate',id:string,version:number)=>hex(new Uint8Array(await crypto.subtle.sign('Ed25519',await privateKey(next.private_key),bytes(keyPossessionMessage(acct,keyId(next),next.public_key,'local',action,id,version)))));
   const bad={idempotency_key:'bad',expected_version:1,key_id:keyId(next),public_key:next.public_key,possession_signature:'0'.repeat(128)};
   expect((await request(old,path,'keys.add',bad)).status).toBe(401);
   const payload={...bad,idempotency_key:'rotate',possession_signature:await proof('keys.rotate','rotate',1)};
   const rotate=await request(old,`/api/v2/accounts/${acct}/keys/rotate`,'keys.rotate',payload);expect(rotate.status,await rotate.clone().text()).toBe(201);
   expect((await request(old,'/api/v2/identity/query','identity.query',{})).status).toBe(403);
   const identity=await request(next,'/api/v2/identity/query','identity.query',{},acct,keyId(next));expect(identity.status).toBe(200);expect((await identity.json() as any).account.auth_version).toBe(2);
   const revoke=await request(next,`/api/v2/accounts/${acct}/keys/revoke`,'keys.revoke',{idempotency_key:'last',expected_version:2,key_id:keyId(next)},acct,keyId(next));expect(revoke.status).toBe(403);
   const legacy=await signEnvelope(old,'refs',`/api/v1/bucket/ed25519:${old.public_key}/repo/refs`,{updates:[{name:'refs/heads/main',old:'0'.repeat(40),new:'0'.repeat(40),force:false}]});
   expect((await SELF.fetch(`https://api.permahub.click${legacy.target}`,{method:'POST',body:JSON.stringify(legacy)})).status).toBe(403);
   expect((await SELF.fetch(`https://api.permahub.click/api/v1/bucket/ed25519:${old.public_key}/repos`)).status).toBe(200);
 });
});
