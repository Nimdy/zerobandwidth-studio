import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {mkProject,mkShot,ref} from './helpers.mjs';
import {artistDirection} from './artist-direction-fixture.mjs';

const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),'director-motion-admission-'));
const data=path.join(sandbox,'data'),output=path.join(sandbox,'output'),input=path.join(sandbox,'input');
process.env.ZB_TEST_PROJECT_DATA_DIR=data;process.env.ZB_TEST_INGREDIENTS_DATA_DIR=data;process.env.COCKPIT_DB_PATH=path.join(data,'cockpit.db');
process.env.COMFY_OUTPUT_DIR=output;process.env.COMFY_INPUT_DIR=input;process.env.COCKPIT_HARDWARE_PROFILE='dgx-spark';process.env.COCKPIT_ENCODE_PROFILE='spark-master';
await fs.mkdir(data,{recursive:true});await fs.mkdir(output,{recursive:true});await fs.mkdir(input,{recursive:true});
const store=await import('@/lib/projects/store'),director=await import('@/lib/projects/director');
const proposals=await import('@/lib/director/motion-render-proposal'),commands=await import('@/lib/director/production-commands'),budgets=await import('@/lib/director/execution-budget');
const jobs=await import('@/lib/projects/gpu-job-store'),render=await import('@/lib/projects/render-job-server');
const {cockpitDb}=await import('@/lib/server/sqlite'),{readGenerationReceipt}=await import('@/lib/receipts/read');
const {planningTransaction}=await import('@/lib/projects/planning/artifact-store');
after(()=>fs.rm(sandbox,{recursive:true,force:true}));

async function fixture(shotIndex=3,extra={}){
  const projectId=randomUUID(),shotId=randomUUID(),opening=ref(`${shotId}.png`,'synthetic-motion-sources'),file=path.join(output,opening.subfolder,opening.filename);
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'Immutable synthetic motion opening bytes. No image generation or visual approval.');
  const at='2026-10-20T12:00:00.000Z',shot={...mkShot({id:shotId,index:shotIndex,label:'Synthetic motion pilot',keyframe:opening,status:'completed',stage:'keyframe_ready',durationSeconds:5}),
    keyframeRunId:randomUUID(),motionPrompt:'The human lowers into a balanced crouch while extending one hand toward the crystal. The fingertips pause visibly short of the fixed crystal. The complete light form hovers separately to the right.',
    stillDirection:artistDirection([],'The unchanged accepted opening arrangement.'),ltxPackageId:'ltx25-i2v-two-stage',motionEngine:'ltx',method:'motion',seed:489287655,
    width:1920,height:1088,fps:24,createdAt:at,updatedAt:at,...extra};
  const other={...mkShot({id:randomUUID(),index:4,label:'Synthetic next Shot'}),motionPrompt:'The next Shot remains unchanged.',createdAt:at,updatedAt:at};
  const project=mkProject([shot,other],{id:projectId,slug:`synthetic-${projectId}`,kind:'visual',castPolicy:'none',updatedAt:at});
  await fs.writeFile(path.join(data,'db.json'),JSON.stringify({projects:[project],__itemsMigrated:true}));
  const proposal=await proposals.readDirectorMotionTestProposal(await store.getProjectReadOnly(projectId),shotId);
  const message=await director.appendDirectorMessage(projectId,{role:'assistant',shotId,shotLabel:shot.label,text:proposals.motionTestProposalText(proposal),conversation:{kind:'reply',source:'system',motionTestProposal:proposal}});
  const binding={messageId:message.id,proposalSha:proposal.proposalSha,shotId};
  const command={kind:'authorize-production-clip',proposalMessageId:message.id,proposalSha:proposal.proposalSha,shotId,maxNewRuns:1};
  let workerStarts=0;
  const overrides={enqueueMotion:args=>render.enqueueRenderStageJob(args,{startGpuWorker(){workerStarts++;}})};
  async function request(text='Authorize one LTX 2.5 Run for this proposed test.',changes={}){
    const requestId=randomUUID(),body=JSON.parse(JSON.stringify({requestId,text,shotId,motionTest:binding,...changes}));
    const recorded=director.beginDirectorRequest(projectId,requestId,body);
    const user=await director.appendDirectorMessage(projectId,{role:'user',shotId,shotLabel:shot.label,text},undefined,{id:`${recorded.id}:user`});
    return {projectId,requestId,userMessageId:user.id,command};
  }
  return {projectId,shotId,shot,other,file,proposal,message,binding,command,request,overrides,starts:()=>workerStarts};
}
const countJobs=projectId=>cockpitDb().prepare('SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?').get(projectId).n;
const grantInput=(f,grant,requestId=randomUUID(),runId=randomUUID())=>({projectId:f.projectId,authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,shotId:f.shotId,
  sourceSha:f.proposal.sourceSha,proposalMessageId:f.message.id,proposalSha:f.proposal.proposalSha,requestId,runId});
