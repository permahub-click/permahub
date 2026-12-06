import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { claimReconcileJob, finishReconcileStep } from '../src/modules/control-plane/delivery';

const db=env.CONTROL_DB.withSession('first-primary');
async function fixture(){
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES('account','active',1,1)"),
    db.prepare("INSERT INTO account_keys VALUES('key','account',?,'owner','active',1,NULL)").bind('a'.repeat(64)),
    db.prepare("INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES('command','account','key',1,'test','test','hash','resource',1,'running','{}',1)"),
    db.prepare("INSERT INTO operation_steps VALUES('command','publish','outcome_unknown',1,1,'tx-original')"),
    db.prepare("INSERT INTO reconcile_jobs(id,account_id,command_id,resource_id,state,next_run_at,deadline_at) VALUES('job','account','command','resource','due',1,200)"),
  ]);
  return (await claimReconcileJob(db,'worker',10,100))!;
}
async function snapshot(){return {step:await db.prepare('SELECT * FROM operation_steps').first(),job:await db.prepare('SELECT * FROM reconcile_jobs').first()};}
describe('reconciliation terminal evidence and fencing',()=>{
  it('rejects completion for every uncertain or attention state without mutations',async()=>{
    const job=await fixture(),before=await snapshot();
    for(const state of ['waiting_external','outcome_unknown','reconciling','manual_attention'] as const){
      await expect(finishReconcileStep(db,job,'publish',1,state,{nextRunAt:105,complete:true},101)).rejects.toMatchObject({code:'INVALID_ARGUMENT'});
      expect(await snapshot()).toEqual(before);
    }
  });
  it('preserves receipt identity across unknown updates and only completes on explicit confirmed state',async()=>{
    let job=await fixture();
    await finishReconcileStep(db,job,'publish',1,'outcome_unknown',{nextRunAt:102},101);
    expect((await snapshot()).step).toMatchObject({state:'outcome_unknown',receipt_ref:'tx-original',version:2});
    expect((await snapshot()).job).toMatchObject({state:'outcome_unknown'});
    job=(await claimReconcileJob(db,'next-worker',10,102))!;
    await finishReconcileStep(db,job,'publish',2,'succeeded',{nextRunAt:103,complete:true},103);
    const complete=await snapshot();
    expect(complete.step).toMatchObject({state:'succeeded',receipt_ref:'tx-original',version:3});
    expect(complete.job).toMatchObject({state:'complete',lease_owner:null});
    await expect(finishReconcileStep(db,job,'publish',2,'succeeded',{nextRunAt:103,complete:true},103)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
    expect(await snapshot()).toEqual(complete);
  });
  it('accepts confirmed failure and its receipt',async()=>{
    const job=await fixture();
    await finishReconcileStep(db,job,'publish',1,'failed',{nextRunAt:102,receiptRef:'confirmed-failure',complete:true},101);
    expect((await snapshot()).step).toMatchObject({state:'failed',receipt_ref:'confirmed-failure'});
    expect((await snapshot()).job).toMatchObject({state:'complete'});
  });
  it('rolls back expired, superseded, mismatched-command and stale-step callbacks',async()=>{
    const job=await fixture(),before=await snapshot();
    for(const [candidate,version,now] of [[job,1,110],[{...job,command_id:'other'},1,101],[job,2,101]] as const){
      await expect(finishReconcileStep(db,candidate,'publish',version,'outcome_unknown',{nextRunAt:112,receiptRef:'wrong'},now)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
      expect(await snapshot()).toEqual(before);
    }
    const next=await claimReconcileJob(db,'new-worker',10,111);
    expect(next).not.toBeNull();
    const reclaimed=await snapshot();
    await expect(finishReconcileStep(db,job,'publish',1,'failed',{nextRunAt:112,complete:true},112)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
    expect(await snapshot()).toEqual(reclaimed);
  });
});
