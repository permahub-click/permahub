import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const linear=x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4};
const luminance=c=>.2126*linear(c[0])+.7152*linear(c[1])+.0722*linear(c[2]);
const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return Math.round((Math.max(x,y)+.05)/(Math.min(x,y)+.05)*100)/100};
const rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number);
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const url='https://permahub-beta.hackonteam.workers.dev/';
try{
 await page.goto(url,{waitUntil:'networkidle'});
 const samples=await page.evaluate(()=>['.terminal-foot','.footer-note','.pillar-meta','.result-time'].map(selector=>{const el=document.querySelector(selector),style=getComputedStyle(el);let parent=el,bg,backgroundSelector;while(parent){const ps=getComputedStyle(parent),c=ps.backgroundColor;if(c!=='rgba(0, 0, 0, 0)'&&c!=='transparent'){bg=c;backgroundSelector=parent.tagName+'.'+parent.className;break}parent=parent.parentElement}return {selector,text:el.textContent.trim(),fontSize:style.fontSize,foreground:style.color,background:bg,backgroundSelector,method:'Computed text color and nearest solid ancestor background. No raster sampling.'}}));
 for(const sample of samples){sample.contrast=ratio(rgb(sample.foreground),rgb(sample.background));sample.threshold=4.5;sample.pass=sample.contrast>=4.5}
 const result={at:new Date().toISOString(),url,viewport:'1440 × 1000',samples};
 writeFileSync(fileURLToPath(new URL('./evidence/contrast.json',import.meta.url)),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
}finally{await browser.close()}
