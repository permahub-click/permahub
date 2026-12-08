import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Build a portable design review from the real static output, so the v2 docs preview
// cannot drift into a separate mock implementation. Run build:landing first.
const root = fileURLToPath(new URL('../../', import.meta.url));
const slugs = ['', 'quickstart', 'workspace', 'identity', 'bucket-git', 'static-sites', 'fullstack', 'appforge', 'builds', 'operations', 'recovery', 'legacy-names', 'troubleshooting', 'reference'];
const pages = {};
for (const slug of slugs) {
  let html = readFileSync(`${root}apps/landing/dist/docs/${slug ? slug + '/' : ''}index.html`, 'utf8');
  html = html.replace(/<link rel="stylesheet" href="([^\"]+)"\s*\/?\s*>/g, (_, path) => `<style>${readFileSync(`${root}apps/landing/dist${path}`, 'utf8')}</style>`);
  html = html.replace(/<script type="module" src="([^\"]+)"><\/script>/g, (_, path) => `<script type="module">${readFileSync(`${root}apps/landing/dist${path}`, 'utf8')}</script>`);
  const bridge = `<script>document.addEventListener('click',event=>{const link=event.target.closest('a');if(!link)return;const href=link.getAttribute('href');if(href&&href.startsWith('/docs/')){event.preventDefault();parent.postMessage({type:'docs-preview-navigate',slug:href.split('/')[2]||'overview'},'*');}else if(href==='/'){event.preventDefault();parent.postMessage({type:'docs-preview-navigate',slug:'overview'},'*');}else if(href&&href.startsWith('#')){event.preventDefault();const target=document.getElementById(decodeURIComponent(href.slice(1)));target?.scrollIntoView({block:'start'});if(target?.hasAttribute('tabindex'))target.focus({preventScroll:true});}else if(href&&href.startsWith('https://')){link.target='_blank';link.rel='noopener noreferrer';}});<\/script>`;
  pages[slug || 'overview'] = html.replace('</body>', bridge + '</body>');
}
const json = JSON.stringify(pages).replace(/</g, '\\u003c');
const output = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Permahub Docs · UI/UX v2</title><style>html,body{margin:0;height:100%;font:12px/1.5 system-ui,sans-serif;background:#f7f9f6;color:#19211b}body{display:flex;flex-direction:column}.review-note{padding:8px 16px;border-bottom:1px solid #c9d2c7;display:flex;flex-wrap:wrap;gap:4px 12px}.review-note strong{font-weight:600}iframe{width:100%;flex:1;border:0;min-height:0}</style></head><body><div class="review-note"><strong>DOCS · UI/UX V2</strong><span>Bản duyệt từ giao diện đã triển khai · Không gọi API · Liên kết ngoài mở tab mới</span></div><iframe title="Permahub documentation design v2" id="preview"></iframe><script type="application/json" id="pages">${json}</script><script>const pages=JSON.parse(document.getElementById('pages').textContent);const frame=document.getElementById('preview');function show(){const slug=location.hash.slice(1)||'overview';frame.srcdoc=pages[slug]||pages.overview;}addEventListener('hashchange',show);addEventListener('message',event=>{if(event.source!==frame.contentWindow||event.data?.type!=='docs-preview-navigate')return;const slug=event.data.slug;if(pages[slug]){if(location.hash==='#'+slug)show();else location.hash=slug;}});show();</script></body></html>`;
writeFileSync(new URL('./docs-v2.html', import.meta.url), output);
console.log(`Built portable docs v2 review: ${slugs.length} pages, ${Buffer.byteLength(output)} bytes.`);
