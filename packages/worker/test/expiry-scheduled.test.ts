import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { it, expect } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/core';
it('scheduled cleanup does not mark failed credential revocation successful', async () => {
  const ctx = createExecutionContext(); let marked = 0;
  const db = { withSession: () => ({ batch: async () => [], prepare: (sql: string) => {
    if (sql.includes("desired_state='stopped'")) return { all: async () => ({results:[{id:'one',account_id:'account',desired_generation:1}]}) };
    return { bind: () => ({all:async()=>({results:[]}),run:async()=>{marked++;return{meta:{changes:1}};}}) };
  } }) };
  worker.scheduled({} as ScheduledController, {...env,CONTROL_DB:db,WORKLOAD_CREDENTIALS:{revoke:async()=>{throw new Error('fixture unavailable');}}} as unknown as Env,ctx);
  await waitOnExecutionContext(ctx); expect(marked).toBe(0);
});
