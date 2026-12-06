import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { privateKey, fromBase64, hex, type KeyFile } from '@permahub/shared';
import { signV2Envelope, queryPayload } from '@permahub/shared/contracts/v2';

async function key(seed:string):Promise<KeyFile>{const private_key=seed.repeat(32),jwk=await crypto.subtle.exportKey('jwk',await privateKey(private_key));return {version:1,algorithm:'ed25519',private_key,public_key:hex(fromBase64(jwk.x!))};}
async function request(k:KeyFile,path:string,action:string,payload:Record<string,unknown>){const envelope=await signV2Envelope(k,{path,action,environment:'local',account_id:`acct_${k.public_key}`,key_id:`key_${k.public_key}`},payload);return SELF.fetch(`https://api.permahub.click${path}`,{method:'POST',body:JSON.stringify(envelope)});}
async function claim(k:KeyFile){expect((await request(k,'/api/v2/accounts/claim','accounts.claim',{idempotency_key:'claim',expected_version:0,legacy_owner:`ed25519:${k.public_key}`,workspace_name:'Main'})).status).toBe(201);}
async function policy(k:KeyFile,meter:string,window:string){await env.CONTROL_DB.prepare('INSERT INTO meter_policies VALUES(?,?,?,?,?,?,?,?)').bind(`acct_${k.public_key}`,meter,window,'STORAGE_CREDIT',1,100,'test',1).run();}
async function page(k:KeyFile,payload:Record<string,unknown>={}){const response=await request(k,'/api/v2/usage/query','usage.query',payload);expect(response.status,await response.clone().text()).toBe(200);return response.json() as Promise<{items:{meter:string;window:string}[];next_cursor:string|null;policy_status:string}>;}
describe('account usage composite pagination',()=>{
  it('honors limits and visits every same-meter window exactly once with a contract-valid cursor',async()=>{
    const k=await key('51');await claim(k);
    const positions=[['bytes','2026-01'],['bytes','2026-02'],['bytes','2026-03'],['compute','daily'],['計測'.repeat(80),'window_with-delimiters']];
    for(const [meter,window] of [...positions].reverse())await policy(k,meter!,window!);
    const seen:string[][]=[];let cursor:string|undefined;
    do{
      const result=await page(k,{limit:1,...(cursor?{cursor}:{})});
      expect(result.items).toHaveLength(1);expect(result.policy_status).toBe('configured_records');
      expect(result.items[0]).not.toHaveProperty('cursor_position');
      seen.push(...result.items.map(item=>[item.meter,item.window]));
      if(result.next_cursor)expect(()=>queryPayload({cursor:result.next_cursor,limit:1})).not.toThrow();
      cursor=result.next_cursor??undefined;
    }while(cursor&&seen.length<10);
    expect(seen).toEqual(positions);expect(cursor).toBeUndefined();
    const first=await page(k,{limit:3});expect(first.items).toHaveLength(3);expect(first.next_cursor).toBeTruthy();
    const last=await page(k,{limit:3,cursor:first.next_cursor});expect(last.items).toHaveLength(2);expect(last.next_cursor).toBeNull();
  });
  it('rejects malformed, unknown, cross-account and deleted cursor anchors',async()=>{
    const k=await key('52'),other=await key('53');await claim(k);await claim(other);
    await policy(k,'bytes','a');await policy(k,'bytes','b');
    const first=await page(k,{limit:1});
    for(const cursor of ['bytes','usage1_0','usage1_01','usage1_ffffffffffffffff','usage1_7fffffffffffffff'])expect((await request(k,'/api/v2/usage/query','usage.query',{cursor})).status).toBe(400);
    expect((await request(other,'/api/v2/usage/query','usage.query',{cursor:first.next_cursor})).status).toBe(400);
    await env.CONTROL_DB.prepare('DELETE FROM meter_policies WHERE account_id=? AND window=?').bind(`acct_${k.public_key}`,'a').run();
    expect((await request(k,'/api/v2/usage/query','usage.query',{cursor:first.next_cursor})).status).toBe(400);
    expect((await page(other)).policy_status).toBe('POLICY_UNCONFIGURED');
    expect((await page(other)).next_cursor).toBeNull();
  });
});
