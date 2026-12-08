import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { it, expect } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/core';
it('scheduled handler wires trusted renewal port without requiring provider configuration', async () => {
  const ctx = createExecutionContext(); let scans = 0;
  const db = { withSession: () => ({ batch: async () => [], prepare: (sql: string) => {
    if (sql.includes('product_generations')) scans++;
    return { bind: () => ({ all: async () => ({results: []}) }) };
  } }) };
  worker.scheduled({} as ScheduledController, { ...env, CONTROL_DB: db, STORAGE_RENEWAL: { network: 'irys-devnet' } } as unknown as Env, ctx);
  await waitOnExecutionContext(ctx);
  expect(scans).toBe(1);
});
it('continues credential cleanup when one scoped revoke fails', async () => {
  const ctx = createExecutionContext(); const revoked: string[] = [];
  const db = { withSession: () => ({ batch: async () => [], prepare: (sql: string) => {
    if (sql.includes("desired_state='stopped'")) return { all: async () => ({results: [{id:'first',account_id:'account',desired_generation:2},{id:'second',account_id:'account',desired_generation:2}]}) };
    return { bind: () => ({ all: async () => ({results: []}), run: async () => ({meta:{changes:1}}) }) };
  } }) };
  worker.scheduled({} as ScheduledController, { ...env, CONTROL_DB: db, WORKLOAD_CREDENTIALS: { revoke: async ({workloadId}: {workloadId:string}) => { revoked.push(workloadId); if(workloadId==='first') throw new Error('fixture revoke unavailable'); } } } as unknown as Env, ctx);
  await waitOnExecutionContext(ctx).catch(() => {});
  expect(revoked).toEqual(['first','second']);
});
