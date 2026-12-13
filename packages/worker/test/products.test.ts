import { observePage, backlog } from '../src/modules/control-plane/scheduler';
import { env, fetchMock, createExecutionContext, waitOnExecutionContext, runInDurableObject } from 'cloudflare:test';
import { Hono } from 'hono';
import { describe,it,expect,vi } from 'vitest';
import { cloudAlias,privateKey,fromBase64,hex,sha256,canonicalize,signEnvelope,type KeyFile } from '@permahub/shared';
import { parseCommandResult,signV2Envelope,type CommandResult } from '@permahub/shared/contracts/v2';
import { createProductsRouter,createNativeDevnetReadbackPort,createRuntimeProductPorts,recordTrustedWorkloadObservation,expireProductWorkloads,type ProductPorts,type ProductPortsFactory,type TrustedObservationPort } from '../src/modules/products';
import { v2Router } from '../src/modules/control-plane/router';
import { ControlError,authenticateRequest,executeDomainCommand } from '../src/modules/control-plane/commands';
import { dispatchForgeBackupEvent } from '../src/modules/products/forge-backup';
import { claimOutbox } from '../src/modules/control-plane/delivery';
import { pollExpiredWorkloads, type ConsumerEnv } from '../src/modules/control-plane/consumers';
import { configureBucketGit } from '../src/modules/products/domain';
import { resolveSiteByHost } from '../src/modules/products/serving';
import worker from '../src/index';
import type { Env } from '../src/core';
const runtime={...env,CONTROL_ENVIRONMENT:'local' as const} as Env & {CONTROL_DB:D1Database};
const db=runtime.CONTROL_DB;
const makeApp=(ports:ProductPorts|ProductPortsFactory={})=>new Hono<{Bindings:Env}>().route('/api/v2',createProductsRouter(ports)).route('/api/v2',v2Router);
type App=ReturnType<typeof makeApp>;
async function key(seed='31'):Promise<KeyFile>{const private_key=seed.repeat(32),jwk=await crypto.subtle.exportKey('jwk',await privateKey(private_key));return{version:1,algorithm:'ed25519',private_key,public_key:hex(fromBase64(jwk.x!))};}
const acct=(k:KeyFile)=>`acct_${k.public_key}`;
async function post(app:App,k:KeyFile,path:string,action:string,payload:Record<string,unknown>){const e=await signV2Envelope(k,{path:`/api/v2${path}`,action,environment:'local',account_id:acct(k),key_id:`key_${k.public_key}`},payload);return app.request(`https://api.permahub.click${e.path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(e)},runtime);}
const fields=(expected_version:number)=>({expected_version,idempotency_key:crypto.randomUUID()});
async function result(response:Response,status=201):Promise<CommandResult>{expect(response.status,await response.clone().text()).toBe(status);return response.json() as Promise<CommandResult>;}
async function setup(kind:'bucket'|'sites'|'fullstack'|'appforge',app=makeApp(),seed='31'){
 const k=await key(seed),claim=await result(await post(app,k,'/accounts/claim','accounts.claim',{...fields(0),legacy_owner:`ed25519:${k.public_key}`,workspace_name:'Test'}));
 const project=await result(await post(app,k,'/projects','projects.create',{...fields(1),workspace_id:claim.resource_id,slug:'test',kind}));
 const path={bucket:'/bucket',sites:'/sites',fullstack:'/services',appforge:'/appforge/apps'}[kind],action={bucket:'bucket.create',sites:'sites.create',fullstack:'services.create',appforge:'appforge.apps.create'}[kind];
 const resource=await result(await post(app,k,path,action,{...fields(1),project_id:project.resource_id,name:'Test resource'}));return{k,app,id:resource.resource_id,project:project.resource_id};
}
async function query(app:App,k:KeyFile,path:string,action:string,payload:Record<string,unknown>={}){const r=await post(app,k,path,action,payload);expect(r.status,await r.clone().text()).toBe(200);return r.json() as Promise<{items:Record<string,any>[];next_cursor:string|null}>;}
const spec={cpu_millis:1,memory_mib:2,ephemeral_disk_mib:3,replicas:1,port:8080,platform:'linux/amd64'};
const image=`registry.example/test/app@sha256:${'a'.repeat(64)}`;
const content={path:'index.html',locator:'fixture_html',sha256:'b'.repeat(64),size:10};
async function count(table:string){return(await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{n:number}>())!.n;}
// All ports in these tests are deliberately local fixtures. They never contact a
// provider, publish bytes, execute an image or assert production verification.
function fixturePorts(options:{badDigest?:boolean;missingLocator?:string}={}):ProductPorts{return{
 verifyGeneration:async input=>{
  if(input.contents.some(c=>c.locator===options.missingLocator))throw new ControlError('INTEGRITY_MISMATCH',422,'Fixture content unavailable');
  const h=await sha256(new TextEncoder().encode(canonicalize(input.contents)));expect(h).toBe(input.manifestSha256);
  return{manifestSha256:options.badDigest?'0'.repeat(64):h,evidenceRef:'fixture-storage-evidence',verifiedAt:Math.floor(Date.now()/1000)};
 },
 verifyForge:async input=>({manifestSha256:await sha256(new TextEncoder().encode(canonicalize(input.manifest))),evidenceRef:'fixture-reference-evidence',verifiedAt:Math.floor(Date.now()/1000)}),
 admitPreview:async(ctx,intent)=>({network:'akash-sandbox',chainId:'isolated-fixture-chain',policyVersion:'fixture-policy-1',artifactEvidenceRef:'fixture-oci-pull-evidence',guards:[{name:'fixture-policy',predicate:"EXISTS(SELECT 1 FROM meter_policies WHERE account_id=? AND meter='preview' AND window='sandbox' AND version=1 AND approved_by='test-fixture')",values:[ctx.envelope.account_id],code:'POLICY_UNCONFIGURED',status:503,message:'Fixture policy absent'}],reservations:[{meter:'preview',window:'sandbox',amount:1,creditKind:'COMPUTE_CREDIT',expiresAt:intent.expiresAt},{meter:'preview_escrow_uakt',window:new Date().toISOString().slice(0,7),amount:1,creditKind:'COMPUTE_CREDIT',expiresAt:intent.expiresAt}]}),
};}
async function setupActiveSite(app: App, seed: string) {
 const site = await setup('sites', app, seed);
 const generation = await result(await post(app, site.k, `/sites/${site.id}/generations`, 'sites.generations.create', {
  ...fields(1), network: 'irys-devnet', contents: [content],
 }));
 await result(await post(app, site.k, `/generations/${generation.resource_id}/verify`, 'generations.verify', fields(1)));
 const release = await result(await post(app, site.k, `/sites/${site.id}/releases`, 'sites.releases.create', {
  ...fields(2), label: 'v1', generation_id: generation.resource_id,
 }));
 await result(await post(app, site.k, `/sites/${site.id}/activate`, 'sites.activate', {
  ...fields(0), branch: 'main', release_id: release.resource_id,
 }));
 return site;
}
async function policy(k:KeyFile){await db.prepare("INSERT INTO meter_policies VALUES(?,'preview','sandbox','COMPUTE_CREDIT',1,10,'test-fixture',1)").bind(acct(k)).run();await db.prepare("INSERT INTO meter_policies VALUES(?,'preview_escrow_uakt',?,'COMPUTE_CREDIT',1,10000000,'test-fixture',1)").bind(acct(k),new Date().toISOString().slice(0,7)).run();}

describe('four products actual D1 persistence',()=>{
 it('enforces the free-v1 workspace and product-kind caps with numeric 429 responses', async () => {
  const app = makeApp(), f = await setup('sites', app, '4f');
  let projectVersion = 2; // setup creates the first Site and advances its project once.
  for (let i = 2; i <= 5; i++) {
   const response = await post(app, f.k, '/sites', 'sites.create', {
    ...fields(projectVersion), project_id: f.project, name: 'Site ' + i,
   });
   await result(response);
   projectVersion++;
  }
  const overSite = await post(app, f.k, '/sites', 'sites.create', {
   ...fields(projectVersion), project_id: f.project, name: 'Site 6',
  });
  expect(overSite.status).toBe(429);
  expect(await overSite.json()).toMatchObject({ error: { code: 'QUOTA_EXCEEDED', message: 'Free-v1 site per workspace quota exceeded (limit 5).' } });
  expect(await db.prepare('SELECT COUNT(*) AS n FROM product_resources WHERE project_id=? AND kind=?').bind(f.project, 'site').first()).toMatchObject({ n: 5 });
 });
 it('counts workspace buckets at creation and rolls back Git metadata, versions and commands at the quota boundary', async () => {
  const f = await setup('bucket');
  for(let i=1;i<20;i++) await result(await post(f.app,f.k,'/bucket','bucket.create',{...fields(i+1),project_id:f.project,name:`bucket-${i}`}));
  const before = await count('commands');
  const response = await post(f.app,f.k,'/bucket','bucket.create',{...fields(21),project_id:f.project,name:'over-limit'});
  expect(response.status).toBe(429);
  expect(await count('bucket_git')).toBe(20);
  expect(await count('commands')).toBe(before);
  expect(await db.prepare('SELECT version FROM projects WHERE id=?').bind(f.project).first()).toEqual({version:21});
 });
 it('N7 explicitly rejects unbind for a channel without an assigned hostname', async () => {
  const app = makeApp(fixturePorts()), site = await setupActiveSite(app, '4d');
  const before = await count('commands');
  const response = await post(app, site.k, `/sites/${site.id}/bindings/main/unbind`, 'sites.bindings.unbind', fields(1));
  expect(response.status).toBe(409);
  expect(await response.text()).toContain('Site channel has no assigned hostname');
  expect(await count('commands')).toBe(before);
  expect(await db.prepare("SELECT fqdn,version FROM site_channels WHERE site_id=? AND branch='main'").bind(site.id).first()).toEqual({ fqdn: null, version: 1 });
 });
 it('N3 records the released hostname on rebind and replays its exact result', async () => {
  const app = makeApp(fixturePorts()), site = await setupActiveSite(app, '4d');
  const bind = (fqdn: string, version: number, payload = { ...fields(version), fqdn }) => post(app, site.k, `/sites/${site.id}/bindings`, 'sites.bindings.create', payload);
  const first = await result(await bind('before.permahub.click', 1));
  expect(first.released_fqdn).toBeUndefined();
  const payload = { ...fields(2), fqdn: 'after.permahub.click' };
  const rebound = await result(await bind(payload.fqdn, 2, payload));
  expect(rebound.released_fqdn).toBe('before.permahub.click');
  const audit = await db.prepare('SELECT redacted_detail FROM audit_events WHERE operation_id=?').bind(rebound.operation_id).first<{ redacted_detail: string }>();
  expect(JSON.parse(audit!.redacted_detail)).toEqual({ released_fqdn: 'before.permahub.click' });
  expect(await result(await bind(payload.fqdn, 2, payload))).toEqual(rebound);
 });
 it('N2 records healthy repo previews after a conflicting preview', async () => {
  const app = makeApp(fixturePorts()), site = await setupActiveSite(app, '4d');
  await result(await post(app, site.k, `/sites/${site.id}/bindings`, 'sites.bindings.create', { ...fields(1), fqdn: 'blocked-example.permahub.click' }));
  const catalog = env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1'));
  const response = await catalog.fetch(new Request('https://catalog/repo-record', { method: 'POST', body: JSON.stringify({ owner: `ed25519:${site.k.public_key}`, repo: 'example', branches: ['blocked', 'healthy'] }) }));
  expect(response.status, await response.text()).toBe(200);
  const read = await catalog.fetch(new Request('https://catalog/domain-record', { method: 'POST', body: JSON.stringify({ fqdn: 'healthy-example.permahub.click' }) }));
  expect(await read.json()).toMatchObject({ repo: 'example', branch: 'healthy' });
 });
 it('N1 checks the direct hostname when a cloud alias cannot be represented', async () => {
  const fqdn = `${'a'.repeat(63)}.bernie`;
  expect(() => cloudAlias(fqdn)).toThrow();
  const app = makeApp(fixturePorts()), site = await setupActiveSite(app, '4d');
  await runInDurableObject(env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1')), async (instance) => {
   const check = (instance as unknown as { assertSiteHostnameVacant(name: string): Promise<void> }).assertSiteHostnameVacant.bind(instance);
   await expect(check(fqdn)).resolves.toBeUndefined();
   await db.prepare("UPDATE site_channels SET fqdn=? WHERE site_id=? AND branch='main'").bind(fqdn, site.id).run();
   await expect(check(fqdn)).rejects.toMatchObject({ status: 409 });
  });
 });
 it('serves active site generations by hostname, rolls back, and ignores unverified generations',async()=>{
  const nativeGateway='https://site-assets.fixture';fetchMock.activate();fetchMock.disableNetConnect();
  const host=`site-${crypto.randomUUID().slice(0,8)}.permahub.click`,app=makeApp(fixturePorts()),f=await setup('sites',app,'4c');
  const siteRuntime={...env,CONTROL_ENVIRONMENT:'local' as const,IRYS_DEVNET_GATEWAY:nativeGateway} as Env;
  const request=async(url=`https://${host}/`)=>{
   const ctx=createExecutionContext(),response=await worker.fetch(new Request(url),siteRuntime,ctx);
   await waitOnExecutionContext(ctx);
   return response;
  };
  const publish=async(locator:string,label:string,resourceVersion:number)=>{
   const body=`<h1>${label}</h1>`,bytes=new TextEncoder().encode(body),content={path:'index.html',locator,sha256:await sha256(bytes),size:bytes.length};
   fetchMock.get(nativeGateway).intercept({path:`/${locator}`}).reply(200,body).persist();
   const generation=await result(await post(app,f.k,`/sites/${f.id}/generations`,'sites.generations.create',{...fields(resourceVersion),network:'irys-devnet',contents:[content]}));
   await result(await post(app,f.k,`/generations/${generation.resource_id}/verify`,'generations.verify',fields(1)));
   const release=await result(await post(app,f.k,`/sites/${f.id}/releases`,'sites.releases.create',{...fields(resourceVersion+1),label,generation_id:generation.resource_id}));
   return{release:release.resource_id,generation:generation.resource_id,body};
  };
  const first=await publish('A'.repeat(43),'v1',1);
  await result(await post(app,f.k,`/sites/${f.id}/activate`,'sites.activate',{...fields(0),branch:'main',release_id:first.release}));
  await db.prepare('UPDATE site_channels SET fqdn=? WHERE site_id=? AND branch=?').bind(host,f.id,'main').run();
  const egressWindow=new Date().toISOString().slice(0,7);
  const egressBefore=(await db.prepare('SELECT used_bytes FROM quota_usage_account WHERE account_id=? AND window=?').bind(acct(f.k),egressWindow).first<{used_bytes:number}>())?.used_bytes??0;
  const initial=await request();expect(await initial.text()).toBe(first.body);expect(initial.headers.get('Content-Security-Policy')).toBeNull();
  expect(await db.prepare('SELECT used_bytes FROM quota_usage_account WHERE account_id=? AND window=?').bind(acct(f.k),egressWindow).first())
   .toMatchObject({used_bytes:egressBefore+new TextEncoder().encode(first.body).length});
  const resolverURL=`https://${host}/api/v1/flashns/resolve/${host}/`;
  const resolver=await request(resolverURL);
  expect(await resolver.text()).toBe(first.body);expect(resolver.headers.get('Content-Security-Policy')).toBe('sandbox allow-scripts; worker-src \'none\'');
  const cachedResolver=await request(resolverURL);
  expect(await cachedResolver.text()).toBe(first.body);expect(cachedResolver.headers.get('Content-Security-Policy')).toBe('sandbox allow-scripts; worker-src \'none\'');

  const second=await publish('B'.repeat(43),'v2',3);
  await result(await post(app,f.k,`/sites/${f.id}/activate`,'sites.activate',{...fields(1),branch:'main',release_id:second.release}));
  expect(await(await request()).text()).toBe(second.body);

  await result(await post(app,f.k,`/sites/${f.id}/rollback`,'sites.rollback',{...fields(2),branch:'main',release_id:first.release}));
  expect(await(await request()).text()).toBe(first.body);
  const pending=await post(app,f.k,`/sites/${f.id}/generations`,'sites.generations.create',{...fields(5),network:'irys-devnet',contents:[{path:'index.html',locator:'C'.repeat(43),sha256:'c'.repeat(64),size:7}]});
  expect(pending.status).toBe(201);
  expect((await db.prepare('SELECT state FROM product_generations WHERE id=?').bind((await pending.json() as CommandResult).resource_id).first<{state:string}>())?.state).toBe('preparing');
  expect(await(await request()).text()).toBe(first.body);

  await db.prepare('UPDATE site_channels SET fqdn=? WHERE site_id=? AND branch=?').bind('permahub.click',f.id,'main').run();
  expect(await resolveSiteByHost(runtime,'permahub.click')).toBeNull();
  const apex=await request('https://permahub.click/');
  expect(apex.status).toBe(200);
  expect(await apex.text()).not.toBe(first.body);
  expect(apex.headers.get('Content-Security-Policy')).toBeNull();
  for(const reserved of ['www.permahub.click','api.permahub.click','dashboard.permahub.click']){
   await db.prepare('UPDATE site_channels SET fqdn=? WHERE site_id=? AND branch=?').bind(reserved,f.id,'main').run();
   expect(await resolveSiteByHost(runtime,reserved)).toBeNull();
  }
  await db.prepare('UPDATE site_channels SET fqdn=? WHERE site_id=? AND branch=?').bind(host,f.id,'main').run();
  const month=new Date().toISOString().slice(0,7),accountLimit=10737418240,globalLimit=107374182400;
  await db.prepare('INSERT OR REPLACE INTO quota_usage_account(account_id,window,used_bytes,updated_at) VALUES(?,?,?,?)').bind(acct(f.k),month,accountLimit-1,Math.floor(Date.now()/1000)).run();
  const accountCapped=await request();expect(accountCapped.status).toBe(429);expect(await accountCapped.text()).toContain(String(accountLimit));
  await db.prepare('UPDATE quota_usage_account SET used_bytes=0 WHERE account_id=? AND window=?').bind(acct(f.k),month).run();
  await db.prepare('INSERT OR REPLACE INTO quota_usage_global(window,used_bytes,updated_at) VALUES(?,?,?)').bind(month,globalLimit-1,Math.floor(Date.now()/1000)).run();
  const globalCapped=await request();expect(globalCapped.status).toBe(429);expect(await globalCapped.text()).toContain(String(globalLimit));
 });
 it('binds assigned site hostnames with legacy collision checks, channel CAS, rollback and unbind',async()=>{
  const nativeGateway='https://site-bindings.fixture';fetchMock.activate();fetchMock.disableNetConnect();
  const app=makeApp(fixturePorts()),site=await setup('sites',app,'4d'),other=await setup('sites',app,'4e');
  const siteRuntime={...env,CONTROL_ENVIRONMENT:'local' as const,IRYS_DEVNET_GATEWAY:nativeGateway} as Env;
  const host=`binding-${crypto.randomUUID().slice(0,8)}.permahub.click`,legacyHost=`legacy-${crypto.randomUUID().slice(0,8)}.permahub.click`;
  const request=async()=>worker.fetch(new Request(`https://${host}/`),siteRuntime,createExecutionContext());
  const publish=async(locator:string,label:string,resourceVersion:number)=>{
   const body=`<h1>${label}</h1>`,bytes=new TextEncoder().encode(body),asset={path:'index.html',locator,sha256:await sha256(bytes),size:bytes.length};
   fetchMock.get(nativeGateway).intercept({path:`/${locator}`}).reply(200,body).persist();
   const generation=await result(await post(app,site.k,`/sites/${site.id}/generations`,'sites.generations.create',{...fields(resourceVersion),network:'irys-devnet',contents:[asset]}));
   await result(await post(app,site.k,`/generations/${generation.resource_id}/verify`,'generations.verify',fields(1)));
   const release=await result(await post(app,site.k,`/sites/${site.id}/releases`,'sites.releases.create',{...fields(resourceVersion+1),label,generation_id:generation.resource_id}));
   return{release:release.resource_id,body};
  };
  const first=await publish('D'.repeat(43),'v1',1);
  await result(await post(app,site.k,`/sites/${site.id}/activate`,'sites.activate',{...fields(0),branch:'main',release_id:first.release}));

  for(const fqdn of ['permahub.click','www.permahub.click','api.permahub.click','dashboard.permahub.click','outside.example','nested.site.permahub.click']){
   expect((await post(app,site.k,`/sites/${site.id}/bindings`,'sites.bindings.create',{...fields(1),fqdn})).status).toBe(400);
  }
  await runInDurableObject(env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1')),async(_instance,state)=>{
   const record={fqdn:legacyHost,owner:`ed25519:${'9'.repeat(64)}`,ttl:86400,mode:'permanent',expires_at:null,manifest_tx_id:'M'.repeat(43)};
   state.storage.sql.exec('INSERT INTO domains VALUES(?,?,?,?)',legacyHost,record.owner,JSON.stringify(record),null);
  });
  const collision=await post(app,site.k,`/sites/${site.id}/bindings`,'sites.bindings.create',{...fields(1),fqdn:legacyHost});
  expect(collision.status).toBe(409);
  expect(await db.prepare("SELECT fqdn,route_state,version FROM site_channels WHERE site_id=? AND branch='main'").bind(site.id).first()).toMatchObject({fqdn:null,route_state:'active',version:1});
   expect((await post(app,other.k,`/sites/${site.id}/bindings`,'sites.bindings.create',{...fields(1),fqdn:host})).status).toBe(404);

   await result(await post(app,site.k,`/sites/${site.id}/bindings`,'sites.bindings.create',{...fields(1),fqdn:host}));
   const served=await request();expect(served.status).toBe(200);expect(await served.text()).toBe(first.body);
   expect((await post(app,site.k,`/sites/${site.id}/bindings`,'sites.bindings.create',{...fields(1),fqdn:`stale-${crypto.randomUUID().slice(0,8)}.permahub.click`})).status).toBe(409);
   expect(await(await request()).text()).toBe(first.body);

  const second=await publish('E'.repeat(43),'v2',3);
  await result(await post(app,site.k,`/sites/${site.id}/activate`,'sites.activate',{...fields(2),branch:'main',release_id:second.release}));
  expect(await db.prepare("SELECT fqdn,route_state,version FROM site_channels WHERE site_id=? AND branch='main'").bind(site.id).first()).toMatchObject({fqdn:host,route_state:'active',version:3});
  await result(await post(app,site.k,`/sites/${site.id}/rollback`,'sites.rollback',{...fields(3),branch:'main',release_id:first.release}));
  expect(await(await request()).text()).toBe(first.body);

  await result(await post(app,site.k,`/sites/${site.id}/bindings/main/unbind`,'sites.bindings.unbind',fields(4)));
  const inactive=await db.prepare("SELECT fqdn,route_state,version FROM site_channels WHERE site_id=? AND branch='main'").bind(site.id).first();
  expect(inactive).toMatchObject({fqdn:null,route_state:'inactive',version:5});
  expect((await request()).status).toBe(404);
 });
 it.each(['active', 'inactive'])('releases a hostname held by a channel in %s state so another site can bind it', async (routeState) => {
  const app = makeApp(fixturePorts());
  const first = await setupActiveSite(app, '4d');
  const second = await setupActiveSite(app, '4e');

  const fqdn = 'reusable.permahub.click';
  const bind = (site: typeof first) =>
   post(app, site.k, `/sites/${site.id}/bindings`, 'sites.bindings.create', { ...fields(1), fqdn });
  await result(await bind(first));
  if (routeState === 'inactive') {
   // Simulate an unbind performed by R3 before it cleared the hostname.
   await db.prepare("UPDATE site_channels SET route_state='inactive',version=version+1 WHERE site_id=? AND branch='main'")
    .bind(first.id).run();
  }
  expect((await bind(second)).status).toBe(409);

  const expectedVersion = routeState === 'inactive' ? 3 : 2;
  const unbindPayload = fields(expectedVersion);
  const unbind = () => post(app, first.k, `/sites/${first.id}/bindings/main/unbind`, 'sites.bindings.unbind', unbindPayload);
  const released = parseCommandResult(await result(await unbind()));
  expect(released).toMatchObject({ released_fqdn: fqdn, resource_version: expectedVersion + 1 });
  const audit = await db.prepare('SELECT redacted_detail FROM audit_events WHERE operation_id=?')
   .bind(released.operation_id).first<{ redacted_detail: string }>();
  expect(JSON.parse(audit!.redacted_detail)).toEqual({ released_fqdn: fqdn });

  await result(await bind(second));
  expect(await db.prepare("SELECT site_id,route_state FROM site_channels WHERE fqdn=?").bind(fqdn).first())
   .toEqual({ site_id: second.id, route_state: 'active' });
  expect(await result(await unbind())).toEqual(released);
 });
 it('rejects legacy writes to v2 hostname slots and preserves legacy reads', async () => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  const manifestId = 'M'.repeat(43);
  fetchMock.get('https://turbo-gateway.com').intercept({ path: `/${manifestId}` }).reply(200, JSON.stringify({
   manifest: 'irys/paths', version: '0.1.0', index: { path: 'index.html' },
   paths: { 'index.html': { id: 'A'.repeat(43), chunked: false } },
  })).persist();
  fetchMock.get('https://1.1.1.1').intercept({ path: '/dns-query?name=bernie.&type=NS' }).reply(200, JSON.stringify({
   Status: 3, AD: true, Authority: [{ name: '.', type: 6 }],
  }));

  const app = makeApp(fixturePorts());
  const site = await setupActiveSite(app, '4d');
  const legacyOwner = await key('4e');
  const legacyPath = '/api/v1/flashns';
  const legacyURL = `https://api.permahub.click${legacyPath}`;
  const register = async (fqdn: string) => {
   const envelope = await signEnvelope(legacyOwner, 'flashns', legacyPath, {
    fqdn, mode: 'permanent', manifest_tx_id: manifestId,
   });
   return worker.fetch(new Request(legacyURL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envelope),
   }), runtime, createExecutionContext());
  };
  const readLegacy = async () => {
   const response = await worker.fetch(new Request(`${legacyURL}/ed25519:${legacyOwner.public_key}`), runtime, createExecutionContext());
   expect(response.status).toBe(200);
   return response.json();
  };
  const bind = async (fqdn: string, version: number) =>
   result(await post(app, site.k, `/sites/${site.id}/bindings`, 'sites.bindings.create', { ...fields(version), fqdn }));

  expect((await register('existing-legacy.permahub.click')).status).toBe(200);
  const legacyBefore = await readLegacy();
  expect(legacyBefore).toMatchObject({ domains: [{ fqdn: 'existing-legacy.permahub.click' }] });

  const assertConflict = async (fqdn: string) => {
   const response = await register(fqdn);
   expect(response.status, await response.clone().text()).toBe(409);
   expect(await response.json()).toEqual({ error: 'Hostname or cloud alias is already assigned to a site' });
  };
  await bind('reserved-by-site.permahub.click', 1);
  await assertConflict('RESERVED-BY-SITE.PERMAHUB.CLICK');
  const customName = 'alias-by-site.bernie';
  await bind(cloudAlias(customName), 2);
  await assertConflict(customName);
  expect(await readLegacy()).toEqual(legacyBefore);

  // Inject a failed D1 read without destroying the fixture schema.
  await runInDurableObject(env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1')), async (instance) => {
   const bindings = (instance as unknown as { env: Env }).env;
   const original = bindings.CONTROL_DB!;
   const realSession = original.withSession.bind(original);
   bindings.CONTROL_DB = new Proxy(original, { get(target, property) {
    if (property === 'withSession') return (...args: Parameters<typeof realSession>) => {
     const session = realSession(...args);
     return new Proxy(session, { get(sessionTarget, key) {
      if (key === 'prepare') return (sql: string) => {
       if (sql.includes('FROM site_channels')) throw new Error('injected hostname read failure');
       return sessionTarget.prepare(sql);
      };
      const value = Reflect.get(sessionTarget, key);
      return typeof value === 'function' ? value.bind(sessionTarget) : value;
     } });
    };
    const value = Reflect.get(target, property);
    return typeof value === 'function' ? value.bind(target) : value;
   } });
   try {
    const unavailable = await register('lookup-error.permahub.click');
    expect(unavailable.status, await unavailable.clone().text()).toBe(503);
    expect(await unavailable.json()).toEqual({ error: 'Unable to check site hostname availability' });
   } finally { bindings.CONTROL_DB = original; }
  });
  expect(await count('site_channels')).toBe(1);
  expect(await readLegacy()).toEqual(legacyBefore);
 });
 it('creates real Free metadata in every domain; strict fields and tenant filters',async()=>{
  const app=makeApp();
  for(const [kind,seed,path,action] of [['bucket','31','/bucket/query','bucket.query'],['sites','32','/sites/query','sites.query'],['fullstack','33','/services/query','services.query'],['appforge','34','/appforge/apps/query','appforge.apps.query']] as const){const f=await setup(kind,app,seed);const rows=await query(app,f.k,path,action);expect(rows.items).toHaveLength(1);expect(rows.items[0]!.id).toBe(f.id);}
  const k=await key('31');const r=await post(app,k,'/bucket','bucket.create',{...fields(0),project_id:'missing',name:'oops',verified:true});expect(r.status).toBe(400);
  expect(await count('product_resources')).toBe(4);expect(await count('commands')).toBe(12);expect(await count('audit_events')).toBe(12);expect(await count('outbox')).toBe(12);expect(await count('reservations')).toBe(0);
 });
 it('guards ownership, CAS and idempotency in the transaction; concurrent repo creates commit one',async()=>{
  const f=await setup('bucket'),other=await setup('bucket',f.app,'35'),p={...fields(1),visibility:'private',default_branch:'main'};
  expect((await post(f.app,other.k,`/bucket/${f.id}/git/configure`,'bucket.git.configure',p)).status).toBe(404);
  const responses=await Promise.all([post(f.app,f.k,`/bucket/${f.id}/git/configure`,'bucket.git.configure',p),post(f.app,f.k,`/bucket/${f.id}/git/configure`,'bucket.git.configure',{...p,idempotency_key:'other-command',default_branch:'develop'})]);expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
  const winner=responses.find(r=>r.status===201)!;const original=await winner.json();const winningPayload=responses[0]!.status===201?p:{...p,idempotency_key:'other-command',default_branch:'develop'};
  expect(await(await post(f.app,f.k,`/bucket/${f.id}/git/configure`,'bucket.git.configure',winningPayload)).json()).toEqual(original);
  expect((await post(f.app,f.k,`/bucket/${f.id}/git/configure`,'bucket.git.configure',{...winningPayload,default_branch:'different'})).status).toBe(409);
  expect(await count('bucket_git')).toBe(2);expect((await query(f.app,other.k,'/bucket/git/query','bucket.git.query',{resource_id:f.id})).items).toEqual([]);
  const before=await count('commands'),e=await signV2Envelope(f.k,{path:`/api/v2/bucket/${f.id}/git/configure`,action:'bucket.git.configure',environment:'local',account_id:acct(f.k),key_id:`key_${f.k.public_key}`},{...fields(2),visibility:'private',default_branch:'main'}),ctx=await authenticateRequest(runtime,e,e.path,e.action);
  await db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(acct(f.k)).run();await expect(configureBucketGit(ctx,f.id)).rejects.toMatchObject({code:'FORBIDDEN'});expect(await count('commands')).toBe(before);
 });
 it('requires trusted evidence, freezes complete generations, preserves active bytes on failed renewal',async()=>{
  const f=await setup('bucket'),g=await result(await post(f.app,f.k,`/bucket/${f.id}/generations`,'bucket.generations.create',{...fields(1),network:'irys-devnet',contents:[content]}));
  const verifyPath=`/generations/${g.resource_id}/verify`;
  expect((await post(f.app,f.k,verifyPath,'generations.verify',{...fields(1),verified:true})).status).toBe(400);
  expect((await post(f.app,f.k,verifyPath,'generations.verify',fields(1))).status).toBe(503);
  expect((await post(makeApp(fixturePorts({badDigest:true})),f.k,verifyPath,'generations.verify',fields(1))).status).toBe(422);
  const trusted=makeApp(fixturePorts());await result(await post(trusted,f.k,verifyPath,'generations.verify',fields(1)));
  await result(await post(trusted,f.k,`/bucket/${f.id}/activate`,'bucket.activate',{...fields(0),generation_id:g.resource_id}));
  await expect(db.prepare("UPDATE product_generation_contents SET locator='tampered' WHERE generation_id=?").bind(g.resource_id).run()).rejects.toThrow();
  await expect(db.prepare("UPDATE product_generations SET manifest_sha256='bad' WHERE id=?").bind(g.resource_id).run()).rejects.toThrow();
  const bad=await result(await post(trusted,f.k,`/bucket/${f.id}/generations`,'bucket.generations.create',{...fields(2),network:'irys-devnet',predecessor_id:g.resource_id,contents:[{...content,locator:'missing'}]}));
  expect((await post(makeApp(fixturePorts({missingLocator:'missing'})),f.k,`/generations/${bad.resource_id}/verify`,'generations.verify',fields(1))).status).toBe(422);
  const bucket=(await query(trusted,f.k,'/bucket/query','bucket.query')).items[0]!;expect(bucket.active_generation_id).toBe(g.resource_id);
  const history=(await query(trusted,f.k,'/generations/query','generations.query',{resource_id:f.id})).items;expect(history).toHaveLength(2);expect(history.find(r=>r.id===g.resource_id)!.cycle_due_at-history.find(r=>r.id===g.resource_id)!.verified_at).toBe(56*86400);
 });
 it('publishes immutable site releases and CAS activations/rollback with fresh content evidence',async()=>{
  const app=makeApp(fixturePorts()),f=await setup('sites',app),releases:string[]=[];
  expect((await post(app,f.k,`/sites/${f.id}/generations`,'sites.generations.create',{...fields(1),network:'irys-devnet',contents:[{...content,path:'a.js'}]})).status).toBe(400);
  for(let i=0;i<2;i++){const g=await result(await post(app,f.k,`/sites/${f.id}/generations`,'sites.generations.create',{...fields(1+i*2),network:'irys-devnet',contents:[{...content,locator:`fixture_${i}`}]}));
   await result(await post(app,f.k,`/generations/${g.resource_id}/verify`,'generations.verify',fields(1)));
   const r=await result(await post(app,f.k,`/sites/${f.id}/releases`,'sites.releases.create',{...fields(2+i*2),label:`v${i}`,generation_id:g.resource_id}));releases.push(r.resource_id);
   await result(await post(app,f.k,`/sites/${f.id}/activate`,'sites.activate',{...fields(i),branch:'main',release_id:r.resource_id}));
  }
  expect((await post(app,f.k,`/sites/${f.id}/rollback`,'sites.rollback',{...fields(1),branch:'main',release_id:releases[0]})).status).toBe(409);
  const before=await count('site_activation_history');expect((await post(makeApp(fixturePorts({missingLocator:'fixture_0'})),f.k,`/sites/${f.id}/rollback`,'sites.rollback',{...fields(2),branch:'main',release_id:releases[0]})).status).toBe(422);expect(await count('site_activation_history')).toBe(before);
  await result(await post(app,f.k,`/sites/${f.id}/rollback`,'sites.rollback',{...fields(2),branch:'main',release_id:releases[0]}));
  const channels=(await query(app,f.k,'/sites/channels/query','sites.channels.query',{resource_id:f.id})).items;expect(channels[0]!.active_release_id).toBe(releases[0]);expect(channels[0]!.version).toBe(3);
  await expect(db.prepare("UPDATE site_releases SET label='rewritten' WHERE id=?").bind(releases[0]).run()).rejects.toThrow();expect(await count('site_activation_history')).toBe(3);
 });
 it('persists digest-pinned Fullstack metadata, unknown observations, clear policy and provider errors',async()=>{
  const f=await setup('fullstack');
  expect((await post(f.app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(1),label:'bad',image:'registry.example/test:latest',spec})).status).toBe(400);
  const release=await result(await post(f.app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(1),label:'v1',image,spec})),p={...fields(2),release_id:release.resource_id,network:'akash-sandbox',expires_at:Math.floor(Date.now()/1000)+600};
  const denied=await post(f.app,f.k,`/services/${f.id}/preview`,'services.preview',p);expect(denied.status).toBe(503);expect(await denied.json()).toMatchObject({error:{code:'POLICY_UNCONFIGURED'}});
  await policy(f.k);const unavailable=await post(f.app,f.k,`/services/${f.id}/preview`,'services.preview',p);expect(await unavailable.json()).toMatchObject({error:{code:'DEPENDENCY_UNAVAILABLE'}});
  expect((await post(f.app,f.k,`/services/${f.id}/preview`,'services.preview',{...p,network:'akash-mainnet'})).status).toBe(400);
  const workload=await result(await post(f.app,f.k,`/services/${f.id}/workloads`,'workloads.create',p));
  const rows=(await query(f.app,f.k,'/workloads/query','workloads.query')).items;expect(rows[0]).toMatchObject({id:workload.resource_id,desired_state:'stopped',observed_state_known:false,observation_status:'unknown',runtime_state:null});
  expect(await count('reservations')).toBe(0);await expect(db.prepare("UPDATE service_releases SET image='mutable' WHERE id=?").bind(release.resource_id).run()).rejects.toThrow();
  const clock=vi.spyOn(Date,'now').mockReturnValue((p.expires_at+1)*1000);
  try{expect(await(await post(f.app,f.k,`/services/${f.id}/workloads`,'workloads.create',p)).json()).toEqual(workload);}finally{clock.mockRestore();}
 });
 it('admits fixture-bounded Preview with reservations/outbox; stop retains independent observation',async()=>{
  const app=makeApp(fixturePorts()),f=await setup('fullstack',app);await policy(f.k);
  const release=await result(await post(app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(1),label:'v1',image,spec})),expiry=Math.floor(Date.now()/1000)+600;
  const workload=await result(await post(app,f.k,`/services/${f.id}/preview`,'services.preview',{...fields(2),release_id:release.resource_id,network:'akash-sandbox',expires_at:expiry}),202);
  expect(await count('reservations')).toBe(2);expect(await count('reconcile_jobs')).toBe(1);
  // Authenticated adapter receipt persistence belongs to delivery; fixture seeds
  // an old observation to prove stop never manufactures confirmed closure.
  await db.prepare("INSERT INTO product_workload_observations VALUES(?,1,'isolated-fixture-chain','deployment','provider','lease','confirmed','active','ready','https://fixture.invalid',1,?,'fixture-observation')").bind(workload.resource_id,Math.floor(Date.now()/1000)).run();
  await db.prepare('UPDATE meter_policies SET approved_by=NULL WHERE account_id=?').bind(acct(f.k)).run();
  await result(await post(app,f.k,`/workloads/${workload.resource_id}/stop`,'workloads.stop',{...fields(1),reason:'user'}),202);
  const w=(await query(app,f.k,'/workloads/query','workloads.query')).items[0]!;expect(w).toMatchObject({desired_state:'stopped',desired_generation:2,observed_generation:1,lease_state:'active',observation_status:'previous-generation'});
  expect(await count('reservations')).toBe(2);expect((await db.prepare('SELECT reserved FROM usage_counters').first<{reserved:number}>())!.reserved).toBe(1);
  const update=await post(app,f.k,`/workloads/${workload.resource_id}/update`,'workloads.update',{...fields(2),release_id:release.resource_id,network:'akash-sandbox',expires_at:expiry});expect(update.status).toBe(409);
 });
 it('updates pinned releases and renews only with explicit new admission while version conflicts roll back reservations',async()=>{
  const app=makeApp(fixturePorts()),f=await setup('fullstack',app);await policy(f.k);
  const r1=await result(await post(app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(1),label:'v1',image,spec})),r2=await result(await post(app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(2),label:'v2',image:image.replace('a'.repeat(64),'c'.repeat(64)),spec})),expiry=Math.floor(Date.now()/1000)+600;
  const workload=await result(await post(app,f.k,`/services/${f.id}/preview`,'services.preview',{...fields(3),release_id:r1.resource_id,network:'akash-sandbox',expires_at:expiry}),202);
  const payload={...fields(1),release_id:r2.resource_id,network:'akash-sandbox',expires_at:expiry};
  expect((await post(app,f.k,`/workloads/${workload.resource_id}/update`,'workloads.update',{...payload,expires_at:expiry+10})).status).toBe(400);
  await result(await post(app,f.k,`/workloads/${workload.resource_id}/update`,'workloads.update',payload),202);
  expect((await post(app,f.k,`/workloads/${workload.resource_id}/update`,'workloads.update',{...payload,idempotency_key:'stale-update'})).status).toBe(409);expect(await count('reservations')).toBe(4);
  await result(await post(app,f.k,`/workloads/${workload.resource_id}/renew`,'workloads.renew',{...fields(2),release_id:r2.resource_id,network:'akash-sandbox',expires_at:expiry+100}),202);
  const row=(await query(app,f.k,'/workloads/query','workloads.query')).items[0]!;expect(row).toMatchObject({desired_release_id:r2.resource_id,desired_generation:3,expires_at:expiry+100,version:3,observation_status:'unknown'});expect(await count('reservations')).toBe(6);
 });
 it('enforces the monthly 5 AKT escrow ceiling before admitting a preview',async()=>{
  const base=fixturePorts(),ports={...base,admitPreview:async(ctx:Parameters<NonNullable<ProductPorts['admitPreview']>>[0],intent:Parameters<NonNullable<ProductPorts['admitPreview']>>[1])=>{
   const admitted=await base.admitPreview!(ctx,intent);
   return {...admitted,reservations:admitted.reservations.map(r=>r.meter==='preview_escrow_uakt'?{...r,amount:5000001}:r)};
  }};
  const app=makeApp(ports),f=await setup('fullstack',app);await policy(f.k);
  const release=await result(await post(app,f.k,'/services/'+f.id+'/releases','services.releases.create',{...fields(1),label:'v1',image,spec}));
  const response=await post(app,f.k,'/services/'+f.id+'/preview','services.preview',{...fields(2),release_id:release.resource_id,network:'akash-sandbox',expires_at:Math.floor(Date.now()/1000)+600});
  expect(response.status).toBe(429);expect(await response.json()).toMatchObject({error:{code:'QUOTA_EXCEEDED',message:'Free-v1 monthly preview escrow quota exceeded (limit 5000000 uAKT / 5 AKT).'}});
  expect(await count('reservations')).toBe(0);expect(await count('product_workloads')).toBe(0);
 });
 it('rejects Mainnet even from a mistaken trusted admission port before any transaction side effect',async()=>{
  const f=await setup('fullstack'),ports=fixturePorts();await policy(f.k);
  const app=makeApp({...ports,admitPreview:async(ctx,intent)=>({...await ports.admitPreview!(ctx,intent),chainId:'akashnet-3'})});
  const release=await result(await post(app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(1),label:'v1',image,spec})),before=await count('commands');
  const response=await post(app,f.k,`/services/${f.id}/preview`,'services.preview',{...fields(2),release_id:release.resource_id,network:'akash-sandbox',expires_at:Math.floor(Date.now()/1000)+60});expect(response.status).toBe(403);expect(await response.json()).toMatchObject({error:{code:'NETWORK_DISABLED'}});expect(await count('commands')).toBe(before);expect(await count('product_workloads')).toBe(0);expect(await count('reservations')).toBe(0);
 });
 it('keeps AppForge drafts CAS, immutable typed release snapshots, and rejects independent media/bytes',async()=>{
  const f=await setup('appforge'),manifest={schema_version:1,artifacts:[{kind:'oci-image',path:'runtime',image,sha256:'a'.repeat(64),size:20}]},metadata={name:'Application',description:'First snapshot'};
  expect((await post(f.app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(0),metadata,manifest,media:'base64'})).status).toBe(400);
  expect((await post(f.app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(0),metadata,manifest:{...manifest,artifacts:[{...manifest.artifacts[0],bytes:'secret'}]}})).status).toBe(400);
  await result(await post(f.app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(0),metadata,manifest}));
  const release=await result(await post(f.app,f.k,`/appforge/apps/${f.id}/releases`,'appforge.releases.create',{...fields(1),label:'v1',draft_version:1}));
  const concurrent=await Promise.all([post(f.app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(1),metadata:{name:'Changed'},manifest}),post(f.app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(1),metadata:{name:'Other edit'},manifest})]);expect(concurrent.map(r=>r.status).sort()).toEqual([201,409]);
  const snapshot=(await query(f.app,f.k,'/appforge/releases/query','appforge.releases.query',{resource_id:f.id})).items[0]!;expect(snapshot.metadata.description).toBe('First snapshot');expect(snapshot.verification_scope).toBeNull();
  const badVerify=await post(f.app,f.k,`/appforge/releases/${release.resource_id}/verify`,'appforge.releases.verify',fields(1));expect(await badVerify.json()).toMatchObject({error:{code:'DEPENDENCY_UNAVAILABLE'}});
  await result(await post(makeApp(fixturePorts()),f.k,`/appforge/releases/${release.resource_id}/verify`,'appforge.releases.verify',fields(1)));
  expect((await query(f.app,f.k,'/appforge/releases/query','appforge.releases.query')).items[0]!.verification_scope).toBe('referenced-bytes');
  await expect(db.prepare("UPDATE forge_releases SET manifest_json='{}' WHERE id=?").bind(release.resource_id).run()).rejects.toThrow();
 });
 it.each(['removed','viewer','claim race','replayed'] as const)('PH-APP-001/002 checks the backup actor at publication and returns current replay state (%s)',async(scenario)=>{
   const effects:string[]=[];
   const ports:ProductPorts={...fixturePorts(),backupReservationSeconds:3600,backupForge:async input=>{
     effects.push(input.mode);
     return {network:'irys-devnet',locator:'f'.repeat(43),contentSha256:input.contentSha256,size:new TextEncoder().encode(input.document).length,evidenceRef:'fixture-readback',verifiedAt:Math.floor(Date.now()/1000)};
   }};
   const app=makeApp(ports),f=await setup('appforge',app),member=await key('35');
   await result(await post(app,member,'/accounts/claim','accounts.claim',{...fields(0),legacy_owner:`ed25519:${member.public_key}`,workspace_name:'Member'}));
   await db.prepare("INSERT INTO access_members SELECT 'workspace',workspace_id,?,'collaborator',1,1,NULL FROM projects WHERE id=?").bind(acct(member),f.project).run();
   await result(await post(app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(0),metadata:{name:'Snapshot'},manifest:{schema_version:1,artifacts:[{kind:'oci-image',path:'runtime',image,sha256:'a'.repeat(64),size:20}]}}));
   const release=await result(await post(app,f.k,`/appforge/apps/${f.id}/releases`,'appforge.releases.create',{...fields(1),label:'v1',draft_version:1}));
   await db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,1000000,'fixture',1)").bind(acct(f.k)).run();
   const path=`/appforge/releases/${release.resource_id}/backup`,payload=fields(1);
   const submit=()=>post(app,member,path,'appforge.backup',payload);
   const admitted=await result(await submit(),202);
   const event=(await claimOutbox(db.withSession('first-primary'),'test-backup',60,100)).find(e=>e.command_id===admitted.operation_id)!;
   const dispatch=()=>dispatchForgeBackupEvent(db.withSession('first-primary'),event,ports);
   if(scenario==='replayed') {
     await dispatch();
     expect(await db.prepare("SELECT json_extract(result,'$.status') AS status FROM commands WHERE id=?").bind(admitted.operation_id).first('status')).toBe('succeeded');
     // Earlier deployments persisted the status column but retained the admission response.
     await db.prepare('UPDATE commands SET result=? WHERE id=?').bind(JSON.stringify(admitted),admitted.operation_id).run();
     const replies=await Promise.all([submit(),submit()]);
     for(const response of replies)expect(await result(response)).toEqual({...admitted,status:'succeeded'});
     expect(effects).toEqual(['publish']);
     expect(await count('forge_backups')).toBe(1);
     expect(await count('usage_receipts')).toBe(1);
     return;
   }
   if(scenario==='claim race') {
     // Inject removal after preflight and before the claim statement executes.
     const session=db.withSession('first-primary');
     const racing=new Proxy(session,{get(target,prop){
       if(prop!=='prepare')return Reflect.get(target,prop);
       return (sql:string)=>{
         const st=target.prepare(sql);
         if(!sql.startsWith('UPDATE forge_backup_jobs SET phase='))return st;
         return {bind:(...values:unknown[])=>({first:async()=>{
           await db.prepare("UPDATE access_members SET removed_at=unixepoch() WHERE role='collaborator' AND account_id=?").bind(acct(member)).run();
           return st.bind(...values).first();
         }})};
       };
     }});
     await expect(dispatchForgeBackupEvent(racing,event,ports)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
     expect(effects).toEqual([]);
     expect(await db.prepare('SELECT phase FROM forge_backup_jobs').first('phase')).toBe('prepared');
     return;
   }
   await db.prepare(`UPDATE access_members SET ${scenario==='removed'?'removed_at=unixepoch()':"role='viewer'"} WHERE account_id=? AND role='collaborator'`).bind(acct(member)).run();
   await expect(dispatch()).rejects.toMatchObject({code:'FORBIDDEN'});
   expect(effects).toEqual([]);
   expect(await count('forge_backups')).toBe(0);
   expect(await db.prepare('SELECT phase FROM forge_backup_jobs').first('phase')).toBe('prepared');
 });
 it('backs up only verified AppForge metadata and references through a scoped Devnet fixture port',async()=>{
  const calls:unknown[]=[];
  const ports:ProductPorts={...fixturePorts(), backupReservationSeconds:3600, backupForge:async input=>{
   calls.push(input);expect(input.network).toBe('irys-devnet');expect(input.scope).toBe('metadata-manifest-references');
   const document=JSON.parse(input.document);expect(document.metadata.name).toBe('Scoped app');expect(document.manifest.artifacts[0].kind).toBe('oci-image');
   return {network:'irys-devnet',locator:'f'.repeat(43),contentSha256:await sha256(new TextEncoder().encode(input.document)),size:new TextEncoder().encode(input.document).length,evidenceRef:'fixture-receipt-readback',verifiedAt:Math.floor(Date.now()/1000)};
  }};
  const app=makeApp(ports),f=await setup('appforge',app);
  await result(await post(app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(0),metadata:{name:'Scoped app'},manifest:{schema_version:1,artifacts:[{kind:'oci-image',path:'runtime',image,sha256:'a'.repeat(64),size:20}]}}));
  const release=await result(await post(app,f.k,`/appforge/apps/${f.id}/releases`,'appforge.releases.create',{...fields(1),label:'v1',draft_version:1}));
  await db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,1000000,'test-fixture',?)").bind(acct(f.k),Math.floor(Date.now()/1000)).run();
  const path='/appforge/releases/'+release.resource_id+'/backup',payload=fields(1);
  await db.prepare("UPDATE meter_policies SET limit_amount=1 WHERE account_id=? AND meter='storage_bytes'").bind(acct(f.k)).run();
  expect((await post(app,f.k,path,'appforge.backup',fields(1))).status).toBe(429);
  expect(calls).toHaveLength(0);expect(await count('forge_backup_jobs')).toBe(0);
  await db.prepare("UPDATE meter_policies SET limit_amount=1000000 WHERE account_id=? AND meter='storage_bytes'").bind(acct(f.k)).run();
  const backup=await result(await post(app,f.k,path,'appforge.backup',payload),202);
  expect(await result(await post(app,f.k,path,'appforge.backup',payload),202)).toEqual(backup);expect(calls).toHaveLength(0);
  const claimed=(await claimOutbox(db.withSession('first-primary'),'forge-fixture',60,100)).find(e=>e.command_id===backup.operation_id)!;
  // Lost receipt leaves the attempt durable; retry can only reconcile it.
  await expect(dispatchForgeBackupEvent(db.withSession('first-primary'),claimed,{...ports,backupForge:async input=>{calls.push(input);return null;}})).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
  expect(await db.prepare('SELECT phase FROM forge_backup_jobs WHERE command_id=?').bind(backup.operation_id).first()).toEqual({phase:'attempted'});
  await dispatchForgeBackupEvent(db.withSession('first-primary'),claimed,ports);expect(calls).toHaveLength(2);
  expect(calls.map(input=>(input as {mode:string}).mode)).toEqual(['publish','reconcile']);
  expect(await db.prepare('SELECT scope,network,locator FROM forge_backups WHERE release_id=?').bind(release.resource_id).first()).toEqual({scope:'metadata-manifest-references',network:'irys-devnet',locator:'f'.repeat(43)});
  const bad:ProductPorts={...ports,backupForge:async()=>({network:'mainnet' as never,locator:'f'.repeat(43),contentSha256:'0'.repeat(64),size:1,evidenceRef:'forged',verifiedAt:Math.floor(Date.now()/1000)})};
  const second=await result(await post(app,f.k,path,'appforge.backup',fields(1)),202);
  const rejected=(await claimOutbox(db.withSession('first-primary'),'bad-forge-fixture',60,100)).find(e=>e.command_id===second.operation_id)!;
  await expect(dispatchForgeBackupEvent(db.withSession('first-primary'),rejected,bad)).rejects.toMatchObject({code:'INTEGRITY_MISMATCH'});
  const third=await result(await post(app,f.k,path,'appforge.backup',fields(1)),202);
  const racing=(await claimOutbox(db.withSession('first-primary'),'race-forge-fixture',60,100)).find(e=>e.command_id===third.operation_id)!;
  const real=db.withSession('first-primary');
  const fenced=new Proxy(real,{get(target,property){
   if(property!=='prepare')return Reflect.get(target,property);
   return (sql:string)=>{
    const wrap=(statement:D1PreparedStatement):D1PreparedStatement=>new Proxy(statement,{get(st,key){
     if(key==='bind')return (...values:unknown[])=>wrap(st.bind(...values));
     if(key==='first' && sql.startsWith('UPDATE forge_backup_jobs SET phase='))return async()=>{await db.prepare("UPDATE meter_policies SET approved_by=NULL WHERE account_id=? AND meter='storage_bytes'").bind(acct(f.k)).run();return st.first();};
     const value=Reflect.get(st,key);return typeof value==='function'?value.bind(st):value;
    }});return wrap(target.prepare(sql));
   };
  }});
  await expect(dispatchForgeBackupEvent(fenced,racing,ports)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
  expect(calls).toHaveLength(2);
 });
 it('links AppForge exact immutable OCI digest to normal Fullstack Preview in one command transaction',async()=>{
  const app=makeApp(fixturePorts()),f=await setup('appforge',app),workspace=await db.prepare('SELECT workspace_id FROM projects WHERE id=?').bind(f.project).first<{workspace_id:string}>();
  const project=await result(await post(app,f.k,'/projects','projects.create',{...fields(2),workspace_id:workspace!.workspace_id,slug:'compute',kind:'fullstack'})),service=await result(await post(app,f.k,'/services','services.create',{...fields(1),project_id:project.resource_id,name:'Preview'}));
  await result(await post(app,f.k,`/appforge/apps/${f.id}/drafts`,'appforge.drafts.save',{...fields(0),metadata:{name:'App'},manifest:{schema_version:1,artifacts:[{kind:'oci-image',path:'runtime',image,sha256:'a'.repeat(64),size:20}]}}));
  const release=await result(await post(app,f.k,`/appforge/apps/${f.id}/releases`,'appforge.releases.create',{...fields(1),label:'v1',draft_version:1}));await policy(f.k);
  const payload={...fields(1),artifact_path:'runtime',service_id:service.resource_id,spec,network:'akash-sandbox',expires_at:Math.floor(Date.now()/1000)+600};
   const deployed=await result(await post(app,f.k,`/appforge/releases/${release.resource_id}/deploy-preview`,'appforge.preview.deploy',payload),202);
   expect(await(await post(app,f.k,`/appforge/releases/${release.resource_id}/deploy-preview`,'appforge.preview.deploy',payload)).json()).toEqual(deployed);
  const links=(await query(app,f.k,'/appforge/links/query','appforge.links.query',{resource_id:release.resource_id})).items;expect(links).toHaveLength(1);expect(links[0]!.workload_id).toBe(deployed.resource_id);
  const sr=(await query(app,f.k,'/services/releases/query','services.releases.query',{resource_id:service.resource_id})).items[0]!;expect(sr.image).toBe(image);expect(sr.digest).toBe('a'.repeat(64));expect(await count('product_workloads')).toBe(1);expect(await count('reservations')).toBe(2);
 });
 it('returns clear missing policy/provider errors for renewal and backup without changing pointers or reserving',async()=>{
  const f=await setup('bucket'),before=await count('commands');
  const denied=await post(f.app,f.k,`/bucket/${f.id}/renew`,'bucket.renew',fields(1));expect(await denied.json()).toMatchObject({error:{code:'POLICY_UNCONFIGURED'}});
  await db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,10,'test-fixture',1)").bind(acct(f.k)).run();
  const noProvider=await post(f.app,f.k,`/bucket/${f.id}/renew`,'bucket.renew',fields(1));expect(await noProvider.json()).toMatchObject({error:{code:'DEPENDENCY_UNAVAILABLE'}});expect(await count('commands')).toBe(before);expect(await count('reservations')).toBe(0);
 });
 it('paginates signed private queries deterministically and rejects replays and cross-tenant references',async()=>{
  const f=await setup('bucket'),other=await setup('bucket',f.app,'36');
  for(let i=0;i<2;i++)await result(await post(f.app,f.k,'/bucket','bucket.create',{...fields(i+2),project_id:f.project,name:`bucket-${i}`}));
  const first=await query(f.app,f.k,'/bucket/git/query','bucket.git.query',{limit:2});expect(first.items).toHaveLength(2);expect(first.next_cursor).not.toBeNull();
  const second=await query(f.app,f.k,'/bucket/git/query','bucket.git.query',{limit:2,cursor:first.next_cursor});expect(second.items).toHaveLength(1);expect(new Set([...first.items,...second.items].map(r=>r.id)).size).toBe(3);
  expect((await query(f.app,other.k,'/generations/query','generations.query',{resource_id:f.id})).items).toEqual([]);
  const bad=await post(f.app,other.k,`/bucket/${other.id}/generations`,'bucket.generations.create',{...fields(1),network:'irys-devnet',predecessor_id:'not-owned',contents:[content]});expect(bad.status).toBe(404);
  expect((await post(f.app,f.k,'/bucket/git/query','bucket.git.query',{limit:101})).status).toBe(400);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
 });
});

