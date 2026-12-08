import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes, createPrivateKey, createPublicKey } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const out = fileURLToPath(new URL('./evidence/', import.meta.url));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const evidence = { capturedAt: new Date().toISOString(), timezone: 'Asia/Saigon', mode: 'Read-only live beta; authenticated scenarios explicitly use intercepted fixture API responses', live: [], fixture: [], console: [] };
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light', timezoneId: 'Asia/Saigon', reducedMotion: 'reduce' });
const page = await context.newPage();
page.on('pageerror', e => evidence.console.push(String(e)));
const landing = 'https://permahub-beta.hackonteam.workers.dev';
const dashboard = 'https://permahub-dashboard-beta.hackonteam.workers.dev';
async function inspect(label) {
  const details = await page.evaluate(() => {
    const rect = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; };
    const css = el => { const s = getComputedStyle(el); return { fontSize: s.fontSize, color: s.color, background: s.backgroundColor, lineHeight: s.lineHeight }; };
    const pick = s => { const el = document.querySelector(s); return el ? { text: el.textContent.trim(), rect: rect(el), ...css(el) } : null; };
    return { url: location.href, title: document.title, viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight, h1: pick('h1'), account: pick('.account-panel'), product: pick('[data-surface]:not([hidden]) [data-product]'), controls: [...document.querySelectorAll('button,input,select,summary,a')].filter(el => el.checkVisibility() && getComputedStyle(el).visibility !== 'hidden').map(el => ({ tag: el.tagName, text: (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 100), disabled: !!el.disabled, ...rect(el), ...css(el) })), smallText: [...document.querySelectorAll('.terminal-caption,.terminal-foot,.route-label,.pillar-meta,.footer-note,.eyebrow')].filter(el => el.checkVisibility()).map(el => ({ text: el.textContent.trim(), ...css(el) })) };
  });
  evidence.live.push({ label, ...details });
  return details;
}
try {
  for (const [label,url] of [['landing-desktop',landing],['dashboard-entry-desktop',dashboard],['overview-desktop',dashboard+'/overview'],['sites-desktop',dashboard+'/sites'],['fullstack-desktop',dashboard+'/fullstack']]) {
    const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    await page.screenshot({ path: out+label+'.png', fullPage: true });
    const result = await inspect(label);
    console.log(JSON.stringify({label,status:response.status(),url:result.url,h1:result.h1?.text,productY:result.product?.rect.y,width:result.documentWidth}));
  }
  await page.goto(dashboard+'/overview', { waitUntil: 'networkidle' });
  await page.locator('#identity-open').click();
  await page.locator('#key-file').setInputFiles({name:'invalid-review-key.json',mimeType:'application/json',buffer:Buffer.from('{"invalid":true}')});
  await page.locator('#key-import-submit').click();
  await page.waitForFunction(() => !document.querySelector('#key-status').textContent.includes('No signing key'));
  evidence.live.push({label:'invalid-key',status:await page.locator('#key-status').innerText(),dialogOpen:await page.locator('#identity-dialog').evaluate(el=>el.open),activeElement:await page.evaluate(()=>document.activeElement.id)});
  await page.screenshot({ path: out+'identity-error-desktop.png', fullPage: false });
  await page.keyboard.press('Escape');
  evidence.live.push({label:'identity-escape-focus',focus:await page.evaluate(()=>document.activeElement.id)});
  await page.setViewportSize({width:320,height:800});
  for (const [label,url] of [['landing-320',landing],['overview-320',dashboard+'/overview'],['sites-320',dashboard+'/sites']]) {
    await page.goto(url,{waitUntil:'networkidle'});
    await page.screenshot({path:out+label+'.png',fullPage:true});
    const result=await inspect(label);
    console.log(JSON.stringify({label,documentWidth:result.documentWidth,productY:result.product?.rect.y,height:result.documentHeight}));
  }
  await page.locator('#navigation-open').click();
  const firstFocus=await page.evaluate(()=>document.activeElement.textContent.trim());
  for(let i=0;i<12;i++) await page.keyboard.press('Tab');
  const contained=await page.evaluate(()=>document.querySelector('#navigation-dialog').contains(document.activeElement));
  await page.keyboard.press('Escape');
  evidence.live.push({label:'mobile-menu-keyboard',firstFocus,tabContained:contained,escapeClosed:await page.locator('#navigation-dialog').evaluate(el=>!el.open),returnedFocus:await page.evaluate(()=>document.activeElement.id)});
  await page.goto(dashboard+'/settings',{waitUntil:'networkidle'});
  await page.locator('#theme-select').selectOption('dark');
  await page.screenshot({path:out+'settings-dark-320.png',fullPage:true});
  await inspect('settings-dark-320');
  await page.setViewportSize({width:1280,height:900});
  await page.goto(dashboard+'/settings',{waitUntil:'networkidle'});
  await page.locator('#theme-select').selectOption('light');
  await page.locator('.sidebar .nav-item[data-route=overview]').click();
  await page.evaluate(()=>document.documentElement.style.fontSize='200%');
  await page.screenshot({path:out+'overview-text-200.png',fullPage:true});
  await inspect('overview-text-200');

  // Fixture-only authenticated rendering. Every API request is intercepted; no account is created.
  const fx=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'light',timezoneId:'Asia/Saigon',reducedMotion:'reduce'});
  const f=await fx.newPage();
  const seed=randomBytes(32), privateKey=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'}), publicKey=createPublicKey(privateKey).export({format:'der',type:'spki'}).subarray(-32).toString('hex');
  const key={version:1,algorithm:'ed25519',private_key:seed.toString('hex'),public_key:publicKey};
  const observed=Math.floor(Date.now()/1000);
  const apiCalls=[];
  await f.route('**/api/**',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    apiCalls.push(path);
    const pageBody=items=>({items,next_cursor:null,observed_at:observed});
    const fullstack={id:'proj_preview',slug:'preview-api',kind:'fullstack',status:'active',version:1};
    const sites={id:'proj_docs',slug:'docs',kind:'sites',status:'active',version:1};
    let json;
    if(path==='/api/v2/identity/query') json={account:{id:'acct_'+publicKey,status:'active',auth_version:1},keys:[],recovery:null};
    else if(path==='/api/v2/workspaces/query') json=pageBody([{id:'ws_demo',name:'Review workspace',version:1}]);
    else if(path==='/api/v2/projects/query') json=pageBody([fullstack,sites]);
    else if(path==='/api/v2/services/query') json=pageBody([{id:'svc_preview',name:'Preview API',version:3}]);
    else if(path==='/api/v2/services/releases/query') json=pageBody([{id:'rel_preview_1',label:'preview-1',version:1,image:'registry.example/demo@sha256:'+'c'.repeat(64),state:'registered'}]);
    else if(path==='/api/v2/workloads/query') json=pageBody([{id:'wl_demo',service_id:'svc_preview',version:2,desired_state:'running',runtime_state:'unknown',observed_state:'unknown',chain_state:'unknown',lease_state:'unknown',network:'akash-sandbox',expires_at:observed+3600}]);
    else if(path==='/api/v2/sites/query') json=pageBody([{id:'site_docs',name:'Documentation',version:4}]);
    else if(path==='/api/v2/generations/query') json=pageBody([{id:'gen_docs_1',version:2,state:'preparing',network:'irys-devnet'}]);
    else if(path==='/api/v2/sites/releases/query') json=pageBody([{id:'release_docs_1',label:'docs-v1',version:1,generation_id:'gen_docs_1',state:'ready'}]);
    else if(path.endsWith('/query')) json=pageBody([]);
    else return route.fulfill({status:409,json:{error:{code:'POLICY_UNCONFIGURED',message:'Compute admission policy not configured.',request_id:'fixture_review_only'}}});
    await route.fulfill({json});
  });
  await f.goto(dashboard+'/overview',{waitUntil:'networkidle'});
  await f.locator('#identity-open').click();
  await f.locator('#key-file').setInputFiles({name:'synthetic-review-only.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(key))});
  await f.locator('#key-import-submit').click();
  await f.locator('#connect-form button').click();
  await f.waitForFunction(()=>document.querySelector('#account-state').textContent.startsWith('Connected'));
  await f.locator('#project-select').selectOption('proj_preview');
  await f.locator('.sidebar [data-route=fullstack]').click();
  await f.waitForFunction(()=>document.querySelector('[data-product=fullstack] [data-product-records]').textContent.includes('Sandbox Monitor'));
  await f.screenshot({path:out+'fixture-fullstack.png',fullPage:true});
  evidence.fixture.push({label:'workload-unknown',monitor:await f.locator('[data-product=fullstack] [data-product-records]').innerText()});
  await f.locator('.sidebar [data-route=sites]').click();
  evidence.fixture.push({label:'project-product-mismatch',selected:await f.locator('#project-select').inputValue(),text:await f.locator('[data-product=sites] [data-product-context]').innerText(),createDisabled:await f.locator('[data-product=sites] [data-product-command=create] button').isDisabled()});
  await f.screenshot({path:out+'fixture-project-mismatch.png',fullPage:true});
  await f.locator('#project-select').selectOption('proj_docs');
  await f.waitForFunction(()=>document.querySelector('[data-product=sites] [data-product-records]').textContent.includes('release_docs_1'));
  await f.screenshot({path:out+'fixture-sites.png',fullPage:true});
  const form=f.locator('[data-product=sites] [data-product-command=generation]');
  await form.locator('..').locator('summary').click();
  await form.locator('textarea').fill('invalid JSON');
  await form.locator('button').click();
  await f.waitForFunction(()=>document.querySelector('[data-product=sites] [data-product-feedback]').textContent.includes('valid JSON'));
  evidence.fixture.push({label:'json-validation',activeElement:await f.evaluate(()=>({tag:document.activeElement.tagName,text:document.activeElement.textContent})),error:await f.locator('[data-product=sites] [data-product-feedback]').innerText(),errorInViewport:await f.locator('[data-product=sites] [data-product-feedback]').evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}),textareaInvalid:await form.locator('textarea').getAttribute('aria-invalid')});
  await f.screenshot({path:out+'fixture-json-validation.png',fullPage:false});
  evidence.fixture.push({label:'calls-intercepted',paths:[...new Set(apiCalls)],note:'All were fulfilled in browser; no API request reached the service. Ephemeral key is not saved.'});
  await fx.close();
} finally {
  writeFileSync(out+'review-observations.json',JSON.stringify(evidence,null,2));
  await browser.close();
}