function fail(jobId){jobs.updateJob(jobId,{status:'failed',lastError:'CPU fixture finished; no GPU work ran.',finishedAt:new Date().toISOString()});}

test('read-only motion proposal freezes canonical two-stage source, timing and hashes without issuing authority or work',async()=>{
  const f=await fixture(),before=await store.getProjectReadOnly(f.projectId),read=await proposals.readDirectorMotionTestProposal(before,f.shotId),w=read.source.workflow;
  assert.equal(read.proposalSha,f.proposal.proposalSha);assert.equal(read.maxNewRuns,1);assert.equal(w.packageId,'ltx25-i2v-two-stage-crf12');
  assert.deepEqual([w.width,w.height,w.fps,w.requestedSeconds,w.encodedFrames,w.stage2Seed],[1920,1088,24,5,121,42]);
  assert.equal(read.source.execution.seed,489287655);assert.equal(read.source.openingRunId,f.shot.keyframeRunId);assert.equal(read.source.execution.rawPrompt,f.shot.motionPrompt);
  assert.match(w.rawSha256,/^[a-f0-9]{64}$/);assert.match(w.graphSha256,/^[a-f0-9]{64}$/);assert.equal(countJobs(f.projectId),0);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId).length,0);
  assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
  assert.equal(proposals.directorMotionTestProposalRequested('Please prepare a bounded motion test for Shot 3. Do not render yet.'),true);
  assert.equal(proposals.directorMotionTestProposalRequested('Do not prepare a bounded motion test for Shot 3.'),false);
  assert.equal(proposals.directorMotionTestProposalRequested('As the simulated filmmaker, prepare a bounded motion test for Shot 3. Do not render yet.'),true);
  assert.equal(proposals.directorMotionTestProposalRequested('As the simulated filmmaker, do not prepare a bounded motion test for Shot 3.'),false);
});

/* A FILM KEYED FROM 0 (The Last Relay's shape, 2026-12-12). The Director panel now says a Shot's number in the film beside
   its mention (`shot-mention.ts`); the proposal it records still hashes the stored key it reads "Shot N" by, so a proposal
   recorded on such a film recomputes to its recorded sha, a fresh read rebuilds that sha (which admission compares), and
   "Shot N" in an approval is still that key. Hashing the film's number would orphan every recorded proposal there. */
test('on a film keyed from 0 a recorded proposal recomputes to its recorded sha, which hashes the stored key, and an approval names that key',async()=>{
  const {stableJsonSha256}=await import('@/lib/comfy/template-parity'),{shotNumber}=await import('@/lib/projects/shot-number');
  const f=await fixture(0),project=await store.getProjectReadOnly(f.projectId),shot=project.shots.find(row=>row.id===f.shotId);
  assert.deepEqual(project.shots.map(row=>row.index).sort(),[0,4],'keys from 0, with a gap');
  assert.equal(shotNumber(shot,project.shots),1,'the board, the Editor and the Director chip\'s film number call it Shot 1');
  const recorded=(await director.readDirectorMessages(f.projectId,1000)).find(row=>row.id===f.message.id)?.conversation?.motionTestProposal;
  assert.ok(recorded,'the proposal as the conversation recorded it');
  const {proposalSha,...identity}=recorded;
  assert.equal(identity.shotIndex,0,'the recorded identity holds the stored key');
  assert.equal(stableJsonSha256(identity),proposalSha,'recomputing the recorded proposal gives its recorded sha');
  const keyed={schema:'director-motion-test-proposal-v1',projectId:f.projectId,shotId:f.shotId,shotIndex:shot.index,label:shot.label,
    sourceSha:identity.sourceSha,source:identity.source,maxNewRuns:1};
  assert.equal(stableJsonSha256(keyed),proposalSha,'the identity hashes the stored key, as every proposal recorded before this change did');
  assert.notEqual(stableJsonSha256({...keyed,shotIndex:shotNumber(shot,project.shots)}),proposalSha,'the film number would be another sha');
  assert.equal((await proposals.readDirectorMotionTestProposal(project,f.shotId)).proposalSha,proposalSha,'a fresh read rebuilds the recorded sha, which admission compares');
  const snapshot={messages:[f.message],state:{}};
  assert.deepEqual(commands.typedDirectorProductionCommand('Authorize 1 new motion Run for Shot 0.',snapshot,f.shotId,f.binding),f.command,'the Director\'s number for it');
  assert.throws(()=>commands.typedDirectorProductionCommand('Authorize 1 new motion Run for Shot 1.',snapshot,f.shotId,f.binding),/another Shot/i,
    'the film\'s number is not reinterpreted in the authority grammar');
  assert.equal(countJobs(f.projectId),0);
});

