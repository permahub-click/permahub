import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
const root = new URL('../apps/web/dist/', import.meta.url).pathname;
async function check(dir: string): Promise<number> {
  let count = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) count += await check(path);
    else { const { size } = await stat(path); if (size > 95_000) throw new Error(`Generated asset exceeds 95,000 bytes: ${path} (${size})`); count++; }
  }
  return count;
}
console.log(`Verified ${await check(root)} generated assets: each is <= 95,000 bytes.`);
