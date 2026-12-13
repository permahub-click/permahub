import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
if (!process.argv.includes('--allow-beta-write')) throw new Error('This test creates an isolated account and uploads synthetic data to beta. Pass --allow-beta-write explicitly.');
const root=resolve(import.meta.dir,'..');
const resumed=process.env.PERMAHUB_BETA_RESUME === '1';
const directory=resumed ? (await readFile('/tmp/permahub-beta-free-e2e-directory','utf8')).trim() : await mkdtemp('/tmp/permahub-beta-free-e2e-');
await writeFile('/tmp/permahub-beta-free-e2e-directory',directory);
const api='https://permahub-api-beta.hackonteam.workers.dev';
const env={...process.env,HOME:directory,PERMAHUB_API_URL:api,PERMAHUB_ENVIRONMENT:'sandbox',PERMAHUB_KEY_PASSPHRASE:'ephemeral beta integration fixture only',PERMAHUB_CLI_BIN:`${root}/packages/cli/dist/permahub`,GIT_EXEC_PATH:`${root}/target/release`,PATH:`${root}/target/release:${process.env.PATH}`,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'};
delete env.PERMAHUB_IRYS_CONFIG;delete env.PERMAHUB_KEY_FILE;
async function run(args:string[],cwd=directory) {
  const child=Bun.spawn(args,{cwd,env,stdin:'ignore',stdout:'pipe',stderr:'pipe'});
  const [code,out,err]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
  if(code)throw new Error(`${args.slice(0,3).join(' ')} failed: ${err}`);
  return out.trim();
}
const binary=`${root}/packages/cli/dist/permahub`;
async function cli(args:string[],payload?:unknown) {
  const path=`${directory}/input-${crypto.randomUUID()}.json`;
  if(payload)await writeFile(path,JSON.stringify(payload),{mode:0o600});
  return JSON.parse(await run([binary,...args,'--environment','sandbox',...(payload?['--input',path]:[])]));
}
const fields=(version:number)=>({expected_version:version,idempotency_key:crypto.randomUUID()});
let row:any, bucket:any;
if (resumed) {row=JSON.parse(await readFile(`${directory}/pending-evidence.json`,'utf8'));bucket={resource_id:row.bucket_id};}
else {
const owner=await run([binary,'init']);
const claim=await cli(['account','claim'],{...fields(0),legacy_owner:owner,workspace_name:'Free beta verification'});
const project=await cli(['project','create'],{...fields(1),workspace_id:claim.resource_id,slug:'free-verification',kind:'bucket'});
bucket=await cli(['bucket','create'],{...fields(1),project_id:project.resource_id,name:'zero-funded-push-clone'});
const listing=await cli(['bucket','list']);row=listing.items.find((r:any)=>r.id===bucket.resource_id);assert(row?.clone_url);
}
const identityPublic=JSON.parse(await readFile(`${directory}/.permahub/key.json`,'utf8')).public_key;
const bindingId=createHash('sha256').update(`${api}\nsandbox\n${identityPublic}`).digest('hex').slice(0,32);
await writeFile(`${directory}/.permahub/account-${bindingId}.json`,JSON.stringify({api,environment:'sandbox',account_id:`acct_${identityPublic}`,key_id:`key_${identityPublic}`,public_key:identityPublic}),{mode:0o600});
const publicKey=JSON.parse(await readFile(`${directory}/.permahub/upload-key.json`,'utf8')).public_key;
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const bytes=Buffer.from(publicKey,'hex');let number=BigInt(`0x${publicKey}`),address='';while(number){address=alphabet[Number(number%58n)]+address;number/=58n;}for(const byte of bytes){if(byte)break;address='1'+address;}
async function balance(){const r=await fetch(`https://devnet.irys.xyz/account/balance/solana?address=${address}`);assert(r.ok);return (await r.json() as any).balance;}
const before=await balance();assert.equal(String(before),'0');
const repo=`${directory}/source`;if(!resumed){await mkdir(repo);await run(['git','init','-b','main'],repo);}
const content=resumed?await readFile(`${repo}/large.bin`):randomBytes(270_005), boundary=resumed?await readFile(`${repo}/boundary.bin`):randomBytes(95_001);
if(!resumed){
await writeFile(`${repo}/large.bin`,content);await writeFile(`${repo}/boundary.bin`,boundary);await writeFile(`${repo}/README.md`,'Permahub Free beta: push -> clone, zero-funded signer.\n');
await run(['git','add','.'],repo);await run(['git','-c','user.name=Permahub Beta Test','-c','user.email=beta-test@example.invalid','commit','-m','Verify free chunked push and clone'],repo);
}
const head=await run(['git','rev-parse','HEAD'],repo);if(!resumed)await run(['git','remote','add','origin',row.clone_url],repo);
console.log(JSON.stringify({phase:'push',clone_url:row.clone_url,bucket_id:bucket.resource_id,head,upload_balance_before:before}));
await writeFile(`${directory}/pending-evidence.json`,JSON.stringify({clone_url:row.clone_url,bucket_id:bucket.resource_id,head,upload_address:address,before}));
await run(['git','push','-u','origin','main'],repo);
await run(['git','clone',row.clone_url,'clone']);
const cloned=`${directory}/clone`;assert.equal(await run(['git','rev-parse','HEAD'],cloned),head);
assert.deepEqual(await readFile(`${cloned}/large.bin`),content);assert.deepEqual(await readFile(`${cloned}/boundary.bin`),boundary);
assert.equal(await run(['git','status','--porcelain'],cloned),'');await run(['git','fsck','--full'],cloned);
const after=await balance();assert.equal(String(after),'0');
const evidence={status:'passed',api,clone_url:row.clone_url,bucket_id:bucket.resource_id,commit:head,files:{'large.bin':{bytes:content.length,sha256:createHash('sha256').update(content).digest('hex')},'boundary.bin':{bytes:boundary.length,sha256:createHash('sha256').update(boundary).digest('hex')}},upload_balance_before:before,upload_balance_after:after,funding_transactions:0,paid_fallback:false,working_tree:'clean',git_fsck:'passed'};
await writeFile(`${directory}/evidence.json`,JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence));