async function nativeFixture(){
 const bytes=[new TextEncoder().encode('first native object'),new TextEncoder().encode('second native object')];
 const contents=await Promise.all(bytes.map(async(data,i)=>({path:i?'nested/asset.js':'index.html',locator:(i?'B':'A').repeat(43),sha256:await sha256(data),size:data.length})));
 return{bytes,contents,input:{accountId:'fixture-account',generationId:'fixture-generation',scope:'site-assets',contents,manifestSha256:await sha256(new TextEncoder().encode(canonicalize(contents)))}};
}
async function runningFixture(app=makeApp(fixturePorts())){
 const f=await setup('fullstack',app);await policy(f.k);const release=await result(await post(app,f.k,`/services/${f.id}/releases`,'services.releases.create',{...fields(1),label:'v1',image,spec})),expiry=Math.floor(Date.now()/1000)+600;
 const workload=await result(await post(app,f.k,`/services/${f.id}/preview`,'services.preview',{...fields(2),release_id:release.resource_id,network:'akash-sandbox',expires_at:expiry}),202);
 return{...f,workload:workload.resource_id,operation:workload.operation_id,expiry,release:release.resource_id};
}
function observationPort(overrides:Record<string,unknown>={},receipt=crypto.randomUUID()):TrustedObservationPort{const observedAt=Math.floor(Date.now()/1000);return{
 source:'fixture-adapter',network:'akash-sandbox',chainId:'isolated-fixture-chain',observe:async target=>({schema_version:1,network:'akash-sandbox',observation_id:receipt,account_id:target.accountId,workload_id:target.workloadId,observed_generation:target.desiredGeneration,chain_id:target.chainId,deployment_id:'fixture-deployment',provider_id:'fixture-provider',lease_id:'fixture-lease',chain_state:'confirmed',lease_state:'active',runtime_state:'ready',endpoint:{url:'https://fixture.invalid',reachable:true},observed_at:observedAt,external_evidence_ref:'fixture-authenticated-adapter-receipt',...overrides}),
};}