test('natural numeric approval is proposal-bound; bare assent, questions, changed source and other Shots confer no authority',async()=>{
  const f=await fixture(),snapshot={messages:[f.message],state:{}};
  for(const text of ['Authorize one Run for this proposed test.','Authorize 1 new motion Run for Shot 3.','Please authorize exactly one LTX 2.5 Run for this proposed test.'])
    assert.deepEqual(commands.typedDirectorProductionCommand(text,snapshot,f.shotId,f.binding),f.command,text);
  for(const text of ['Looks good.','Can I authorize one Run?','Authorize one Run if it is valid.','Do not authorize one Run for this proposed test.','Authorize 2 Runs for this proposed test.','Save that.','Render everything.'])
    assert.equal(commands.typedDirectorProductionCommand(text,snapshot,f.shotId,f.binding),null,text);
  assert.throws(()=>commands.typedDirectorProductionCommand('Yes.',snapshot,f.shotId,f.binding),/bare yes|exact decision/i);
  assert.throws(()=>commands.typedDirectorProductionCommand('Authorize one Run for Shot 4.',snapshot,f.shotId,f.binding),/another Shot/i);
  assert.throws(()=>commands.typedDirectorProductionCommand('Authorize one Run for this proposed test.',snapshot,f.shotId),/exact current|focused/i);
  await assert.rejects(commands.executeDirectorProductionCommand(await f.request('Looks good.'),f.overrides),/explicitly authorize/i);
  await assert.rejects(commands.executeDirectorProductionCommand(await f.request(undefined,{motionTest:{...f.binding,proposalSha:'f'.repeat(64)}}),f.overrides),/freeze/i);
  await assert.rejects(commands.executeDirectorProductionCommand(await f.request(undefined,{shotId:f.other.id,command:f.command}),f.overrides),/focuses another Shot/i);
  assert.equal(countJobs(f.projectId),0);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId).length,0);
});

test('the recorded simulated-filmmaker authorization uses its frozen proposal and shared one-Run admission without becoming an advisory conversation',async()=>{
  const f=await fixture(2),snapshot={messages:[f.message],state:{}};
  const text='As the simulated filmmaker, Authorize exactly one new LTX motion Run for Shot 2.';
  for(const wording of ['As the simulated filmmaker, Should I authorize exactly one new LTX motion Run for Shot 2?',
    'As the simulated filmmaker, Do not authorize exactly one new LTX motion Run for Shot 2.',
    'As the simulated filmmaker, Authorize exactly two new LTX motion Runs for Shot 2.',
    'As the simulated filmmaker, Authorize exactly 2 new LTX motion Runs for Shot 2.']){
    assert.equal(commands.directorProductionClipAuthorizationRequested(wording),false,wording);
    assert.equal(commands.typedDirectorProductionCommand(wording,snapshot,f.shotId,f.binding),null,wording);
    await assert.rejects(commands.executeDirectorProductionCommand(await f.request(wording),f.overrides),/explicitly authorize/i);
  }
  assert.equal(countJobs(f.projectId),0);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId).length,0);
  assert.equal(commands.directorProductionClipAuthorizationRequested(text),true);
  assert.deepEqual(commands.typedDirectorProductionCommand(text,snapshot,f.shotId,f.binding),f.command);
  await assert.rejects(commands.executeDirectorProductionCommand(await f.request(text,{motionTest:{...f.binding,proposalSha:'f'.repeat(64)}}),f.overrides),/freeze/i);
  assert.equal(countJobs(f.projectId),0);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId).length,0);
  const request=await f.request(text),result=await commands.executeDirectorProductionCommand(request,f.overrides);
  try{
    const job=jobs.getJob(result.runId),receipt=readGenerationReceipt(result.runId),grant=budgets.readDirectorProductionClipAuthorizations(f.projectId)[0];
    assert.equal(job.payload.referenceSnapshot.rawPrompt,f.shot.motionPrompt);assert.deepEqual(job.payload.referenceSnapshot.sourceKeyframeIdentity,f.proposal.source.execution.sourceKeyframeIdentity);
    assert.equal(receipt.run.id,result.runId);assert.equal(grant.proposalMessageId,f.message.id);assert.equal(grant.proposalSha,f.proposal.proposalSha);
    assert.deepEqual([grant.maxNewRuns,grant.usedRuns,grant.remainingNewRuns],[1,1,0]);assert.equal(countJobs(f.projectId),1);assert.equal(f.starts(),1);
    assert.equal((await commands.executeDirectorProductionCommand(request,f.overrides)).runId,result.runId);
    assert.equal(countJobs(f.projectId),1);assert.equal(f.starts(),1);
  }finally{fail(result.runId);}
});

