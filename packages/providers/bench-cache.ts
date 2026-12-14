// Run from the repo root with bun packages/providers/bench-cache.ts.
// Both modes use the same synthetic verified fixture. No signer or remote I/O.
import { mkdtemp, rm } from 'node:fs/promises';
import { NativeIrysStorage, sha256 } from './src/storage';
import { FileWriteJournal } from './src/uploader';
import { nativeFixture } from './test/fixture';

async function sample(eager: boolean) {
  const dir = await mkdtemp('/tmp/permahub-cachebench-');
  try {
    const data = new Uint8Array(90_000),
      hash = await sha256(data),
      f = nativeFixture(data);
    const journal = new FileWriteJournal(dir);
    f.transaction.getRaw = () => new Uint8Array(90_400);
    const publish = (sdk: ConstructorParameters<typeof NativeIrysStorage>[0]) =>
      new NativeIrysStorage(sdk, f.policy, journal, f.fetcher).publish('bench', data, hash, {});
    const first = await publish(f.sdk);
    const connect = async () => {
      await import('./src/native-sdk');
      return f.sdk;
    };
    const start = performance.now();
    const hit = await publish(eager ? await connect() : connect);
    if (hit.locator.tx_id !== first.locator.tx_id) throw Error('Unexpected locator');
    return performance.now() - start;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
if (process.argv[2]) console.log(await sample(process.argv[2] === 'eager'));
else {
  const median = (mode: string) =>
    Array.from({ length: 5 }, () => {
      const result = Bun.spawnSync([process.execPath, import.meta.path, mode]);
      if (result.exitCode !== 0) throw Error(result.stderr.toString());
      return Number(result.stdout.toString());
    }).sort((a, b) => a - b)[2]!;
  const eagerMs = median('eager'),
    lazyMs = median('lazy');
  console.log({ eagerMs, lazyMs, speedup: eagerMs / lazyMs });
}
