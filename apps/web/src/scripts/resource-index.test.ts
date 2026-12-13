import { expect, test } from 'bun:test';
import { refreshScope, type ResourceScope } from './resource-index';
import { V2Error } from './v2-api';

const previous = { id: 'saved', name: 'Prior', version: 1 };
const fresh = { id: 'new', name: 'Current', version: 2 };
function project(id: string): ResourceScope<string> {
  return { project: { id }, kind: 'sites', rows: [previous], pending: false };
}

test('every combination of four available or unavailable projects retains independent snapshots and retry state', async () => {
  const signal = new AbortController().signal;
  for (let mask = 0; mask < 16; ++mask) {
    const scopes = Array.from({ length: 4 }, (_, i) => project(String(i)));
    await Promise.all(
      scopes.map((scope, i) =>
        refreshScope(
          scope,
          async () => {
            if (mask & (1 << i)) throw new DOMException('Timed out', 'TimeoutError');
            return [fresh];
          },
          signal,
          String,
        ),
      ),
    );
    for (const [i, scope] of scopes.entries()) {
      const failed = Boolean(mask & (1 << i));
      expect(scope.rows).toEqual([failed ? previous : fresh]);
      expect(Boolean(scope.failure)).toBe(failed);
      expect(scope.pending).toBe(false);
      if (failed) await refreshScope(scope, async () => [], signal, String);
      expect(scope.rows).toEqual(failed ? [] : [fresh]);
      expect(scope.failure).toBeUndefined();
    }
  }
});

test('malformed and mixed-project snapshots cannot partially replace previous results', async () => {
  for (const bad of [{}, { ...fresh, version: null }, { ...fresh, project_id: 'other' }]) {
    const scope = project('only');
    await refreshScope(scope, async () => [fresh, bad], new AbortController().signal, String);
    expect(scope.rows).toEqual([previous]);
    expect(scope.failure).toContain('Unsupported');
  }
});

test('explicit permission failures and removals discard stale rows', async () => {
  for (const status of [401, 403, 404, 410]) {
    const scope = project('only');
    await refreshScope(
      scope,
      async () => {
        throw new V2Error('UNKNOWN', 'Request denied', '', false, '', status);
      },
      new AbortController().signal,
      String,
    );
    expect(scope.rows).toEqual([]);
    expect(scope.failure).toContain('denied');
  }
});

test('a discarded read cannot change the previous data or report a new failure', async () => {
  for (const success of [false, true]) {
    const scope = project('only');
    const controller = new AbortController();
    await refreshScope(
      scope,
      async () => {
        controller.abort();
        if (!success) throw new Error('superseded');
        return [fresh];
      },
      controller.signal,
      String,
    );
    expect(scope.rows).toEqual([previous]);
    expect(scope.failure).toBeUndefined();
  }
});
