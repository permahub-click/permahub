import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { privateKey, fromBase64, hex, signEnvelope, type KeyFile } from '@permahub/shared';
import { assertLegacyOwnerAuthorized } from '../src/modules/control-plane/identity';
import type { Env } from '../src/core';

const bindings=env as unknown as Env & {CONTROL_DB:D1Database};
async function key(seed:string):Promise<KeyFile>{const private_key=seed.repeat(32),jwk=await crypto.subtle.exportKey('jwk',await privateKey(private_key));return {version:1,algorithm:'ed25519',private_key,public_key:hex(fromBase64(jwk.x!))};}
async function registered(status:'active'|'revoked'='revoked'){
  const original=await key('41'),additional=await key('42'),db=bindings.CONTROL_DB,account='legacy-test';
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',2,1)").bind(account),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind('original',account,original.public_key),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner',?,1,NULL)").bind('additional',account,additional.public_key,status),
    db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(`ed25519:${original.public_key}`,account),
  ]);
  return {original,additional,account};
}
describe('legacy authorization registry coverage',()=>{
  it('rejects revoked additional keys on every signed v1 mutation before network work',async()=>{
    const {additional}=await registered(),owner=`ed25519:${additional.public_key}`;
    await expect(assertLegacyOwnerAuthorized(bindings,owner)).rejects.toMatchObject({code:'KEY_REVOKED'});
    for(const [action,target,payload] of [
      ['refs',`/api/v1/bucket/${owner}/repo/refs`,{updates:[{name:'refs/heads/main',old:'0'.repeat(40),new:'0'.repeat(40),force:false}]}],
      ['objects.register','/api/v1/bucket/objects/register',{objects:[]}],
      ['deploy','/api/v1/deploy',{project:'test',branch:'main',manifest_tx_id:'a'.repeat(43)}],
      ['deploy','/api/v1/deploy',{project:'test',branch:'main',rollback_id:1}],
      ['flashns','/api/v1/flashns',{fqdn:'test',manifest_tx_id:'a'.repeat(43),mode:'permanent'}],
    ] as const){
      const envelope=await signEnvelope(additional,action,target,payload);
      const response=await SELF.fetch(`https://api.permahub.click${target}`,{method:'POST',body:JSON.stringify(envelope)});
      expect(response.status,`${action}: ${await response.clone().text()}`).toBe(403);
    }
    expect((await SELF.fetch(`https://api.permahub.click/api/v1/bucket/${owner}/repos`)).status).toBe(200);
  });
  it('allows active registered and genuinely unclaimed legacy keys, but blocks suspended accounts',async()=>{
    const {original,additional,account}=await registered('active');
    for(const k of [original,additional,await key('43')])await expect(assertLegacyOwnerAuthorized(bindings,`ed25519:${k.public_key}`)).resolves.toBeUndefined();
    const unclaimed=await key('44'),target=`/api/v1/bucket/ed25519:${unclaimed.public_key}/repo/refs`;
    const envelope=await signEnvelope(unclaimed,'refs',target,{updates:[{name:'refs/heads/main',old:'0'.repeat(40),new:'0'.repeat(40),force:false}]});
    expect((await SELF.fetch(`https://api.permahub.click${target}`,{method:'POST',body:JSON.stringify(envelope)})).status).toBe(200);
    await bindings.CONTROL_DB.prepare("UPDATE accounts SET status='suspended' WHERE id=?").bind(account).run();
    for(const k of [original,additional])await expect(assertLegacyOwnerAuthorized(bindings,`ed25519:${k.public_key}`)).rejects.toMatchObject({code:'KEY_REVOKED'});
  });
  it('fails closed when the authoritative database is unavailable',async()=>{
    const broken={CONTROL_ENVIRONMENT:'local',CONTROL_DB:{withSession(){throw new Error('unavailable');}}} as unknown as Env;
    await expect(assertLegacyOwnerAuthorized(broken,`ed25519:${'a'.repeat(64)}`)).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE',status:503});
  });
  it('PH-05 denies missing bindings by default and never permits production fallback',async()=>{
    const owner=`ed25519:${'a'.repeat(64)}`;
    for(const config of [
      {}, {CONTROL_DB:bindings.CONTROL_DB}, {CONTROL_ENVIRONMENT:'local'},
      {PERMAHUB_ENV:'production',ALLOW_LEGACY_FALLBACK:'true'},
      {CONTROL_ENVIRONMENT:'production',ALLOW_LEGACY_FALLBACK:'true'},
      {ALLOW_LEGACY_FALLBACK:'false'},
    ])await expect(assertLegacyOwnerAuthorized(config as Env,owner)).rejects.toMatchObject({code:'POLICY_UNCONFIGURED',status:503});
    await expect(assertLegacyOwnerAuthorized({ALLOW_LEGACY_FALLBACK:'true',PERMAHUB_ENV:'local'} as Env,owner)).resolves.toBeUndefined();
  });
  it('PH-01 rejects native registration before readback or persistence without opt-in',async()=>{
    const signer=await key('45'),target='/api/v1/bucket/objects/register';
    for(const marker of [{backend:'irys',network:'irys-devnet'},{network:'irys-devnet'},{backend:'irys'}]){
      const envelope=await signEnvelope(signer,'objects.register',target,{objects:[{git_sha1:'a'.repeat(40),tx_id:'n'.repeat(43),object_type:'blob',size:1,chunked:false,...marker}]});
      const response=await SELF.fetch(`https://api.permahub.click${target}`,{method:'POST',body:JSON.stringify(envelope)});
      expect(response.status).toBe(503);
      expect(await response.text()).toContain('POLICY_UNCONFIGURED');
    }
  });
});
