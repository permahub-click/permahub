import { Database } from 'bun:sqlite';
import { test, expect } from 'bun:test';
import fc from 'fast-check';
import { uploadChunksDeduplicated } from '../packages/cli/src/upload';
import { displayLogPage } from '../apps/web/src/scripts/log-viewer';
import {
  NAME_RE,
  REPOSITORY_INPUT_PATTERN,
  flashNamespace,
  systemDomainOwner,
  RESERVED_DOMAINS,
  cloudAlias,
} from '../packages/shared/src/index';

test('HB-026 repeated bytes preserve every manifest position under asynchronous resolution', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 1, maxLength: 64 }), async (ids) => {
      const calls: number[] = [];
      const output = await uploadChunksDeduplicated(
        ids.map((id) => Uint8Array.of(id, id + 1)),
        async (chunk) => {
          const id = chunk[0]!;
          calls.push(id);
          for (let i = 0; i < id; i++) await Promise.resolve();
          return 'fixture-' + id;
        },
      );
      expect(output).toEqual(ids.map((id) => 'fixture-' + id));
      expect(calls.length).toBe(new Set(ids).size);
    }),
    { numRuns: 100, seed: 2605 },
  );
});

test('HB-030 log presentation is invariant to transport chunk boundaries within a page', () => {
  const line = 'start\nTOKEN=fixtureValue\nAuthorization: Bearer fixtureValue\nend';
  const render = (chunks: string[]) =>
    displayLogPage({ state: 'available', chunks: chunks.map((text) => ({ text })) }).text;
  const reference = render([line]);
  expect(reference).not.toContain('fixtureValue');
  expect(reference).toContain('end');
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: line.length }), { maxLength: 40 }), (cuts) => {
      const positions = [0, ...cuts.sort((a, b) => a - b), line.length];
      expect(render(positions.slice(1).map((end, i) => line.slice(positions[i], end)))).toEqual(reference);
    }),
    { numRuns: 100, seed: 3005 },
  );
});

test('PH-GIT-007 both clients agree with the ASCII repository grammar', () => {
  const html = new RegExp('^(?:' + REPOSITORY_INPUT_PATTERN + ')$', 'v');
  fc.assert(
    fc.property(
      fc.oneof(
        fc.string({ maxLength: 80 }),
        fc.array(fc.constantFrom('a', 'z', '0', '-'), { maxLength: 80 }).map((s) => s.join('')),
      ),
      (name) => {
        const valid =
          name.length >= 1 &&
          name.length <= 63 &&
          !name.startsWith('-') &&
          !name.endsWith('-') &&
          [...name].every((c) => 'abcdefghijklmnopqrstuvwxyz0123456789-'.includes(c));
        expect(NAME_RE.test(name)).toBe(valid);
        expect(html.test(name)).toBe(valid);
      },
    ),
    { numRuns: 400, seed: 7005 },
  );
});

test('HB-003 generated aliases for reserved service labels stay reserved', () => {
  for (const label of ['api', 'dashboard', 'www']) {
    for (const name of [label, label + '.permahub', label + '.permahub.click']) {
      for (const value of [name, name.toUpperCase() + '.']) expect(RESERVED_DOMAINS.has(cloudAlias(value))).toBe(true);
    }
  }
});

test('HB-004 public suffixes do not acquire FlashNS authority by normalization', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 999999 }),
      fc.constantFrom('com', 'org', 'net', 'example', 'permahub.click.example'),
      (n, suffix) => {
        expect(flashNamespace('app' + n + '.' + suffix)).toBe(false);
        expect(flashNamespace('app' + n + '.permahub.click')).toBe(true);
      },
    ),
    { numRuns: 100, seed: 405 },
  );
});

test('HB-005 apex ownership requires a configured matching identity', () => {
  fc.assert(
    fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), (bytes) => {
      const configured = 'ed25519:' + Buffer.from(bytes).toString('hex');
      const different = configured.slice(0, -1) + (configured.endsWith('0') ? '1' : '0');
      for (const name of ['permahub.click', 'www.permahub.click']) {
        expect(systemDomainOwner(name, configured)).toBe(false);
        expect(systemDomainOwner(name, different, configured)).toBe(false);
        expect(systemDomainOwner(name, configured, configured)).toBe(true);
      }
    }),
    { numRuns: 100, seed: 505 },
  );
});

test('PH-DOC-003 published quota examples agree with the seeded free-v1 policy', async () => {
  const db = new Database(':memory:');
  try {
    await db.exec(
      await Bun.file(new URL('../packages/worker/migrations/0009_entitlement_versions.sql', import.meta.url)).text(),
    );
    const row = db.query("SELECT * FROM entitlement_versions WHERE policy_version='free-v1'").get() as Record<
      string,
      number
    >;
    const docs = await Bun.file(new URL('../CAPABILITIES.md', import.meta.url)).text();
    for (const value of [
      row.storage_bytes_limit! / 2 ** 20 + ' MiB per account',
      row.storage_workspace_bytes_limit! / 2 ** 30 + ' GiB per workspace',
      row.storage_global_bytes_limit! / 2 ** 30 + ' GiB globally',
      row.writes_daily_limit + ' writes per UTC day',
      row.repository_count_limit + ' repositories',
      row.renewal_cycle_days + '-day cycle',
      'preparation day ' + row.renewal_preparation_day,
      'rollback setting of ' + row.rollback_retention_generations + ' generations',
    ])
      expect(docs).toContain(value);
  } finally {
    db.close();
  }
});
