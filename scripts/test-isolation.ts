import { realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

export async function cleanupTestFixture(dir: string, fixtureBase: string): Promise<void> {
  const resolved = realpathSync(dir);
  const temporaryRoot = realpathSync(tmpdir());
  if (
    !resolved.startsWith(temporaryRoot + sep) ||
    resolved !== dir ||
    !resolved.startsWith(join(realpathSync(fixtureBase), 'permahub-test-home-'))
  ) {
    throw new Error('[PH-04] Unsafe cleanup blocked');
  }
  await rm(resolved, { recursive: true, force: true });
}

export function fixtureEnvironment(home: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    WRANGLER_SEND_METRICS: 'false',
  };
}

export async function cleanupRenewalFixture(dir: string, kind: 'journal-bench' | 'renewal-loopback') {
  const resolved = realpathSync(dir);
  if (resolved !== dir || !resolved.startsWith(`/tmp/permahub-${kind}-`) || resolved.slice(5).includes('/')) {
    throw new Error('Refusing cleanup outside the renewal fixture');
  }
  await rm(resolved, { recursive: true });
}