test('one conversational approval uses actual shared LTX admission, receipt and worker seam; refresh and replay cannot create another Run',async()=>{
  const f=await fixture(),before=await store.getProjectReadOnly(f.projectId),request=await f.request(),result=await commands.executeDirectorProductionCommand(request,f.overrides);
  try{
    const job=jobs.getJob(result.runId),snapshot=job.payload.referenceSnapshot,receipt=readGenerationReceipt(job.id);
    assert.equal(countJobs(f.projectId),1);assert.equal(f.starts(),1);assert.equal(job.status,'queued');assert.equal(job.stage,'clip');assert.equal(snapshot.rawPrompt,f.shot.motionPrompt);
    assert.deepEqual(snapshot.sourceKeyframe,f.shot.keyframe);assert.deepEqual(snapshot.sourceKeyframeIdentity,f.proposal.source.execution.sourceKeyframeIdentity);
    assert.equal(snapshot.intent.runEvidence.currentInputs.workflowPackage.artifactId,f.proposal.source.workflow.packageId);assert.equal(receipt.status,'available');
    let reading=budgets.readDirectorProductionClipAuthorizations(f.projectId)[0];assert.deepEqual([reading.maxNewRuns,reading.usedRuns,reading.remainingNewRuns],[1,1,0]);
    assert.equal(reading.reservations[0].runId,result.runId);
    const replay=await commands.executeDirectorProductionCommand(request,f.overrides);assert.equal(replay.runId,result.runId);assert.equal(f.starts(),1);assert.equal(countJobs(f.projectId),1);
    const current=await store.getProjectReadOnly(f.projectId);assert.deepEqual(current.shots[0].keyframe,before.shots[0].keyframe);assert.deepEqual(current.shots[0].stillDirection,before.shots[0].stillDirection);
    assert.equal(current.shots[0].seed,before.shots[0].seed);assert.deepEqual(current.shots[1],before.shots[1]);
    fail(result.runId);
    const replayFailed=await commands.executeDirectorProductionCommand(request,f.overrides);assert.equal(replayFailed.runId,result.runId);assert.equal(countJobs(f.projectId),1);assert.equal(f.starts(),1,'failed Run replay cannot silently retry');
    await store.updateShot(f.projectId,f.shotId,{motionPrompt:'A later unsaved-for-this-test motion change.'});
    const historicalReplay=await commands.executeDirectorProductionCommand(request,f.overrides);assert.equal(historicalReplay.runId,result.runId,'same request reads its historical exact Run after source edits');
    reading=budgets.readDirectorProductionClipAuthorizations(f.projectId)[0];assert.equal(reading.usedRuns,1);
  }finally{fail(result.runId);}
});

test('changed motion, clip seed, duration, opening Run or image bytes fails before creating a grant or Run',async()=>{
  for(const change of [f=>store.updateShot(f.projectId,f.shotId,{motionPrompt:'Changed action.'}),f=>store.updateShot(f.projectId,f.shotId,{motionSeed:f.shot.seed+1}),
    f=>store.updateShot(f.projectId,f.shotId,{durationSeconds:6}),f=>fs.writeFile(f.file,'Changed bytes at the same opening locator.'),async f=>{
      const db=JSON.parse(await fs.readFile(path.join(data,'db.json'),'utf8'));db.projects[0].shots[0].keyframeRunId=randomUUID();await fs.writeFile(path.join(data,'db.json'),JSON.stringify(db));
    }]){
    const f=await fixture(),request=await f.request();await change(f);
    await assert.rejects(commands.executeDirectorProductionCommand(request,f.overrides),/changed|current source/i);
    assert.equal(countJobs(f.projectId),0);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId).length,0);
  }
});

