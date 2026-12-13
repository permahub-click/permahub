// Deterministic CycloneDX inventory of third-party packages in the workspace locks.
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const read = (path: string) => Bun.file(new URL(path, root)).text();
const bun = Bun.JSONC.parse(await read('bun.lock')) as {
  packages: Record<string, string[]>;
  workspaces: Record<string, Record<string, Record<string, string>>>;
};
const cargo = Bun.TOML.parse(await read('Cargo.lock')) as {
  package: { name: string; version: string; checksum?: string; dependencies?: string[] }[];
};
const direct = new Set<string>();
for (const workspace of Object.values(bun.workspaces)) {
  for (const name of Object.keys({
    ...workspace.dependencies,
    ...workspace.devDependencies,
    ...workspace.optionalDependencies,
  })) {
    const record = bun.packages[name];
    assert(record, name);
    direct.add(record[0]!);
  }
}
const crates = cargo.package.find((p) => p.name === 'git-remote-permahub')!.dependencies!;
const inventory = new Map<string, object>();
function add(ecosystem: string, name: string, version: string, alg: string, content: string, isDirect: boolean) {
  const purl =
    'pkg:' + ecosystem + '/' + name.split('/').map(encodeURIComponent).join('/') + '@' + encodeURIComponent(version);
  assert.match(purl, /^pkg:(npm|cargo)\/[^\s]+@[^\s]+$/);
  assert.equal(content.length, alg === 'SHA-512' ? 128 : 64);
  const component = {
    type: 'library',
    'bom-ref': purl,
    name,
    version,
    purl,
    hashes: [{ alg, content }],
    properties: [{ name: 'permahub:relationship', value: isDirect ? 'direct' : 'transitive' }],
  };
  if (inventory.has(purl)) assert.deepEqual(component, inventory.get(purl));
  inventory.set(purl, component);
}
for (const record of Object.values(bun.packages)) {
  const id = record[0]!;
  if (id.includes('@workspace:')) continue;
  const at = id.lastIndexOf('@');
  const hash = record.at(-1)!;
  assert(at > 0 && hash.startsWith('sha512-'));
  add(
    'npm',
    id.slice(0, at),
    id.slice(at + 1),
    'SHA-512',
    Buffer.from(hash.slice(7), 'base64').toString('hex'),
    direct.has(id),
  );
}
for (const item of cargo.package) {
  if (!item.checksum) {
    assert.equal(item.name, 'git-remote-permahub');
    continue;
  }
  add(
    'cargo',
    item.name,
    item.version,
    'SHA-256',
    item.checksum,
    crates.includes(item.name) || crates.includes(item.name + ' ' + item.version),
  );
}
const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  version: 1,
  components: [...inventory.keys()].sort().map((key) => inventory.get(key)),
};
const file = 'audit/engineering/sbom.cdx.json';
const body = JSON.stringify(bom, null, 2) + '\n';
if (process.argv.includes('--check')) assert.equal((await read(file)) === body, true, 'Regenerate with bun run sbom');
else await Bun.write(new URL(file, root), body);
console.log(inventory.size, 'locked external component versions');
