import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteJournal } from '../src/journal.mjs';

test('seven daily observation batches retain replay history through compact export and capacity exhaustion', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'permahub-retention-'));
  const limits = { maxOperations: 357, maxInbox: 358 };
  const journal = new SqliteJournal(join(dir, 'journal.sqlite'), limits);
  let copy;
  t.after(() => {
    copy?.close();
    journal.close();
    rmSync(dir, { recursive: true });
  });
  const command = (i) => ({
    operation_id: 'observation_' + i,
    account_id: 'account',
    workload_id: 'workload_' + (i % 51),
    kind: 'observe_deployment',
  });
  const request = (i) => ({ key_id: 'fixture', request_id: 'request_' + i });
  for (let day = 0; day < 7; day++) {
    const now = new Date(Date.UTC(2026, 0, day + 1)).toISOString();
    for (let j = 0; j < 51; j++) {
      const i = day * 51 + j;
      const row = command(i);
      journal.admit(row, request(i), now);
      journal.record(row.operation_id, 'observed', { status: 200, body: { day } }, now);
    }
    assert.deepEqual(journal.capacity(), {
      ...limits,
      operations: (day + 1) * 51,
      inbox: (day + 1) * 51,
      full: day === 6,
    });
  }
  const snapshot = journal.exportSnapshot(dir);
  assert.equal(statSync(snapshot).mode & 0o777, 0o600);
  copy = new SqliteJournal(snapshot, limits);
  for (const source of [journal, copy]) {
    assert.throws(() => source.admit(command(357), request(357), '2026-01-08'), /capacity/);
    assert.equal(source.capacity().inbox, 357);
    for (let i = 0; i < 357; i++) {
      const replay = source.admit(command(i), request(i), '2026-01-08');
      assert.equal(replay.replay, true);
      assert.equal(replay.operation.result.body.day, Math.floor(i / 51));
    }
  }
});