test('concurrent replay admits one Run, and an exhausted unrelated still grant does not consume this motion allowance',async()=>{
  const f=await fixture(),request=await f.request(),actor=await director.appendDirectorMessage(f.projectId,{role:'user',shotId:null,shotLabel:null,text:'Synthetic unrelated still budget.'});
  const still=budgets.createDirectorProductionStillAuthorization({projectId:f.projectId,requestId:'unrelated-still',userMessageId:actor.id,maxNewRuns:1,
    targets:[{shotId:'unrelated',sourceSha:'a'.repeat(64),directionRevision:'b'.repeat(64)}]});
  budgets.reserveProductionStill({projectId:f.projectId,authorizationId:still.authorizationId,authorizationSha:still.authorizationSha,requestId:'spent-still',runId:randomUUID(),shotId:'unrelated',sourceSha:'a'.repeat(64),directionRevision:'b'.repeat(64)});
  const results=await Promise.all([commands.executeDirectorProductionCommand(request,f.overrides),commands.executeDirectorProductionCommand(request,f.overrides)]);
  try{
    assert.equal(results[0].runId,results[1].runId);assert.equal(countJobs(f.projectId),1);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId)[0].usedRuns,1);
    assert.equal(budgets.readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns,1);assert.ok(f.starts()>=1);
  }finally{fail(results[0].runId);}
});

test('Run charge rollback, exhausted-group refusal and bounded replay-safe increments remain in the existing ledger owner',async()=>{
  const f=await fixture(),request=await f.request();
  const grant=budgets.createDirectorProductionClipAuthorization({projectId:f.projectId,requestId:request.requestId,userMessageId:request.userMessageId,maxNewRuns:1,
    shotId:f.shotId,sourceSha:f.proposal.sourceSha,proposalMessageId:f.message.id,proposalSha:f.proposal.proposalSha});
  const first=grantInput(f,grant,'first');
  assert.throws(()=>planningTransaction(()=>{budgets.reserveProductionClipInCurrentTransaction(first);throw Error('synthetic receipt failure');}),/receipt failure/);
  assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId)[0].usedRuns,0);
  planningTransaction(()=>budgets.reserveProductionClipInCurrentTransaction(first));
  assert.throws(()=>planningTransaction(()=>budgets.reserveProductionClipInCurrentTransaction(grantInput(f,grant,'second'))),/exhausted/i);
  const extraActor=await director.appendDirectorMessage(f.projectId,{role:'user',shotId:null,shotLabel:null,text:'Authorize one additional new Run for the same exact synthetic clip source.'});
  const increment={projectId:f.projectId,kind:'production-clips',authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,requestId:'extra-one',userMessageId:extraActor.id,additionalNewRuns:1};
  const added=budgets.appendDirectorExecutionBudgetIncrement(increment);assert.deepEqual(budgets.appendDirectorExecutionBudgetIncrement(increment),added);
  const after=budgets.readDirectorProductionClipAuthorizations(f.projectId)[0];assert.deepEqual([after.maxNewRuns,after.effectiveMaxNewRuns,after.usedRuns,after.remainingNewRuns],[1,2,1,1]);
  assert.equal(countJobs(f.projectId),0,'budget increments never generate anything');
});


test('lost acknowledgement before Shot claim resumes the same admitting Run through the canonical reconciler',async()=>{
  const f=await fixture(),request=await f.request();
  const crash={enqueueMotion:args=>render.enqueueRenderStageJob(args,{startGpuWorker(){assert.fail('The interrupted admission must not start rendering');},beforePersistShotClaim(){throw Error('Synthetic process loss before activation');}})};
  await assert.rejects(commands.executeDirectorProductionCommand(request,crash),/process loss before activation/);
  const grant=budgets.readDirectorProductionClipAuthorizations(f.projectId)[0],runId=grant.reservations[0].runId;
  assert.equal(grant.usedRuns,1);assert.equal(jobs.getJob(runId).status,'admitting');assert.equal(countJobs(f.projectId),1);
  const resumed=await commands.executeDirectorProductionCommand(request,f.overrides);
  try{assert.equal(resumed.runId,runId);assert.equal(jobs.getJob(runId).status,'queued');assert.equal(countJobs(f.projectId),1);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId)[0].usedRuns,1);assert.equal(f.starts(),1);}
  finally{fail(runId);}
});

