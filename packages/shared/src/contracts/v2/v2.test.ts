import { describe, expect, test } from 'bun:test';
import { bytes, encoder, privateKey, hex } from '../../index';
import { claimAccountPayload, exactPath, keyPossessionMessage, parseV2Envelope, semanticRequestHash, signV2Envelope, v2SigningMessage, verifyV2Envelope, type V2Envelope } from './index';
const publicHex='d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const key={version:1 as const,algorithm:'ed25519' as const,private_key:'9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',public_key:publicHex};
const intent={path:'/api/v2/identity/query',action:'identity.query',environment:'local' as const,account_id:'acct_test',key_id:'key_test'};
const clock={timestamp:1700000000,nonce:'00000000-0000-4000-8000-000000000001'};
describe('v2 strict signed protocol',()=>{
  test('binds build configuration actions and rejects malformed action segments',async()=>{
    const buildIntent={...intent,path:'/api/v2/build-configs',action:'builds.configs.create'};
    const e=await signV2Envelope(key,buildIntent,{},clock);
    await verifyV2Envelope(e,{...buildIntent,method:'POST'},clock.timestamp);
    for(const action of ['-build.create','build-.create','build-configs.create','build.configs-','build..create'])expect(()=>parseV2Envelope({...e,action})).toThrow();
  });
  test('golden canonical signing bytes bind every context field',async()=>{
    const e=await signV2Envelope(key,intent,{},clock);
    expect(e.payload_sha256).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
    expect(new TextDecoder().decode(v2SigningMessage(e))).toBe('permahub-request-v2\n{"account_id":"acct_test","action":"identity.query","environment":"local","key_id":"key_test","method":"POST","nonce":"00000000-0000-4000-8000-000000000001","path":"/api/v2/identity/query","payload_sha256":"44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a","public_key":"d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a","timestamp":1700000000,"version":2}\n');
    await verifyV2Envelope(e,{...intent,method:'POST'},clock.timestamp);
    for(const changes of [{method:'GET'},{path:'/api/v2/projects/query'},{action:'projects.query'},{environment:'sandbox'},{account_id:'acct_other'},{key_id:'key_other'},{timestamp:1700000001},{nonce:'00000000-0000-4000-8000-000000000002'},{payload:{hidden:true}}])await expect(verifyV2Envelope({...e,...changes},{...intent,method:'POST'},clock.timestamp)).rejects.toThrow();
  });
  test('semantic hash ignores fresh nonce/time but not route, actor or payload',async()=>{
    const a=await signV2Envelope(key,intent,{a:1,z:'é'},clock),b=await signV2Envelope(key,intent,{z:'é',a:1},{...clock,timestamp:1700000010,nonce:'00000000-0000-4000-8000-000000000002'});
    expect(await semanticRequestHash(a)).toBe(await semanticRequestHash(b));
    expect(await semanticRequestHash({...a,key_id:'other'})).not.toBe(await semanticRequestHash(a));
    expect(await semanticRequestHash({...a,payload:{a:2,z:'é'}})).not.toBe(await semanticRequestHash(a));
  });
  test('rejects ambiguous paths, unknown fields, undefined and malformed values',async()=>{
    for(const path of ['/api/v2/projects/','/api/v2//projects','/api/v2/%70rojects','/api/v2/./projects','/api/v2/projects?x=1','/api/v2/é','/api/v2/projects#x'])expect(()=>exactPath(path)).toThrow();
    const e=await signV2Envelope(key,intent,{},clock);
    expect(()=>parseV2Envelope({...e,admin:true})).toThrow();
    expect(()=>claimAccountPayload({idempotency_key:'id',expected_version:0,legacy_owner:`ed25519:${publicHex}`,workspace_name:'Main',role:'admin'})).toThrow();
    await expect(signV2Envelope(key,intent,{hidden:undefined})).rejects.toThrow();
    await expect(verifyV2Envelope(e,{...intent,method:'POST'},clock.timestamp+301)).rejects.toThrow();
    await expect(verifyV2Envelope(e,{...intent,method:'POST'},clock.timestamp-31)).rejects.toThrow();
  });
  test('possession message is distinct from authorization and binds operation/version',async()=>{
    const message=keyPossessionMessage('acct_test','new_key',publicHex,'local','keys.add','op',2);
    expect(new TextDecoder().decode(message)).toBe('permahub-key-possession-v2\n{"account_id":"acct_test","action":"keys.add","environment":"local","expected_version":2,"idempotency_key":"op","key_id":"new_key","public_key":"d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"}\n');
    const signature=hex(new Uint8Array(await crypto.subtle.sign('Ed25519',await privateKey(key.private_key),bytes(message))));
    expect(signature).toHaveLength(128);
    expect(encoder.encode('permahub-v1').length).not.toBe(message.length);
  });
});