describe('native gateway readback and immutable evidence',()=>{
 it('streams every explicit Devnet object and checks exact size and SHA-256 without receipt claims',async()=>{
  const f=await nativeFixture(),calls:string[]=[];
  const fetcher:typeof fetch=async(input,init)=>{calls.push(String(input));expect(init).toMatchObject({method:'GET',redirect:'manual',headers:{'Accept-Encoding':'identity'}});const i=String(input).endsWith('A'.repeat(43))?0:1,data=f.bytes[i]!;return new Response(new ReadableStream({start(c){c.enqueue(data.slice(0,3));c.enqueue(data.slice(3));c.close();}}));};
  const port=createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',fetcher}),verified=await port.verifyGeneration!(f.input);
  expect(calls).toEqual(f.contents.map(c=>`https://trusted-native.invalid/${c.locator}`));expect(verified.readbackSummary).toMatchObject({network:'irys-devnet',backend:'irys',verification_scope:'gateway-content-readback',receipt_verification:'not-performed',required_count:2,verified_count:2,total_bytes:f.contents.reduce((sum,c)=>sum+c.size,0)});expect(verified.evidenceRef).toMatch(/^irys-readback:[a-f0-9]{64}$/);
 });
 it('fails wrong digest, truncation, missing objects and redirects with no second network or fallback',async()=>{
  const f=await nativeFixture();
  for(const [response,code] of [[()=>new Response('wrong bytes'),'INTEGRITY_MISMATCH'],[()=>new Response(null,{status:404}),'DEPENDENCY_UNAVAILABLE'],[()=>new Response(null,{status:302,headers:{Location:'https://arweave.net/anything'}}),'DEPENDENCY_UNAVAILABLE'],[()=>new Response(f.bytes[0],{headers:{'Content-Length':'1'}}),'INTEGRITY_MISMATCH']] as const){
   let calls=0;const port=createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',fetcher:async()=>{calls++;return response();}});
   await expect(port.verifyGeneration!(f.input)).rejects.toMatchObject({code});expect(calls).toBe(1);
  }
  const wrongDigest={...f.input,contents:[{...f.contents[0]!,sha256:'0'.repeat(64)}]};wrongDigest.manifestSha256=await sha256(new TextEncoder().encode(canonicalize(wrongDigest.contents)));
  await expect(createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',fetcher:async()=>new Response(f.bytes[0])}).verifyGeneration!(wrongDigest)).rejects.toMatchObject({code:'INTEGRITY_MISMATCH'});
 });
 it('bounds streaming bytes, preflights total budgets and cancels timed-out reads',async()=>{
  const f=await nativeFixture();let cancelled=0,pulls=0;
  const port=createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',fetcher:async()=>new Response(new ReadableStream({pull(c){pulls++;c.enqueue(new Uint8Array(1024));},cancel(){cancelled++;}}))});
  await expect(port.verifyGeneration!(f.input)).rejects.toMatchObject({code:'INTEGRITY_MISMATCH'});expect(cancelled).toBe(1);expect(pulls).toBeLessThan(5);
  let calls=0;const limited=createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',maxTotalBytes:1,fetcher:async()=>{calls++;return new Response('unused');}});await expect(limited.verifyGeneration!(f.input)).rejects.toMatchObject({code:'PAYLOAD_TOO_LARGE'});expect(calls).toBe(0);
  const timed=createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',timeoutMs:10,fetcher:async()=>new Response(new ReadableStream({cancel(){cancelled++;}}))});await expect(timed.verifyGeneration!(f.input)).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});expect(cancelled).toBe(2);
 });
 it('rejects invalid gateway/network configuration and never resolves locator URLs',async()=>{
  for(const gateway of ['http://trusted.invalid','https://u:p@trusted.invalid','https://trusted.invalid/path','https://trusted.invalid/?network=mainnet','https://turbo-gateway.com','https://arweave.net'])expect(()=>createNativeDevnetReadbackPort({network:'irys-devnet',gateway})).toThrow();
  expect(()=>createNativeDevnetReadbackPort({network:'irys-mainnet' as 'irys-devnet',gateway:'https://trusted-native.invalid'})).toThrow();
  const f=await nativeFixture(),contents=[{...f.contents[0]!,locator:'https://evil.invalid/file'}],input={...f.input,contents,manifestSha256:await sha256(new TextEncoder().encode(canonicalize(contents)))};let calls=0;
  await expect(createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',fetcher:async()=>{calls++;return new Response('unused');}}).verifyGeneration!(input)).rejects.toThrow();expect(calls).toBe(0);
 });
 it('binds per-request env and atomically persists native evidence for Bucket activation and Site rollback',async()=>{
  const native=await nativeFixture(),requested:string[]=[];
  const mocked=vi.spyOn(globalThis,'fetch').mockImplementation(async(input)=>{const url=String(input);requested.push(url);return new Response(native.bytes[url.endsWith('A'.repeat(43))?0:1]);});
  try{
   const app=makeApp(e=>createRuntimeProductPorts({...e,IRYS_DEVNET_GATEWAY:'https://trusted-native.invalid'})),f=await setup('bucket',app);
   const generation=await result(await post(app,f.k,`/bucket/${f.id}/generations`,'bucket.generations.create',{...fields(1),network:'irys-devnet',contents:native.contents}));
   await result(await post(app,f.k,`/generations/${generation.resource_id}/verify`,'generations.verify',fields(1)));
   await result(await post(app,f.k,`/bucket/${f.id}/activate`,'bucket.activate',{...fields(0),generation_id:generation.resource_id}));
   const evidence=(await query(app,f.k,'/evidence/query','evidence.query',{resource_id:f.id})).items;expect(evidence.length).toBeGreaterThan(0);expect(evidence[0]!.summary).toMatchObject({generation_id:generation.resource_id,required_count:2,verified_count:2,receipt_verification:'not-performed'});
   const bucket=(await query(app,f.k,'/bucket/query','bucket.query')).items[0]!;expect(bucket.activation_evidence_ref).toMatch(/^irys-readback:/);
   const evidenceCount=await count('product_readback_evidence'),clock=vi.spyOn(Date,'now').mockReturnValue(Date.now()+2000);
   try{expect((await post(app,f.k,`/bucket/${f.id}/activate`,'bucket.activate',{...fields(0),generation_id:generation.resource_id})).status).toBe(409);}finally{clock.mockRestore();}
   expect(await count('product_readback_evidence')).toBe(evidenceCount);
   const rows=(await query(app,f.k,'/generations/query','generations.query')).items;expect(rows[0]).toMatchObject({verification_scope:'gateway-content-readback',receipt_verification:'not-performed'});
   await expect(db.prepare("UPDATE product_readback_evidence SET gateway='https://rewritten.invalid' WHERE id=?").bind(evidence[0]!.id).run()).rejects.toThrow();await expect(db.prepare('DELETE FROM product_readback_evidence WHERE id=?').bind(evidence[0]!.id).run()).rejects.toThrow();
   const site=await setup('sites',app,'40'),sg=await result(await post(app,site.k,`/sites/${site.id}/generations`,'sites.generations.create',{...fields(1),network:'irys-devnet',contents:native.contents}));
   await result(await post(app,site.k,`/generations/${sg.resource_id}/verify`,'generations.verify',fields(1)));
   const release=await result(await post(app,site.k,`/sites/${site.id}/releases`,'sites.releases.create',{...fields(2),label:'v1',generation_id:sg.resource_id}));
   await result(await post(app,site.k,`/sites/${site.id}/activate`,'sites.activate',{...fields(0),branch:'main',release_id:release.resource_id}));
   await result(await post(app,site.k,`/sites/${site.id}/rollback`,'sites.rollback',{...fields(1),branch:'main',release_id:release.resource_id}));
   const history=(await query(app,site.k,'/sites/history/query','sites.history.query')).items;expect(history).toHaveLength(2);expect(history.every(h=>String(h.evidence_ref).startsWith('irys-readback:'))).toBe(true);
   expect((await query(app,site.k,'/evidence/query','evidence.query',{resource_id:f.id})).items).toEqual([]);expect(requested.every(url=>url.startsWith('https://trusted-native.invalid/'))).toBe(true);
  }finally{mocked.mockRestore();}
 });
 it('keeps failed native verification inactive and rolls back all durable success evidence',async()=>{
  const native=await nativeFixture(),app=makeApp(createNativeDevnetReadbackPort({network:'irys-devnet',gateway:'https://trusted-native.invalid',fetcher:async input=>String(input).endsWith('A'.repeat(43))?new Response(native.bytes[0]):new Response(null,{status:404})})),f=await setup('bucket',app);
  const g=await result(await post(app,f.k,`/bucket/${f.id}/generations`,'bucket.generations.create',{...fields(1),network:'irys-devnet',contents:native.contents})),before=await count('commands');
  const response=await post(app,f.k,`/generations/${g.resource_id}/verify`,'generations.verify',fields(1));expect(response.status).toBe(503);expect(await count('product_readback_evidence')).toBe(0);expect(await count('commands')).toBe(before);expect(await count('product_active_generations')).toBe(0);expect((await query(app,f.k,'/generations/query','generations.query')).items[0]!.state).toBe('preparing');
 });
});

describe('trusted observation persistence and expiry safety',()=>{
 it('runtime adapter records trusted provider evidence in D1 and rejects non-Sandbox sources',async()=>{
  const {recordRuntimeProviderObservation}=await import('../src/modules/products/runtime');
  const f=await runningFixture(),session=db.withSession('first-primary');
  await expect(recordRuntimeProviderObservation(session,acct(f.k),f.workload,{...observationPort(),network:'akash-mainnet'} as never)).rejects.toMatchObject({code:'NETWORK_DISABLED'});
  expect(await count('product_observation_evidence')).toBe(0);
  expect((await recordRuntimeProviderObservation(session,acct(f.k),f.workload,observationPort())).status).toBe('recorded');
  expect(await count('product_observation_evidence')).toBe(1);
  expect(await db.prepare('SELECT workload_id FROM product_workload_observations WHERE workload_id=?').bind(f.workload).first()).toEqual({workload_id:f.workload});
 });
 it('persists authenticated port evidence once, rejects stale/forged callbacks and never edits desired state',async()=>{
  const f=await runningFixture(),session=db.withSession('first-primary'),port=observationPort(),before=await count('outbox');
  const recorded=await recordTrustedWorkloadObservation(session,acct(f.k),f.workload,port);expect(recorded.status).toBe('recorded');expect(await recordTrustedWorkloadObservation(session,acct(f.k),f.workload,port)).toEqual({...recorded,status:'duplicate'});expect(await count('product_observation_evidence')).toBe(1);expect(await count('outbox')).toBe(before+1);
  const rows=(await query(f.app,f.k,'/workloads/query','workloads.query')).items;expect(rows[0]).toMatchObject({desired_state:'running',desired_generation:1,observed_generation:1,lease_state:'active',runtime_state:'ready',evidence_ref:recorded.evidence_ref});
  await expect(recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort({observed_at:Math.floor(Date.now()/1000)-10}))).rejects.toMatchObject({code:'VERSION_CONFLICT'});
  await expect(recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort({account_id:'other-tenant'}))).rejects.toMatchObject({code:'FORBIDDEN'});
  await expect(recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort({chain_id:'akashnet-2'}))).rejects.toMatchObject({code:'NETWORK_DISABLED'});
  for(const chainId of ['akashnet','akashnet-3','AKASHNET-99'])await expect(recordTrustedWorkloadObservation(session,acct(f.k),f.workload,{...observationPort(),chainId})).rejects.toMatchObject({code:'NETWORK_DISABLED'});
  await result(await post(f.app,f.k,`/workloads/${f.workload}/stop`,'workloads.stop',{...fields(1),reason:'user'}),202);
  await expect(recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort({observed_generation:1}))).rejects.toMatchObject({code:'VERSION_CONFLICT'});expect(await count('product_observation_evidence')).toBe(1);
  await expect(db.prepare("UPDATE product_observation_evidence SET payload_json='{}'").run()).rejects.toThrow();expect(await count('reservations')).toBe(2);
 });
 it('orders unknown/closed observations independently and never treats closure as financial settlement',async()=>{
  const f=await runningFixture(),session=db.withSession('first-primary'),at=Math.floor(Date.now()/1000);
  await result(await post(f.app,f.k,`/workloads/${f.workload}/stop`,'workloads.stop',{...fields(1),reason:'user'}),202);
  await recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort({observed_at:at,chain_state:'unknown',lease_state:'unknown',runtime_state:'unknown',endpoint:{url:'https://fixture.invalid',reachable:null}}),at);
  let row=(await query(f.app,f.k,'/workloads/query','workloads.query')).items[0]!;expect(row).toMatchObject({desired_state:'stopped',observed_generation:2,chain_state:'unknown',lease_state:'unknown',runtime_state:'unknown',endpoint_reachable:null});
  await recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort({observed_at:at+1,lease_state:'closed',runtime_state:'stopped',endpoint:{url:'https://fixture.invalid',reachable:false}}),at+1);
  row=(await query(f.app,f.k,'/workloads/query','workloads.query')).items[0]!;expect(row.lease_state).toBe('closed');expect((await db.prepare('SELECT reserved FROM usage_counters').first<{reserved:number}>())!.reserved).toBe(1);expect((await db.prepare('SELECT state FROM reservations').first<{state:string}>())!.state).toBe('held');
  const evidence=(await query(f.app,f.k,'/workloads/observations/query','workloads.observations.query',{resource_id:f.workload})).items;expect(evidence).toHaveLength(2);
 });
 it('expires once under concurrent schedulers after policy/key revocation and preserves unknown external liability',async()=>{
  const f=await runningFixture(),session=db.withSession('first-primary');
  await recordTrustedWorkloadObservation(session,acct(f.k),f.workload,observationPort());
  await db.prepare('UPDATE meter_policies SET approved_by=NULL WHERE account_id=?').bind(acct(f.k)).run();await db.prepare("UPDATE account_keys SET status='revoked' WHERE account_id=?").bind(acct(f.k)).run();
  const before=await count('outbox'),reports=await Promise.all([expireProductWorkloads(session,{now:f.expiry,limit:1}),expireProductWorkloads(db.withSession('first-primary'),{now:f.expiry,limit:1})]);expect(reports.reduce((n,r)=>n+r.stopped,0)).toBe(1);
  const w=await db.prepare('SELECT * FROM product_workloads WHERE id=?').bind(f.workload).first<Record<string,unknown>>();expect(w).toMatchObject({desired_state:'stopped',desired_generation:2,version:2});
  expect(await count('outbox')).toBe(before+1);expect((await db.prepare('SELECT lease_state,runtime_state,observed_generation FROM product_workload_observations').first())).toMatchObject({lease_state:'active',runtime_state:'ready',observed_generation:1});
  expect((await db.prepare('SELECT reserved FROM usage_counters').first<{reserved:number}>())!.reserved).toBe(1);expect((await db.prepare('SELECT status FROM commands WHERE id=?').bind(f.operation).first<{status:string}>())!.status).toBe('cancelled');
  const stop=await db.prepare("SELECT c.id,c.type,o.type AS event_type FROM commands c JOIN outbox o ON o.command_id=c.id WHERE c.type='workloads.expire'").first();expect(stop).toMatchObject({type:'workloads.expire',event_type:'workloads.stop'});
  expect(await expireProductWorkloads(session,{now:f.expiry+100})).toMatchObject({stopped:0});expect((await db.prepare("SELECT count(*) AS n FROM reconcile_jobs WHERE command_id IN(SELECT id FROM commands WHERE type='workloads.expire')").first<{n:number}>())!.n).toBe(1);expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
 });
 it('does not stop a renewed unexpired generation or automatically create replacement workloads',async()=>{
  const f=await runningFixture();await result(await post(f.app,f.k,`/workloads/${f.workload}/renew`,'workloads.renew',{...fields(1),release_id:f.release,network:'akash-sandbox',expires_at:f.expiry+100}),202);
  const report=await expireProductWorkloads(db.withSession('first-primary'),{now:f.expiry});expect(report.stopped).toBe(0);expect(await count('product_workloads')).toBe(1);
  await expireProductWorkloads(db.withSession('first-primary'),{now:f.expiry+100});expect(await count('product_workloads')).toBe(1);expect((await db.prepare('SELECT desired_generation,desired_state FROM product_workloads').first())).toMatchObject({desired_generation:3,desired_state:'stopped'});
 });
 it('expiry consumer emits stop intent for an expired Sandbox workload through D1',async()=>{
  const f=await runningFixture();
  const report=await pollExpiredWorkloads(db.withSession('first-primary'),{} as ConsumerEnv,{now:f.expiry,limit:10});
  expect(report.stopped).toBe(1);
  expect(await db.prepare("SELECT w.desired_state,o.type FROM product_workloads w JOIN outbox o ON o.resource_id=w.id JOIN commands c ON c.id=o.command_id WHERE w.id=? AND c.type='workloads.expire'").bind(f.workload).first())
   .toMatchObject({desired_state:'stopped',type:'workloads.stop'});
 });
 it('fences a stop racing an adapter read, rolling back observation journal/audit/outbox together',async()=>{
  const f=await runningFixture(),base=observationPort(),session=db.withSession('first-primary'),before=await count('audit_events');
  const racing={...base,observe:async(target:Parameters<TrustedObservationPort['observe']>[0])=>{
   await result(await post(f.app,f.k,`/workloads/${f.workload}/stop`,'workloads.stop',{...fields(1),reason:'user'}),202);return base.observe(target);
  }};
  await expect(recordTrustedWorkloadObservation(session,acct(f.k),f.workload,racing)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
  expect(await count('product_observation_evidence')).toBe(0);expect(await count('product_workload_observations')).toBe(0);expect(await count('audit_events')).toBe(before+1);expect((await db.prepare('SELECT desired_generation,desired_state FROM product_workloads').first())).toMatchObject({desired_generation:2,desired_state:'stopped'});
 });
 it('fences renewal after the expiry scan and before its transaction',async()=>{
  const f=await runningFixture(),session=db.withSession('first-primary');let didRenew=false;
  // Interpose only the due-row scan; all writes still execute in actual D1.
  const racing=new Proxy(session,{get(target,property){
   if(property!=='prepare'){const value=Reflect.get(target,property,target);return typeof value==='function'?value.bind(target):value;}
   return(sql:string)=>{
    const statement=target.prepare(sql);if(!sql.startsWith('SELECT * FROM product_workloads WHERE desired_state='))return statement;
    return new Proxy(statement,{get(prepared,key){
     if(key==='bind')return(...values:unknown[])=>{const bound=prepared.bind(...values);return{all:async()=>{
      const rows=await bound.all();if(!didRenew){didRenew=true;await result(await post(f.app,f.k,`/workloads/${f.workload}/renew`,'workloads.renew',{...fields(1),release_id:f.release,network:'akash-sandbox',expires_at:f.expiry+100}),202);}return rows;
     }};};const value=Reflect.get(prepared,key,prepared);return typeof value==='function'?value.bind(prepared):value;
    }});
   };
  }});
  const report=await expireProductWorkloads(racing,{now:f.expiry});expect(report).toMatchObject({stopped:0,raced:1});expect((await db.prepare('SELECT desired_generation,desired_state,version FROM product_workloads').first())).toMatchObject({desired_generation:2,desired_state:'running',version:2});expect((await db.prepare("SELECT count(*) AS n FROM commands WHERE type='workloads.expire'").first<{n:number}>())!.n).toBe(0);expect(await count('reservations')).toBe(4);
 });
});

