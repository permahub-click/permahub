import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const out = fileURLToPath(new URL('./references/', import.meta.url));
mkdirSync(out,{recursive:true});
const targets=[
 ['github-repository','https://github.com/withastro/astro'],
 ['canva-home','https://www.canva.com/'],
 ['canva-guidelines','https://www.canva.dev/docs/apps/design-guidelines/'],
 ['apple','https://www.apple.com/'],
 ['sui','https://www.sui.io/'],
 ['mysten','https://www.mystenlabs.com/'],
 ['commandoss','https://commandoss.com/'],
 ['trello','https://trello.com/tour'],
 ['cloudflare','https://www.cloudflare.com/'],
 ['cloudflare-docs','https://developers.cloudflare.com/fundamentals/concepts/accounts-and-zones/']
];
const browser=await chromium.launch({headless:true});
const result={at:new Date().toISOString(),timezone:'Asia/Saigon',method:'Public pages in a fresh Chromium context. DOM, geometry and computed CSS. Screenshots captured for the reviewer; raster appearance was not inspected by the model. No login or form submission.',pages:[]};
async function capture([id,url]){
 const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'light',timezoneId:'Asia/Saigon',reducedMotion:'reduce'});
 const page=await context.newPage();
 const item={id,requested:url,errors:[]};
 page.on('pageerror',e=>item.errors.push(String(e).slice(0,300)));
 try{
  const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:40000});item.status=response?.status();
  await page.waitForLoadState('load',{timeout:12000}).catch(()=>{});
  await page.evaluate(()=>document.fonts.ready).catch(()=>{});
  await page.screenshot({path:out+id+'-desktop.png',fullPage:false,timeout:12000}).catch(e=>item.errors.push('Screenshot: '+e.message.slice(0,160)));
  const data=await page.evaluate(()=>{
   const rect=el=>{const r=el.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}};
   const css=el=>{const s=getComputedStyle(el);return {fontSize:s.fontSize,fontFamily:s.fontFamily,lineHeight:s.lineHeight,fontWeight:s.fontWeight,color:s.color,background:s.backgroundColor,radius:s.borderRadius,letterSpacing:s.letterSpacing}};
   const visible=el=>el.checkVisibility()&&getComputedStyle(el).visibility!=='hidden';
   return {url:location.href,title:document.title,documentWidth:document.documentElement.scrollWidth,mainText:(document.querySelector('main')||document.body).innerText.slice(0,22000),headings:[...document.querySelectorAll('h1,h2,h3')].filter(visible).slice(0,35).map(el=>({tag:el.tagName,text:el.innerText.trim().slice(0,200),...rect(el),...css(el)})),nav:[...document.querySelectorAll('nav,[role=navigation]')].map(el=>({label:el.getAttribute('aria-label'),text:el.innerText.slice(0,1400)})),controls:[...document.querySelectorAll('button,a,[role=tab]')].filter(el=>visible(el)&&el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().top<1100).slice(0,55).map(el=>({tag:el.tagName,role:el.getAttribute('role'),name:el.getAttribute('aria-label')||el.innerText.trim().slice(0,100),href:el.getAttribute('href'),...rect(el),...css(el)})),links:[...document.querySelectorAll('main a,article a')].filter(el=>visible(el)&&el.innerText.trim()).slice(0,50).map(el=>({text:el.innerText.trim().slice(0,100),href:el.href}))};
  });Object.assign(item,data);
  if(id==='github-repository'){
   const code=page.locator('[data-testid="tree-overflow-menu-anchor"]').first();
   item.repoEvidence=await page.evaluate(()=>({repoNav:[...document.querySelectorAll('nav')].filter(el=>/Code.*Issues/s.test(el.innerText)).map(el=>el.innerText.slice(0,1500)),scopedInputs:[...document.querySelectorAll('input')].map(el=>({placeholder:el.placeholder,name:el.getAttribute('aria-label')})).filter(x=>x.placeholder||x.name)}));
  }
  if(id==='trello'){
   const button=page.getByRole('button',{name:/cards/i}).first();
   if(await button.count()){item.cardControlName=await button.innerText();}
  }
  if(['sui','mysten','commandoss','trello'].includes(id)){
   await page.evaluate(()=>window.scrollTo(0,Math.min(1000,document.documentElement.scrollHeight-innerHeight)));
   await page.screenshot({path:out+id+'-section.png',fullPage:false,timeout:12000}).catch(()=>{});
  }
  if(['github-repository','apple','sui','commandoss','trello','cloudflare-docs'].includes(id)){
   await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:out+id+'-mobile.png',fullPage:false,timeout:12000}).catch(()=>{});
   item.mobile=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,headings:[...document.querySelectorAll('h1,h2')].filter(el=>el.checkVisibility()).slice(0,5).map(el=>({text:el.innerText,fontSize:getComputedStyle(el).fontSize})),menuControls:[...document.querySelectorAll('button')].filter(el=>el.checkVisibility()).slice(0,15).map(el=>({name:el.getAttribute('aria-label')||el.innerText.slice(0,80)}))}));
  }
 }catch(e){item.errors.push(e.message)}finally{result.pages.push(item);writeFileSync(out+'browser-observations.json',JSON.stringify(result,null,2));console.log(JSON.stringify({id,status:item.status,title:item.title,url:item.url,headings:item.headings?.slice(0,5).map(x=>x.text),errors:item.errors.length}));await context.close()}
}
try{for(let i=0;i<targets.length;i+=3)await Promise.allSettled(targets.slice(i,i+3).map(capture))}finally{await browser.close()}
