import { env, SELF, runInDurableObject, fetchMock } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { privateKey, fromBase64, hex, bytes, signEnvelope, type KeyFile } from '@permahub/shared';
import { signV2Envelope, keyPossessionMessage } from '@permahub/shared/contracts/v2';

const zero='0'.repeat(40),sha='a'.repeat(40);
async function key(seed:string):Promise<KeyFile>{const private_key=seed.repeat(32),jwk=await crypto.subtle.exportKey('jwk',await privateKey(private_key));return{version:1,algorithm:'ed25519',private_key,public_key:hex(fromBase64(jwk.x!))};}
const account=(k:KeyFile)=>`acct_${k.public_key}`,kid=(k:KeyFile)=>`key_${k.public_key}`;
async function post(k:KeyFile,path:string,action:string,payload:Record<string,unknown>,acct=account(k)){
 const e=await signV2Envelope(k,{path,action,environment:'local',account_id:acct,key_id:kid(k)},payload);
 return SELF.fetch(`https://api.permahub.click${path}`,{method:'POST',body:JSON.stringify(e)});
}
async function claim(k:KeyFile){const r=await post(k,'/api/v2/accounts/claim','accounts.claim',{idempotency_key:'claim',expected_version:0,legacy_owner:`ed25519:${k.public_key}`,workspace_name:'Fixture'});expect(r.status,await r.clone().text()).toBe(201);}
async function seedCommit(){await runInDurableObject(env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1')),async(_i,s)=>{s.storage.sql.exec('INSERT OR IGNORE INTO objects VALUES(?,?)',sha,JSON.stringify({git_sha1:sha,object_type:'commit'}));});}
async function refs(owner:string){return (await SELF.fetch(`https://api.permahub.click/api/v1/bucket/${owner}/repo/refs`)).json() as Promise<any>;}
async function disableProjection(owner:string){const stub=env.REPOS.get(env.REPOS.idFromName(`${owner}/repo`));await runInDurableObject(stub,async(instance)=>{(instance as any).cache.put=async()=>{throw new Error('fixture KV failure');};});return stub;}
async function restoreProjection(stub:DurableObjectStub){await runInDurableObject(stub,async(instance)=>{const cache=(instance as any).cache;delete cache.put;});}

describe('PH-02 alias authority and PH-16 durable ref receipts',()=>{
 it('rotates keys, writes old refs through current v2 authority, and denies revoked/cross-account keys',async()=>{
  const old=await key('61'),next=await key('62'),other=await key('63');await claim(old);await claim(other);await seedCommit();
  const acct=account(old),owner=`ed25519:${old.public_key}`;
  const proof=hex(new Uint8Array(await crypto.subtle.sign('Ed25519',await privateKey(next.private_key),bytes(keyPossessionMessage(acct,kid(next),next.public_key,'local','keys.rotate','rotate',1)))));
  const rotated=await post(old,`/api/v2/accounts/${acct}/keys/rotate`,'keys.rotate',{idempotency_key:'rotate',expected_version:1,key_id:kid(next),public_key:next.public_key,possession_signature:proof});expect(rotated.status).toBe(201);
  const payload={idempotency_key:'alias-write',legacy_owner:owner,action:'refs/update',repo:'repo',payload:{updates:[{name:'refs/heads/main',old:zero,new:sha,force:false}]}};
  const r=await post(next,'/api/v2/legacy-alias/write','legacy_alias_write',payload,acct);expect(r.status,await r.clone().text()).toBe(200);
  const result:any=await r.json();expect(result.receipt.status).toBe('committed');expect((await refs(owner)).refs['refs/heads/main']).toBe(sha);
  const replay=await post(next,'/api/v2/legacy-alias/write','legacy_alias_write',payload,acct);expect(replay.status).toBe(200);expect((await replay.json() as any).receipt.receipts).toEqual(result.receipt.receipts);
  expect((await post(old,'/api/v2/legacy-alias/write','legacy_alias_write',payload)).status).toBe(403);
  expect((await post(other,'/api/v2/legacy-alias/write','legacy_alias_write',payload)).status).toBe(403);
  const legacy=await signEnvelope(old,'refs',`/api/v1/bucket/${owner}/repo/refs`,{updates:[{name:'refs/heads/main',old:sha,new:zero,force:false}]});
  expect((await SELF.fetch(`https://api.permahub.click${legacy.target}`,{method:'POST',body:JSON.stringify(legacy)})).status).toBe(403);
 });
 it('returns the durable receipt after KV failure, accepts the same nonce retry, and binds operation content',async()=>{
  const k=await key('64'),owner=`ed25519:${k.public_key}`;await seedCommit();const stub=await disableProjection(owner);
  const target=`/api/v1/bucket/${owner}/repo/refs`,payload={operation_id:'ref-fixture',updates:[{name:'refs/heads/main',old:zero,new:sha,force:false}]};
  const e=await signEnvelope(k,'refs',target,payload),send=(envelope:unknown)=>SELF.fetch(`https://api.permahub.click${target}`,{method:'POST',body:JSON.stringify(envelope)});
  try {
   const first=await send(e);expect(first.status,await first.clone().text()).toBe(200);const committed:any=await first.json();expect(committed.status).toBe('committed_projection_pending');
   const retry=await send(e);expect(retry.status).toBe(200);expect(await retry.json()).toEqual(committed);
   await runInDurableObject(stub,async(_instance,state)=>{expect(state.storage.sql.exec('SELECT * FROM command_receipts').toArray()).toHaveLength(1);expect(state.storage.sql.exec('SELECT * FROM refs').toArray()).toEqual([{name:'refs/heads/main',sha}]);});
   const conflict=await signEnvelope(k,'refs',target,{...payload,updates:[{name:'refs/heads/main',old:sha,new:zero,force:false}]});expect((await send(conflict)).status).toBe(409);
   await restoreProjection(stub);
   const recovered=await send(e);expect(recovered.status).toBe(200);const result:any=await recovered.json();expect(result.status).toBe('committed');expect(result.receipts).toEqual(committed.receipts);expect((await refs(owner)).refs['refs/heads/main']).toBe(sha);
  }finally{await restoreProjection(stub);}
 });
 it('keeps static deployment on the immutable alias after rotation with replay-safe deployment receipts',async()=>{
  const old=await key('65'),next=await key('66');await claim(old);const acct=account(old),owner=`ed25519:${old.public_key}`;
  const proof=hex(new Uint8Array(await crypto.subtle.sign('Ed25519',await privateKey(next.private_key),bytes(keyPossessionMessage(acct,kid(next),next.public_key,'local','keys.rotate','rotate',1)))));
  expect((await post(old,`/api/v2/accounts/${acct}/keys/rotate`,'keys.rotate',{idempotency_key:'rotate',expected_version:1,key_id:kid(next),public_key:next.public_key,possession_signature:proof})).status).toBe(201);
  const id='m'.repeat(43);fetchMock.activate();fetchMock.disableNetConnect();fetchMock.get('https://turbo-gateway.com').intercept({path:`/${id}`}).reply(200,JSON.stringify({manifest:'irys/paths',version:'0.1.0',index:{path:'index.html'},paths:{'index.html':{id:'n'.repeat(43),chunked:false}}}));
  try{const p={idempotency_key:'static-alias',legacy_owner:owner,action:'deploy',repo:'alias-site',payload:{project:'alias-site',branch:'main',manifest_tx_id:id}};
   const r=await post(next,'/api/v2/legacy-alias/write','legacy_alias_write',p,acct);expect(r.status,await r.clone().text()).toBe(200);const result:any=await r.json();
   const replay=await post(next,'/api/v2/legacy-alias/write','legacy_alias_write',p,acct);expect(replay.status).toBe(200);expect((await replay.json() as any).receipt.id).toBe(result.receipt.id);
   await runInDurableObject(env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1')),async(_i,s)=>{expect(s.storage.sql.exec('SELECT owner FROM deployments').toArray()).toEqual([{owner}]);});
   fetchMock.assertNoPendingInterceptors();
  }finally{fetchMock.deactivate();}
 });
 it('recovers catalog projection failure and keeps batch receipts atomic without duplicate commits',async()=>{
  const k=await key('67'),owner=`ed25519:${k.public_key}`;await seedCommit();
  const catalogStub=env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1'));
  await runInDurableObject(catalogStub,async(instance)=>{(instance as any).cache.put=async()=>{throw new Error('fixture catalog projection failure');};});
  const target=`/api/v1/bucket/${owner}/repo/refs`,p={operation_id:'catalog-failure',updates:[{name:'refs/heads/feature',old:zero,new:sha,force:false},{name:'refs/tags/v1',old:zero,new:sha,force:false}]};
  const send=async()=>{const e=await signEnvelope(k,'refs',target,p);return SELF.fetch(`https://api.permahub.click${target}`,{method:'POST',body:JSON.stringify(e)});};
  try{
   const first=await send();expect(first.status,await first.clone().text()).toBe(200);const result:any=await first.json();expect(result.status).toBe('committed_projection_pending');expect(result.receipts).toHaveLength(2);
   const again=await send();expect((await again.json() as any).receipts).toEqual(result.receipts);
   await runInDurableObject(catalogStub,async(instance)=>{delete (instance as any).cache.put;});
   expect((await (await send()).json() as any).status).toBe('committed');
   const stub=env.REPOS.get(env.REPOS.idFromName(`${owner}/repo`));
   await runInDurableObject(stub,async(_i,s)=>{expect(s.storage.sql.exec('SELECT * FROM ref_commands').toArray()).toHaveLength(1);expect(s.storage.sql.exec('SELECT * FROM command_receipts').toArray()).toHaveLength(2);});
  }finally{await runInDurableObject(catalogStub,async(instance)=>{delete (instance as any).cache.put;});}
 });
});