it('rotates through failed observation pages for three days and preserves every successful receipt', async () => {
  const f = await runningFixture();
  const now = Math.floor(Date.now()/1000);
  await db.prepare('UPDATE product_workloads SET expires_at=? WHERE id=?').bind(now+4*86400,f.workload).run();
  await db.prepare(`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<51)
    INSERT INTO product_workloads(id,account_id,service_id,desired_release_id,desired_state,desired_generation,network,chain_id,expires_at,version,created_at)
    SELECT printf('fixture_%03d',n),account_id,service_id,desired_release_id,'running',1,network,chain_id,
    CASE WHEN n=51 THEN ? ELSE expires_at END,1,created_at FROM product_workloads,ids WHERE id=?`).bind(now,f.workload).run();
  const before = await count('outbox');
  for (let day=0;day<3;day++) {
    const time = now + day*86400;
    const seen:string[]=[];
    const fixture = observationPort({observed_at:time});
    const port: TrustedObservationPort = {...fixture, observe: async target => {
      seen.push(target.workloadId);
      if (target.workloadId!==f.workload) throw new Error('offline');
      return fixture.observe(target);
    }};
    for (const scanned of [25,25,1]) {
      expect(await observePage(db.withSession('first-primary'),port,time)).toMatchObject({scanned,cursor_conflicts:0});
    }
    expect(seen).toHaveLength(51);
    expect(new Set(seen).size).toBe(51);
    expect(seen).not.toContain('fixture_051');
    expect(await count('product_observation_evidence')).toBe(day+1);
    expect(await count('outbox')).toBe(before+day+1);
  }
  expect(await backlog(db.withSession('first-primary'))).toMatchObject({observation_due:51});
});

it('rejects nested repository creation and synthetic names in Git configuration', async () => {
  const f = await setup('bucket');
  expect((await post(f.app,f.k,`/bucket/${f.id}/repos`,'bucket.repos.create',
    {...fields(1),name:'child',visibility:'private',default_branch:'main'})).status).toBe(404);
  expect((await post(f.app,f.k,`/bucket/${f.id}/git/configure`,'bucket.git.configure',
    {...fields(1),name:'child',visibility:'private',default_branch:'main'})).status).toBe(400);
  expect(await count('bucket_git')).toBe(1);
});
