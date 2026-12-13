import { readdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

export function checkWorkflow(source: string) {
  const workflow = Bun.YAML.parse(source) as any;
  assert.deepEqual(workflow.permissions, { contents: 'read' }, 'Expected read-only contents');
  function visit(item: unknown) {
    if (!item || typeof item !== 'object') return;
    for (const [key, value] of Object.entries(item)) {
      if (key === 'permissions') assert.deepEqual(value, { contents: 'read' });
      if (key === 'uses') {
        assert.match(value, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
        assert(
          source
            .split('\n')
            .some(
              (line) =>
                line.trim().endsWith(value + ' # stable') ||
                (line.includes(value + ' # v') && / # v\d+(\.\d+)*$/.test(line.trim())),
            ),
          'Missing version comment',
        );
        if (value.startsWith('actions/checkout@')) assert.equal((item as any).with?.['persist-credentials'], false);
      }
      visit(value);
    }
  }
  visit(workflow.jobs);
}

if (import.meta.main) {
  const dir = new URL('../.github/workflows/', import.meta.url);
  const files = (await readdir(dir)).filter((name) => /\.ya?ml$/.test(name));
  assert(files.length > 0);
  for (const name of files) checkWorkflow(await readFile(new URL(name, dir), 'utf8'));
  console.log('Checked GitHub Actions policy for', files.length, 'workflow(s)');
}
