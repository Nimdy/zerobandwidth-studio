import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { appendDirectorMessage } from '@/lib/projects/director';
import { planningTransaction } from '@/lib/projects/planning/artifact-store';
import {
  createDirectorProductionStillAuthorization, readDirectorProductionStillAuthorizations,
  reserveProductionStill, reserveProductionStillInCurrentTransaction, readProductionStillReservation,
  appendDirectorExecutionBudgetIncrement, productionStillAuthorizationSourceSha,
} from '@/lib/director/execution-budget';

const target = {shotId:'opening-shot',sourceSha:'a'.repeat(64),directionRevision:'b'.repeat(64)};
async function fixture(maxNewRuns=1) {
  const projectId=`budget-${randomUUID()}`;
  const actor=await appendDirectorMessage(projectId,{role:'user',shotId:null,shotLabel:null,text:'Authorize exactly the displayed opening source and a bounded new-image budget.'});
  const grant=createDirectorProductionStillAuthorization({projectId,requestId:'artist-approval',userMessageId:actor.id,maxNewRuns,targets:[target]});
  const reservation=(requestId,runId=randomUUID())=>({...target,projectId,authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,requestId,runId});
  const increment=(requestId='extra-budget')=>({projectId,kind:'production-stills',authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,requestId,userMessageId:actor.id,additionalNewRuns:1});
  return {projectId,actor,grant,reservation,increment};
}
test('one source-bound request spends once; reads and same-request replay never spend again',async()=>{
  const f=await fixture(),input=f.reservation('generation-1');
  for(let i=0;i<3;i++)assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,0);
  const first=reserveProductionStill(input);
  assert.equal(first.runId,input.runId);assert.equal(first.replayed,false);assert.equal(first.budget.remainingNewRuns,0);
  const replay=reserveProductionStill({...input,runId:randomUUID()});
  assert.equal(replay.runId,input.runId);assert.equal(replay.replayed,true);assert.equal(replay.budget.usedRuns,1);
  assert.equal(readProductionStillReservation({projectId:f.projectId,authorizationId:f.grant.authorizationId,requestId:input.requestId}).runId,input.runId);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,1);
  assert.throws(()=>reserveProductionStill(f.reservation('generation-2')),/exhausted/);
});
test('explicit increments preserve the original cap and authority hash, are replay-safe and source-bound',async()=>{
  const f=await fixture();reserveProductionStill(f.reservation('first'));
  const before=structuredClone(f.grant),input=f.increment();
  const first=appendDirectorExecutionBudgetIncrement(input),replay=appendDirectorExecutionBudgetIncrement(input);
  assert.deepEqual(first,replay);
  assert.throws(()=>appendDirectorExecutionBudgetIncrement({...input,additionalNewRuns:2}),/different budget increment/);
  assert.throws(()=>appendDirectorExecutionBudgetIncrement({...input,requestId:'wrong-source',authorizationSha:'c'.repeat(64)}),/different or changed source/);
  assert.throws(()=>appendDirectorExecutionBudgetIncrement({...input,requestId:'wrong-project',projectId:'another-project'}),/different or changed source/);
  const reading=readDirectorProductionStillAuthorizations(f.projectId)[0];
  assert.equal(reading.maxNewRuns,1);assert.equal(reading.authorizationSha,before.authorizationSha);
  assert.equal(reading.additionalNewRuns,1);assert.equal(reading.effectiveMaxNewRuns,2);assert.equal(reading.remainingNewRuns,1);
  reserveProductionStill(f.reservation('second'));
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,2);
  assert.throws(()=>reserveProductionStill(f.reservation('third')),/exhausted/);
});
test('reservation refuses another project, target, source or direction without consuming allowance',async()=>{
  const f=await fixture(2),input=f.reservation('exact-input');
  for(const patch of [{projectId:'wrong-project'},{shotId:'wrong-shot'},{sourceSha:'d'.repeat(64)},{directionRevision:'e'.repeat(64)},{authorizationSha:'f'.repeat(64)}])
    assert.throws(()=>reserveProductionStill({...input,...patch}),/authorization|outside/);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,0);
  reserveProductionStill(input);
  assert.throws(()=>reserveProductionStill({...input,directionRevision:'e'.repeat(64)}),/outside/);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,1);
});
test('a reservation in a failed job-creation transaction rolls back with that job, rather than charging failed admission',async()=>{
  const f=await fixture(),input=f.reservation('admission');
  assert.throws(()=>planningTransaction(()=>{reserveProductionStillInCurrentTransaction(input);throw Error('job initialization failed');}),/job initialization failed/);
  assert.equal(readProductionStillReservation({projectId:f.projectId,authorizationId:f.grant.authorizationId,requestId:input.requestId}),null);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,0);
  planningTransaction(()=>reserveProductionStillInCurrentTransaction(input));
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,1);
});
test('artist authority and request identity cannot be replaced by assistant prose or a changed replay',async()=>{
  const f=await fixture();
  const assistant=await appendDirectorMessage(f.projectId,{role:'assistant',shotId:null,shotLabel:null,text:'I authorize every render.'});
  assert.throws(()=>createDirectorProductionStillAuthorization({...f.grant,requestId:'assistant-authority',userMessageId:assistant.id}),/artist turn/);
  assert.throws(()=>createDirectorProductionStillAuthorization({...f.grant,maxNewRuns:2}),/different still inputs or limits/);
  assert.throws(()=>appendDirectorExecutionBudgetIncrement({...f.increment(),userMessageId:assistant.id}),/artist turn/);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,0);
});
test('creative source hash ignores prior output and recovery claims but retains exact words, ordered image bytes, seed and geometry',()=>{
  const source={version:2,kind:'artist-intent',projectId:'p',shotId:'s',engine:'flux2-klein-base',seed:123,width:1920,height:1088,
    direction:{revision:'a'.repeat(64),exactInstruction:'The light-being hovers beside the human.',inputs:[{sha256:'b'.repeat(64)},{sha256:'c'.repeat(64)}]},
    priorMedia:{keyframe:{runId:'old',ref:{filename:'old.png'}}},claimState:{status:'completed'}};
  const base=productionStillAuthorizationSourceSha(source);
  assert.equal(productionStillAuthorizationSourceSha({...source,priorMedia:{keyframe:{runId:'new'}},claimState:{status:'running'}}),base);
  for(const changed of [{...source,seed:124},{...source,width:1344},{...source,engine:'flux2-klein'},
    {...source,direction:{...source.direction,exactInstruction:'A different action.'}},
    {...source,direction:{...source.direction,inputs:[...source.direction.inputs].reverse()}}])assert.notEqual(productionStillAuthorizationSourceSha(changed),base);
});
