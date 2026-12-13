import { reportScheduled } from '../src/modules/control-plane/scheduler';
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

it('reports only approved metrics and alerts on failure, skip, unknown, attention or backlog saturation', async () => {
  for (const result of [{skipped:'private'}, {failed:1}, {unknown:1}, {marked_manual_attention:1}, {outbox_pending:101}]) {
    const event=await reportScheduled('fixture',async()=>({...result,claimed:4,retried:1,operation_ids:['private']}));
    expect(event).toMatchObject({alert:true,claimed:4,retried:1});
    expect(JSON.stringify(event)).not.toContain('private');
  }
  expect(await reportScheduled('fixture',async()=>{throw new Error('private')}))
    .toEqual({event:'scheduler.consumer',consumer:'fixture',status:'failed',alert:true});
  expect(await reportScheduled('fixture',async()=>({claimed:1,delivered:1})))
    .toMatchObject({status:'completed',alert:false,delivered:1});
});
