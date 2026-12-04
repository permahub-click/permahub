import { expect, test } from 'bun:test';
import { pollOperation } from './operation-polling';
test('polls signed operation snapshots until terminal and stops on scope abort', async () => {
  const states = ['accepted', 'running', 'failed'];
  const seen: string[] = [];
  const controller = new AbortController();
  await pollOperation(async () => ({ items: [{ status: states.shift()! }] }), page => seen.push(String(page.items[0]?.status)), controller.signal, async () => {});
  expect(seen).toEqual(['accepted', 'running', 'failed']);
  controller.abort();
  let calls = 0;
  await pollOperation(async () => { calls++; return { items: [] }; }, () => {}, controller.signal, async () => {});
  expect(calls).toBe(0);
});