test('canonical Director pending replay returns its admitted Run after a newer read-only proposal, without reauthorizing or rendering',async()=>{
  const f=await fixture(2),request=await f.request('As the simulated filmmaker, Authorize exactly one new LTX motion Run for Shot 2.'),admitted=await commands.executeDirectorProductionCommand(request,f.overrides);
  try{
    const original=director.readDirectorMotionDraftRequest(f.projectId,request.requestId);
    assert.equal(original.state,'pending','simulate the process losing its acknowledgement after admission committed');
    const next=await proposals.readDirectorMotionTestProposal(await store.getProjectReadOnly(f.projectId),f.shotId);
    const newer=await director.appendDirectorMessage(f.projectId,{role:'assistant',shotId:f.shotId,shotLabel:f.shot.label,text:proposals.motionTestProposalText(next),conversation:{kind:'reply',source:'system',motionTestProposal:next}},undefined,{id:randomUUID(),ts:new Date(Date.parse(f.message.ts)+1000).toISOString()});
    const {POST}=await import('@/app/api/projects/[projectId]/director/route');
    const post=body=>POST(new Request(`http://localhost/api/projects/${f.projectId}/director`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),{params:Promise.resolve({projectId:f.projectId})});
    const response=await post(original.input),result=await response.json();
    assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.operation.runId,admitted.runId);
    assert.equal(countJobs(f.projectId),1);assert.equal(f.starts(),1,'the replay reaches the existing Run without another worker start');
    const grant=budgets.readDirectorProductionClipAuthorizations(f.projectId);assert.equal(grant.length,1);assert.equal(grant[0].usedRuns,1);assert.equal(grant[0].proposalMessageId,f.message.id);
    assert.equal(director.readDirectorMotionDraftRequest(f.projectId,request.requestId).state,'complete');
    const replay=await post(original.input),replayed=await replay.json();assert.equal(replay.status,200);assert.equal(replayed.replayed,true);assert.equal(replayed.operation.runId,admitted.runId);
    const changed=await post({...original.input,motionTest:{...f.binding,messageId:newer.id}});assert.equal(changed.status,409,'same request identity cannot be rebound to the newer proposal');
    assert.equal(countJobs(f.projectId),1);assert.equal((await director.readDirectorMessages(f.projectId,1000)).filter(row=>row.id===request.userMessageId).length,1);
  }finally{fail(admitted.runId);}
});

test('pending Director approval with no admitted Run still refuses a superseded proposal',async()=>{
  const f=await fixture(),request=await f.request(),original=director.readDirectorMotionDraftRequest(f.projectId,request.requestId);
  await director.appendDirectorMessage(f.projectId,{role:'assistant',shotId:f.shotId,shotLabel:f.shot.label,text:proposals.motionTestProposalText(f.proposal),conversation:{kind:'reply',source:'system',motionTestProposal:f.proposal}},undefined,{id:randomUUID(),ts:new Date(Date.parse(f.message.ts)+1000).toISOString()});
  const {POST}=await import('@/app/api/projects/[projectId]/director/route');
  const response=await POST(new Request(`http://localhost/api/projects/${f.projectId}/director`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(original.input)}),{params:Promise.resolve({projectId:f.projectId})});
  const result=await response.json();assert.equal(response.status,409,JSON.stringify(result));assert.match(result.error,/current displayed.*changed/i);
  assert.equal(countJobs(f.projectId),0);assert.equal(budgets.readDirectorProductionClipAuthorizations(f.projectId).length,0);assert.equal(f.starts(),0);
});

test('r11: another take is a new variation with its own seed, shown, bound to the authorized Run, and the Shot keeps its seed; a changed seed is refused',async()=>{
  const f=await fixture();
  const before=await store.getProjectReadOnly(f.projectId);
  const choice={choice:'variation',seed:1234567,previousSeed:f.shot.seed};
  const proposal=await proposals.readDirectorMotionTestProposal(before,f.shotId,choice);
  assert.equal(proposal.source.execution.seed,1234567);assert.deepEqual(proposal.seedChoice,choice);
  assert.notEqual(proposal.proposalSha,f.proposal.proposalSha,'the seed is committed to the proposal');
  assert.match(proposals.motionTestProposalText(proposal),/Seed 1234567;[\s\S]*a new variation: seed 1234567 was drawn for it \(the current take used seed 489287655\)/);
  const message=await director.appendDirectorMessage(f.projectId,{role:'assistant',shotId:f.shotId,shotLabel:f.shot.label,text:proposals.motionTestProposalText(proposal),conversation:{kind:'reply',source:'system',motionTestProposal:proposal}});
  const requestId=randomUUID(),text=proposals.DIRECTOR_MOTION_TEST_AUTHORIZE_TEXT,binding={messageId:message.id,proposalSha:proposal.proposalSha,shotId:f.shotId};
  assert.ok(commands.directorProductionClipAuthorizationRequested(text),'the button sends the owner\'s own sentence');
  const recorded=director.beginDirectorRequest(f.projectId,requestId,{requestId,text,shotId:f.shotId,motionTest:binding});
  const user=await director.appendDirectorMessage(f.projectId,{role:'user',shotId:f.shotId,shotLabel:f.shot.label,text},undefined,{id:`${recorded.id}:user`});
  const command={kind:'authorize-production-clip',proposalMessageId:message.id,proposalSha:proposal.proposalSha,shotId:f.shotId,maxNewRuns:1};
  const result=await commands.executeDirectorProductionCommand({projectId:f.projectId,requestId,userMessageId:user.id,command},f.overrides);
  try{
    const job=jobs.getJob(result.runId);
    assert.equal(job.payload.referenceSnapshot.seed,1234567,'the Run renders with the reviewed variation seed');
    assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].seed,before.shots[0].seed,'the Shot keeps its own seed');
  }finally{fail(result.runId);}
  /* A seed that is not the reviewed one cannot be admitted: the re-read proposal no longer hashes to the authorization. */
  const f2=await fixture(),p2=await proposals.readDirectorMotionTestProposal(await store.getProjectReadOnly(f2.projectId),f2.shotId,{choice:'variation',seed:77,previousSeed:null});
  await assert.rejects(render.enqueueRenderStageJob({projectId:f2.projectId,shotId:f2.shotId,stage:'clip',lane:'ltx-template-reference',directorProposalSeed:{choice:'variation',seed:78,previousSeed:null},
    directorAuthorization:{authorizationId:'x',authorizationSha:'0'.repeat(64),requestId:randomUUID(),sourceSha:p2.sourceSha,proposalMessageId:'m',proposalSha:p2.proposalSha}},{startGpuWorker(){}}),/changed|authoriz/i);
});

