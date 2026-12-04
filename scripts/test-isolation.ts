import { realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

export async function cleanupTestFixture(dir: string, fixtureBase: string): Promise<void> {
  const resolved = realpathSync(dir);
  const temporaryRoot = realpathSync(tmpdir());
  if (!resolved.startsWith(temporaryRoot + sep) || resolved !== dir ||
      !resolved.startsWith(join(realpathSync(fixtureBase), 'permahub-test-home-'))) {
    throw new Error('[PH-04] Unsafe cleanup blocked');
  }
  await rm(resolved, { recursive: true, force: true });
}
