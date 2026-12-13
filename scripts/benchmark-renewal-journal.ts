import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { RenewalJournal } from '../packages/providers/src/renewal-journal';
import { nativeFixture } from '../packages/providers/test/fixture';

// Exercise the synchronous durability boundary independently of SDK/network time.
const { proof } = nativeFixture(new Uint8Array());
for (const count of [1, 16, 64]) {
  const samples: number[] = [];
  const dir = await mkdtemp('/tmp/permahub-journal-bench-');
  const db = await RenewalJournal.open(join(dir, 'bench.sqlite'));
  try {
    for (let trial = 0; trial <= 5; trial++) {
      const assets = Array.from({ length: count }, (_, i) => ({
        path: `asset-${i}`, locator: `${trial}-${i}`.padEnd(43, 'a'), size: 16384,
        sha256: `sha256:${'a'.repeat(64)}`, signedTransaction: Buffer.alloc(16384, i).toString('base64'),
      }));
      const id = `operation-${trial}`;
      const start = performance.now();
      const stage = db.prepared({ assets, sourceId: `source-${trial}`, state: 'prepared', requestHash: id, expiresAt: 4102444800 });
      const attempt = db.claim(stage, id, `sha256:${'b'.repeat(64)}`, 1);
      for (const asset of assets) {
        const receipt = { ...proof, id: asset.locator };
        db.recordAsset(attempt, asset.locator, receipt);
        db.recordAsset(attempt, asset.locator, receipt, true);
      }
      db.complete(attempt, 'bench-receipt');
      const stored = db.publication(id);
      if (stored?.state !== 'verified' || stored.assets.length !== count || stored.assets.some(a => a.receipt?.id !== a.locator || !a.readbackVerified)) throw new Error('Missing durable evidence');
      if (trial) samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({ count, medianMs: samples[2], samples }));
  } finally {
    db.close();
    if (await realpath(dir) !== dir || dirname(dir) !== '/tmp' || !dir.startsWith('/tmp/permahub-journal-bench-')) throw new Error('Invalid benchmark directory');
    await rm(dir, {recursive:true});
  }
}