/* ── A SHOT'S STILL AND CLIP HAVE THEIR OWN SEEDS (owner, 2026-12-01). One `seed` drove both, so Motion's new variation also
   changed the seed the next still was drawn from. A Shot recorded before has no `motionSeed`: its clip seed is its `seed`. ── */
test('a new still seed leaves the next clip on the seed it had: the reviewed proposal still admits, and renders that seed',async()=>{
  const f=await fixture(),request=await f.request();
  await store.updateShot(f.projectId,f.shotId,{seed:f.shot.seed+1});
  const shot=(await store.getProjectReadOnly(f.projectId)).shots[0];
  assert.deepEqual([shot.seed,shot.motionSeed],[f.shot.seed+1,f.shot.seed],'the clip seed is pinned at its value before the still changed');
  const result=await commands.executeDirectorProductionCommand(request,f.overrides);
  try{
    const job=jobs.getJob(result.runId);
    assert.equal(job.payload.referenceSnapshot.seed,f.shot.seed,'the clip renders with the seed it had');
    assert.equal(job.payload.sourceSeed,f.shot.seed);
  }finally{fail(result.runId);}
});

test('a new clip seed leaves the still seed alone, and the artist\'s Re-animate renders the clip seed',async()=>{
  const f=await fixture();
  await store.updateShot(f.projectId,f.shotId,{motionSeed:777});
  const shot=(await store.getProjectReadOnly(f.projectId)).shots[0];
  assert.deepEqual([shot.seed,shot.motionSeed],[f.shot.seed,777]);
  assert.equal((await proposals.readDirectorMotionTestProposal(await store.getProjectReadOnly(f.projectId),f.shotId)).source.execution.seed,777,'the Director proposes the clip seed');
  const admitted=await render.enqueueRenderStageJob({projectId:f.projectId,shotId:f.shotId,stage:'clip',lane:'ltx-template-reference'},{startGpuWorker(){}});
  const runId=admitted.jobId;
  try{
    const job=jobs.getJob(runId);
    assert.deepEqual([job.payload.referenceSnapshot.seed,job.payload.sourceSeed],[777,777]);
    assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].seed,f.shot.seed,'the still seed is unchanged');
  }finally{fail(runId);}
});

/* ── THE TRAINED-ADAPTER LANE FROM THE CONVERSATION (owner, 2026-12-01: 30 of take 7's 40 Shots are on it, and the Director
   could prepare a take for none of them). The proposal binds the Shot's recorded adapter; admission, the same owner as
   Re-animate, freezes the same one; a change between them refuses; nothing is rendered on the plain lane instead. ── */
