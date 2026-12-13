import { expect, test } from 'bun:test';
import { checkWorkflow } from './check-actions';
const workflow = `permissions:
  contents: read
jobs:
  check:
    steps:
      - uses: actions/checkout@${'a'.repeat(40)} # v4
        with:
          persist-credentials: false
`;
test('requires full action pins, version comments, read-only permissions and transient checkout credentials', () => {
  checkWorkflow(workflow);
  for (const bad of [
    workflow.replace('a'.repeat(40), 'v4'),
    workflow.replace(' # v4', ''),
    workflow.replace('contents: read', 'contents: write'),
    workflow.replace('false', 'true'),
    workflow.replace('    steps:', '    permissions: write-all\n    steps:'),
  ])
    expect(() => checkWorkflow(bad)).toThrow();
});
