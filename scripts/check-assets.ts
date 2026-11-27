import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
const apps = new URL('../apps/', import.meta.url).pathname;
async function check(dir: string): Promise<number> {
  let count = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) count += await check(path);
    else { const { size } = await stat(path); if (size > 95_000) throw new Error(`Generated asset exceeds 95,000 bytes: ${path} (${size})`); count++; }
  }
  return count;
}
let count = 0, checked = 0;
for (const app of await readdir(apps, { withFileTypes: true })) {
  if (!app.isDirectory()) continue;
  const appDir = join(apps, app.name), contents = await readdir(appDir, { withFileTypes: true });
  if (!contents.some(entry => entry.isDirectory() && entry.name === 'dist')) continue;
  count += await check(join(appDir, 'dist')); checked++;
}
if (!checked) throw new Error('No generated app assets found under apps/*/dist');
console.log(`Verified ${count} generated assets across ${checked} apps: each is <= 95,000 bytes.`);