const adapterStore=await import('@/lib/adapters/adapter-store'),{adapterLocator,adapterLoraName}=await import('@/lib/adapters/adapter-registry');
const ADAPTER_SHA='d2'.repeat(32);
function registerAdapter(state='available'){
  if(adapterStore.readAdapter(ADAPTER_SHA))return adapterStore.readAdapter(ADAPTER_SHA);
  return adapterStore.insertAdapter({sha256:ADAPTER_SHA,byteLength:327_287_760,locator:adapterLocator(ADAPTER_SHA),subject:'Bandwidth',engineFamily:'ltx25-22b',
    baseSha256:'2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b',trigger:'bndwdth',licence:'ltx-2.x-community',state,stateReason:'test',stateChangedAt:'2026-11-20T00:00:00.000Z',
    provenance:{path:'synthetic.safetensors',trainingRunId:'synthetic',checkpointStep:2000,datasetSha256:null,recipeSha256:null},
    header:{headerLength:132040,tensors:960,ranks:[32],dtypes:['BF16'],targets:480,audioTargets:0,metadata:{}},keyMap:{source:'test',bases:[]},importedAt:'2026-11-20T00:00:00.000Z'});
}
const ADAPTER_MOTION='bndwdth waits. Tall golden wheat stalks sway gently in the summer heat.';
const adapterShot=()=>({ltxPackageId:'ltx25-i2v-two-stage-adapter',motionPrompt:ADAPTER_MOTION,
  film:{draftInstructions:{version:1,composerVersion:'film-panel@8',still:'A woman at the wheat.',motion:ADAPTER_MOTION,adapter:{sha256:ADAPTER_SHA,subject:'Bandwidth',trigger:'bndwdth',strength:1}}}});

test('an adapter-lane Shot gets a proposal bound to its recorded adapter, and the one authorized Run renders exactly that adapter on that lane',async()=>{
  registerAdapter();
  const f=await fixture(3,adapterShot());
  const a=f.proposal.source.adapter;
  assert.deepEqual(a,{sha256:ADAPTER_SHA,byteLength:327_287_760,loraName:adapterLoraName(ADAPTER_SHA),strength:1,subject:'Bandwidth',trigger:'bndwdth'});
  assert.equal(f.proposal.source.workflow.packageId,'ltx25-i2v-two-stage-adapter-crf12','the adapter lane, as this machine executes it; never the plain lane');
  assert.match(proposals.motionTestProposalText(f.proposal),/with the trained adapter Bandwidth's trained LoRA · trigger “bndwdth” · d2d2d2d2d2d2 · strength 1/);
  const request=await f.request(),result=await commands.executeDirectorProductionCommand(request,f.overrides);
  try{
    const snapshot=jobs.getJob(result.runId).payload.referenceSnapshot,inputs=snapshot.intent.runEvidence.currentInputs;
    assert.equal(inputs.workflowPackage.artifactId,'ltx25-i2v-two-stage-adapter-crf12');
    assert.deepEqual([inputs.adapter.sha256,inputs.adapter.loraName,inputs.adapter.strength,inputs.adapter.trigger],[ADAPTER_SHA,a.loraName,1,'bndwdth']);
    assert.equal(snapshot.rawPrompt,ADAPTER_MOTION,'the words, unchanged');
    assert.equal(snapshot.seed,f.shot.seed);
    /* The comparison is what holds the Run to the proposal: a different adapter strength is refused. */
    assert.throws(()=>proposals.assertDirectorMotionTestSnapshot({...f.proposal,source:{...f.proposal.source,adapter:{...a,strength:0.8}}},snapshot),/exact proposed motion inputs changed/);
    assert.throws(()=>proposals.assertDirectorMotionTestSnapshot({...f.proposal,source:{...f.proposal.source,adapter:undefined}},snapshot),/exact proposed motion inputs changed/);
  }finally{fail(result.runId);}
});

test('an adapter-lane proposal is refused, never moved to another lane, when the adapter is retired or the words lost its trigger; other lanes say what they need',async()=>{
  registerAdapter();
  const noTrigger=await fixture(3,{...adapterShot(),motionPrompt:'She waits. Tall golden wheat stalks sway gently in the summer heat.'}).catch(error=>error);
  assert.match(String(noTrigger.message),/no longer carry “bndwdth”.*no take is prepared/);
  adapterStore.setAdapterState(ADAPTER_SHA,'retired','test');
  try{
    const retired=await fixture(3,adapterShot()).catch(error=>error);
    assert.match(String(retired.message),/retired; only an available adapter renders.*no take is prepared without that adapter/);
  }finally{adapterStore.setAdapterState(ADAPTER_SHA,'available','test');}
  const bridge=await fixture(3,{ltxPackageId:'ltx25-i2v-bridge'}).catch(error=>error);
  assert.match(String(bridge.message),/^I can't prepare a take for Shot 3 from this conversation: it animates with .*first-and-last frame.*, whose take also depends on its end frame, which a proposal from this conversation does not bind yet\. Nothing was prepared\. New variation in Motion renders it/);
  assert.equal(proposals.directorMotionProposalLaneRefusal('ltx25-i2v-two-stage-crf12'),null,"a lane's CRF-12 revision is the lane");
  assert.equal(proposals.directorMotionProposalLaneRefusal('ltx25-i2v-two-stage-adapter-crf12'),null);
});
