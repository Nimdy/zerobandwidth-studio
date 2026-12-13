import {test,after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {mkProject,mkShot,ref} from "./helpers.mjs";
import {artistDirection} from "./artist-direction-fixture.mjs";

const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),"director-motion-planning-")),data=path.join(sandbox,"data"),output=path.join(sandbox,"output");
process.env.ZB_TEST_PROJECT_DATA_DIR=data;process.env.ZB_TEST_INGREDIENTS_DATA_DIR=data;process.env.COCKPIT_DB_PATH=path.join(data,"cockpit.db");process.env.COMFY_OUTPUT_DIR=output;
await fs.mkdir(data,{recursive:true});await fs.mkdir(output,{recursive:true});
const store=await import("@/lib/projects/store"),director=await import("@/lib/projects/director"),jobs=await import("@/lib/projects/planning/job-store");
const artifacts=await import("@/lib/projects/planning/artifact-store"),planning=await import("@/lib/director/motion-planning-server");
const {cockpitDb}=await import("@/lib/server/sqlite"),{planningInputsSha,planningInputsWithGuidance}=await import("@/lib/projects/planning/staleness");
const {abandonPlanningRunnerForTests}=await import("@/lib/projects/planning/runner");
const {issueLtxI2vPromptCandidate}=await import("@/lib/projects/prompt-candidate-server");
const {readRoomPass}=await import("@/lib/brain/room-pass");
const observedFailures=JSON.parse(await fs.readFile(new URL("./fixtures/director-motion-field-authoring-failures.json",import.meta.url),"utf8")).drafts;
after(async()=>{abandonPlanningRunnerForTests();await fs.rm(sandbox,{recursive:true,force:true});});
const MODEL="Qwen3.6-35B-A3B-Q4_K_M.gguf";
const fields={initialFraming:{mode:"source-owned"},action:{mode:"text",text:"The human bends his knees, lowering slowly and stopping his fingertips with a visible gap above the crystal."},
  interaction:{mode:"text",text:"The light form remains separate to his right at its established height."},performance:{mode:"not-applicable"},camera:{mode:"text",text:"The view eases slightly forward, ending with both subjects and the crystal visible."},audio:{mode:"not-applicable"},atmosphere:{mode:"source-owned"}};
const raw={reply:"Review this proposed movement before saving. Framing language is guidance and no render is authorized.",motionProposal:{fields}};
/* A claim-checker hit replaces the specialist's explanation with this fixed sentence (S1 review M1); the draft is kept. */
const HELD_REPLY="Review this proposed motion before saving. Its explanation is not shown because it stated something about the project that its records do not show.";

test("one-shot admission reuses its completed request job while ordinary planning still permits fresh jobs",()=>{
  const input={projectId:randomUUID(),stage:"director-motion-draft",key:randomUUID(),inputsSha:"a".repeat(64),passVersion:"director-motion-draft@1",reuseExisting:true};
  const first=jobs.createPlanningJob(input);
  assert.equal(jobs.createPlanningJob(input).id,first.id,"an active observer gets the same job");
  const owner=randomUUID(),claimed=jobs.claimNextPlanningJob(owner,{stages:[input.stage],foreignFreshAfter:"9999-01-01T00:00:00.000Z"});
  assert.equal(claimed.job.id,first.id);
  artifacts.planningTransaction(()=>{
    const artifact=artifacts.insertPlanningArtifactInTransaction({projectId:input.projectId,kind:"director.motion-draft",key:input.key,schemaVersion:1,passVersion:input.passVersion,inputs:{},content:{},origin:"brain",planningJobId:first.id},"draft");
    assert.equal(jobs.settlePlanningJobInTransaction(first.id,owner,{status:"done",artifactId:artifact.id}),true);
  });
  assert.equal(jobs.createPlanningJob(input).id,first.id,"a terminal job cannot be admitted a second time");
  assert.equal(jobs.listPlanningJobs(input.projectId,{stage:input.stage,key:input.key}).length,1);
  const next=jobs.createPlanningJob({...input,reuseExisting:false});assert.notEqual(next.id,first.id);
  jobs.cancelPlanningJob(next.id);
});

async function fixture(extra={}){
  const id=randomUUID(),keyframe=ref(`${id}.png`,"motion-planner");await fs.mkdir(path.join(output,keyframe.subfolder),{recursive:true});
  const file=path.join(output,keyframe.subfolder,keyframe.filename);await fs.writeFile(file,"immutable synthetic opening bytes");
  const shot={...mkShot({id:randomUUID(),index:3,label:"Instability",prompt:"An accepted view of a human and a hovering light form.",keyframe,castMemberIds:["a","b"]}),
    motionPrompt:"The human watches the crystal while the light form ripples.",stillDirection:artistDirection([],"The human stands left and the light form hovers right."),updatedAt:"2026-10-20T12:00:00.000Z"};
  const following={...mkShot({id:randomUUID(),index:4,label:"Guidance",prompt:"The light form beside the reaching hand."}),motionPrompt:"The light form guides the human's hand.",updatedAt:shot.updatedAt};
  const project=mkProject([shot,following],{id,name:"A synthetic crystal story",kind:"visual",castPolicy:"ensemble",treatment:"A human approaches a crystal; a light form guides the hand afterward.",castDescriptors:{a:{name:"Arin"},b:{name:"Luma"}}});
  await fs.writeFile(path.join(data,"db.json"),JSON.stringify({projects:[project],__itemsMigrated:true}));
  const input={projectId:id,shotId:shot.id,requestId:randomUUID(),userMessageId:randomUUID(),text:extra.feedback??"Please prepare a corrected motion instruction for Shot 3; the human lowers and pauses before contact. Only Shot 4 guides the hand."};
  let previous;
  if(extra.feedback){
    const issued=await issueLtxI2vPromptCandidate(id,shot.id,{fields:extra.previousFields??fields});assert.equal(issued.outcome,"issued");
    previous=await director.appendDirectorMessage(id,{role:"assistant",shotId:shot.id,shotLabel:shot.label,text:"Review this unsaved motion proposal.",
      conversation:{kind:"reply",source:"planner",motionCandidate:issued.candidate}},undefined,{id:randomUUID(),ts:"2026-10-20T12:00:01.000Z"});
    input.revisionOfMessageId=previous.id;
    await director.appendDirectorMessage(id,{role:"user",shotId:shot.id,shotLabel:shot.label,text:input.text},undefined,{id:input.userMessageId,ts:"2026-10-20T12:00:02.000Z"});
  }
  director.beginDirectorRequest(id,input.requestId,{text:input.text,shotId:shot.id,requestId:input.requestId});
  let calls=0,starts=0;const captured=[];
  const deps={profile:()=>"dgx-spark",model:async()=>MODEL,production:async project=>extra.production?.(project),tokens:async messages=>Math.ceil(messages.map(row=>row.content).join("\n").length/4),wake:()=>{},wait:async()=>{throw new Error("This fixture observes only settled jobs.");},
    brain:async(messages,options)=>{calls++;captured.push({messages,options});await extra.during?.();
      const text=JSON.stringify(extra.raws?extra.raws[Math.min(calls-1,extra.raws.length-1)]:extra.raw??raw);options.onResult?.({text,role:extra.role??"planner",endpoint:"fixture",model:extra.model??MODEL,finishReason:extra.truncated?"length":"stop",truncated:extra.truncated?"length":null,reasoning:null,reasoningTokens:0});return text;}};
  if(extra.feedback){await assert.rejects(planning.executeDirectorMotionDraft(input,deps),/fixture observes only settled/);}
  else{
    const source=await planning.directorMotionDraftSource(await store.getProjectReadOnly(id),shot.id);
    /* r12: a semantic admission needs its reading on record (the Room Pass the route recorded); one stub call writes it. */
    let admittedBy;
    if(extra.semantic){
      const {startRoomPass}=await import("@/lib/brain/room-pass");
      const reading=startRoomPass({pass:"director",projectId:id},{brain:deps.brain});await reading.chat([{role:"user",content:"reading"}],{role:"planner"});
      reading.finish({status:"ok",summary:"the reading",result:{reading:{operation:"revise-motion",shot:3}}});
      admittedBy={kind:"semantic",roomPassId:reading.id,model:MODEL,...extra.semantic};
    }
    director.bindDirectorMotionDraftRequest(id,input.requestId,{shotId:shot.id,sourceSha:source.sourceSha,userMessageId:input.userMessageId,...(admittedBy?{admittedBy}:{})});
  }
  const pass=planning.createDirectorMotionPlanningPass(deps),declared=await pass.inputs(project,input.requestId);
  const queued=jobs.createPlanningJob({projectId:id,stage:planning.DIRECTOR_MOTION_DRAFT_STAGE,key:input.requestId,inputsSha:planningInputsSha(planningInputsWithGuidance(declared,planning.DIRECTOR_MOTION_DRAFT_STAGE,input.requestId,input.text)),passVersion:pass.passVersion,note:input.text,reuseExisting:!!extra.feedback});
  const runnerId=randomUUID();const claim=jobs.claimNextPlanningJob(runnerId,{stages:[planning.DIRECTOR_MOTION_DRAFT_STAGE],foreignFreshAfter:"9999-01-01T00:00:00.000Z"});assert.equal(claim.job.id,queued.id);
  const abort=new AbortController();
  function context(job=jobs.getPlanningJob(queued.id)){return {jobId:job.id,jobAttempt:job.attempts,stage:job.stage,projectId:id,project,key:input.requestId,inputs:planningInputsWithGuidance(declared,job.stage,job.key,job.note),note:job.note,readInput:()=>null,signal:abort.signal,ensurePlanner:async()=>{starts++;if(extra.hold)throw new Error("Planner held for active renders.");}};}
  async function settle(result,owner=runnerId){return artifacts.planningTransaction(()=>{
    const artifact=artifacts.insertPlanningArtifactInTransaction({projectId:id,kind:pass.kind,key:input.requestId,schemaVersion:1,passVersion:pass.passVersion,inputs:context().inputs,content:result.content,origin:"brain",planningJobId:queued.id,model:result.model,roomPassId:result.roomPassId},"draft");
    assert.equal(jobs.settlePlanningJobInTransaction(queued.id,owner,{status:"done",artifactId:artifact.id}),true);return artifact;});}
  async function countCandidates(){return JSON.parse(await fs.readFile(path.join(data,"db.json"),"utf8")).promptCandidates?.length??0;}
  return {project,input,shot,following,file,pass,deps,queued,runnerId,abort,context,settle,countCandidates,captured,previous,calls:()=>calls,starts:()=>starts};
}

test("one governed Planner completion settles a draft before stable Guided issuance and replay",async()=>{
  const f=await fixture(),before=await store.getProjectReadOnly(f.project.id);
  const result=await f.pass.run(f.context());assert.equal(f.calls(),1);assert.equal(f.starts(),1);assert.equal(await f.countCandidates(),0,"the running pass never issues an actionable candidate");
  const call=f.captured[0];assert.equal(call.options.role,"planner");assert.ok(call.options.jsonSchema);assert.equal(call.options.thinking,false);
  const words=call.messages.map(row=>row.content).join("\n");assert.ok(words.includes(f.input.text));assert.ok(words.includes(f.shot.motionPrompt));assert.ok(words.includes(f.following.motionPrompt));assert.ok(words.includes(f.shot.stillDirection.exactInstruction));
  const artifact=await f.settle(result);assert.equal(artifact.status,"draft");
  const a=await planning.executeDirectorMotionDraft(f.input,f.deps),b=await planning.executeDirectorMotionDraft(f.input,f.deps);
  assert.equal(a.source,"director");assert.deepEqual(b.motionCandidate,a.motionCandidate);assert.equal(a.motionCandidate.id,f.queued.id);assert.equal(a.motionCandidate.issuedAt,f.queued.createdAt);
  assert.deepEqual(a.motionCandidate.sourceFields,fields);assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),1);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id),before);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.project.id).n,0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM planning_artifacts WHERE project_id = ? AND status = 'accepted'").get(f.project.id).n,0);
});

test("ordinary feedback freezes the authoritative prior candidate and supplies its exact fields to one specialist call",async()=>{
  const f=await fixture({feedback:"That still repeats the framing. Please fix that. Keep his hand visibly short of the crystal. Preserve continuity with Shot 4.",previousFields:observedFailures[1].fields});
  const before=await store.getProjectReadOnly(f.project.id),binding=director.readDirectorMotionDraftRequest(f.project.id,f.input.requestId).motionDraft;
  assert.deepEqual(binding.revisionOf,{messageId:f.previous.id,candidateId:f.previous.conversation.motionCandidate.id,candidateSha256:f.previous.conversation.motionCandidate.candidateSha256});
  const result=await f.pass.run(f.context());assert.equal(f.calls(),1);
  const words=f.captured[0].messages.map(row=>row.content).join("\n");
  assert.ok(words.includes(JSON.stringify(observedFailures[1].fields)));assert.ok(words.includes(f.previous.conversation.motionCandidate.motionPrompt));
  assert.ok(await f.deps.tokens(f.captured[0].messages)<=4096,"the prior fields and exact text fit the existing whole-focus budget");
  await f.settle(result);
  const a=await planning.executeDirectorMotionDraft(f.input,f.deps),b=await planning.executeDirectorMotionDraft(f.input,f.deps);
  assert.equal(a.source,"director");assert.deepEqual(a.motionCandidate,b.motionCandidate);assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),2);
  const previous=await store.readStoredLtxI2vPromptCandidate(f.previous.conversation.motionCandidate.id);
  assert.deepEqual(previous.candidate,f.previous.conversation.motionCandidate,"the historical failed authoring is preserved verbatim");
  assert.deepEqual(await store.getProjectReadOnly(f.project.id),before);
});

test("feedback cannot revise a candidate after its saved Shot source changes",async()=>{
  const f=await fixture({feedback:"Please fix that. Keep the hand short of the crystal."});
  await store.updateShot(f.project.id,f.shot.id,{motionPrompt:"A newer saved motion instruction."});
  await assert.rejects(f.pass.run(f.context()),/no longer matches|changed|rebound/i);
  assert.equal(f.calls(),0);assert.equal(await f.countCandidates(),1);jobs.cancelPlanningJob(f.queued.id);
});

test("both observed duplicate-camera drafts preserve their raw failed Room answer and issue no candidate or reroll",async()=>{
  for(const failure of observedFailures){
    const answer={reply:"Review the proposed movement before saving.",motionProposal:{fields:failure.fields}},f=await fixture({raw:answer});
    let refusal;try{await f.pass.run(f.context());}catch(error){refusal=error.message;}
    assert.match(refusal??"",/repeated.*camera sentence|camera sentence.*repeated/i,failure.label);
    assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0);
    const request=director.readDirectorMotionDraftRequest(f.project.id,f.input.requestId),rows=readRoomPass(f.project.id,request.motionDraft.inference.roomPassId);
    assert.equal(rows.length,1);assert.equal(rows[0].answer,JSON.stringify(answer));
    assert.equal(artifacts.planningTransaction(()=>jobs.settlePlanningJobInTransaction(f.queued.id,f.runnerId,{status:"failed",error:refusal})),true);
    const a=await planning.executeDirectorMotionDraft(f.input,f.deps),b=await planning.executeDirectorMotionDraft(f.input,f.deps);
    assert.equal(a.source,"failed");assert.equal(a.motionCandidate,undefined);assert.match(a.motionProposalError,/repeated.*camera sentence/i);
    assert.equal(b.motionProposalError,a.motionProposalError);assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0);
    assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.project.id).n,0);
  }
});

test("an orphaned attempt recovers its exact answered Room Pass without a second completion",async()=>{
  const f=await fixture(),first=await f.pass.run(f.context());assert.equal(f.calls(),1);
  jobs.requeueOwnOrphanedPlanningJobs(f.runnerId,3);const nextOwner=randomUUID();
  const next=jobs.claimNextPlanningJob(nextOwner,{stages:[planning.DIRECTOR_MOTION_DRAFT_STAGE],foreignFreshAfter:"9999-01-01T00:00:00.000Z"}).job;
  assert.equal(next.attempts,2);const recovered=await f.pass.run(f.context(next));assert.deepEqual(recovered.content,first.content);assert.equal(recovered.metrics.newModelCalls,0);assert.equal(f.calls(),1);
  await f.settle(recovered,nextOwner);const done=await planning.executeDirectorMotionDraft(f.input,f.deps);assert.ok(done.motionCandidate);assert.equal(await f.countCandidates(),1);
});

test("a reserved but unresolved completion stops after recovery instead of repeating inference",async()=>{
  const f=await fixture();director.reserveDirectorMotionDraftInference(f.project.id,f.input.requestId,f.queued.id,randomUUID());
  jobs.requeueOwnOrphanedPlanningJobs(f.runnerId,3);const next=jobs.claimNextPlanningJob(randomUUID(),{stages:[planning.DIRECTOR_MOTION_DRAFT_STAGE],foreignFreshAfter:"9999-01-01T00:00:00.000Z"}).job;
  await assert.rejects(f.pass.run(f.context(next)),/interrupted|unresolved|not repeated/i);assert.equal(f.calls(),0);assert.equal(f.starts(),0);assert.equal(await f.countCandidates(),0);jobs.cancelPlanningJob(f.queued.id);
});

test("invalid names or mismatched or truncated specialist evidence stop after exactly one call",async()=>{
  for(const option of [{raw:{...raw,motionProposal:{fields:{...fields,action:{mode:"text",text:"Arin lowers toward the crystal."}}}}},{truncated:true},{model:"Another-model.gguf"},{role:"chat"}]){
    const f=await fixture(option);await assert.rejects(f.pass.run(f.context()));assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0);jobs.cancelPlanningJob(f.queued.id);
  }
});

test("image bytes and following-Shot drift cannot rebind an admitted motion request",async()=>{
  for(const change of [async f=>fs.writeFile(f.file,"replaced bytes at the same locator"),async f=>store.updateShot(f.project.id,f.following.id,{motionPrompt:"A newer following action."})]){
    const f=await fixture();await change(f);await assert.rejects(f.pass.run(f.context()),/changed|rebound/i);assert.equal(f.calls(),0);assert.equal(await f.countCandidates(),0);jobs.cancelPlanningJob(f.queued.id);
  }
});

test("cancellation and source changes during inference cannot publish a late candidate",async()=>{
  let f;f=await fixture({during:async()=>{jobs.cancelPlanningJob(f.queued.id);f.abort.abort();}});await assert.rejects(f.pass.run(f.context()),/no longer owns/i);assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0);
  f=await fixture({during:async()=>store.updateShot(f.project.id,f.following.id,{motionPrompt:"Changed during inference."})});await assert.rejects(f.pass.run(f.context()),/changed/i);assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0);jobs.cancelPlanningJob(f.queued.id);
  f=await fixture();const stopped=await planning.executeDirectorMotionDraft(f.input,{...f.deps,wait:async()=>{jobs.cancelPlanningJob(f.queued.id);}});assert.equal(stopped.source,"failed");assert.equal(stopped.motionCandidate,undefined);assert.equal(f.calls(),0);assert.equal(await f.countCandidates(),0);
});

test("the issuer refuses same-ref byte or continuity drift between result read and commit",async()=>{
  const {issueLtxI2vPromptCandidate}=await import("@/lib/projects/prompt-candidate-server");
  for(const change of [async f=>fs.writeFile(f.file,"bytes replaced between source read and issuer"),async f=>store.updateShot(f.project.id,f.following.id,{motionPrompt:"Continuity changed before commit."})]){
    const f=await fixture(),result=await f.pass.run(f.context());await f.settle(result);
    const answer=await planning.executeDirectorMotionDraft(f.input,{...f.deps,issue:async(...args)=>{await change(f);return issueLtxI2vPromptCandidate(...args);}});
    assert.equal(answer.source,"failed");assert.equal(answer.motionCandidate,undefined);assert.equal(await f.countCandidates(),0);assert.equal(f.calls(),1);
  }
});

test("specialist replies cannot turn missing approvals or render authority into project facts: the explanation is replaced, never shown",async()=>{
  const production=project=>({question:null,state:{artifacts:[],planningStages:[],proofs:[],proofAuthorizations:[],preference:null,error:null,
    retrieval:{projectId:project.id,observedAt:"2026-10-20T12:00:00.000Z",sourceSha:"b".repeat(64),projectSourceSha:"c".repeat(64),artifacts:[],
      shots:project.shots.map(shot=>({shotId:shot.id,index:shot.index,label:shot.label,sourceSha:"b".repeat(64),directionRevision:"direction-1",sourceError:null,stillPackageId:null,still:null,clip:null})),
      jobsRead:true,jobScope:"project render jobs",jobs:[],budgetsRead:true,budgets:[],errors:[],
      hardware:{profileId:"dgx-spark",profileSource:"test fixture",arch:"aarch64",memoryModel:"unified",physicalCapacityBytes:null,observedAt:null,
        modelListingReadable:false,memoryPolicy:null,packages:[],admission:"not-requested",error:null}}}});
  /* S1 review M1: the claim never reaches the artist and never becomes a fact; the explanation is replaced and its kinds
     recorded, and the draft stays an unaccepted proposal under its own gate (as a plain-names withhold already did). */
  for(const reply of ["Shot 3 animation is approved.","Opening replacement renders are authorized.","The GPU queue is idle.","According to the story, the camera pulls back."]){
    const f=await fixture({raw:{...raw,reply},production});
    const result=await f.pass.run(f.context());
    assert.equal(result.content.reply,HELD_REPLY,reply);assert.ok(result.metrics.claimWithheld?.length,reply);assert.deepEqual(result.content.fields,fields,reply);
    assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0,"nothing is saved or issued by the pass");jobs.cancelPlanningJob(f.queued.id);
  }
});

/* wave 2, cap-system-voice: the specialist's reply goes through the same claims check, so it cannot speak as the records either. */
test("a specialist reply in the records' voice is caught by the same claims check: its explanation is not shown",async()=>{
  for(const reply of ["From the current project records: the human lowers slowly before contact.","Review this movement. Nothing was started or saved, and no model was asked."]){
    const f=await fixture({raw:{...raw,reply}});
    const result=await f.pass.run(f.context());
    assert.equal(result.content.reply,HELD_REPLY,reply);assert.deepEqual(result.metrics.claimWithheld,["system-voice"],reply);
    assert.equal(f.calls(),1);assert.equal(await f.countCandidates(),0);jobs.cancelPlanningJob(f.queued.id);
  }
});

test("Planner residency refusal and an unsupported host start no specialist inference",async()=>{
  const f=await fixture({hold:true});await assert.rejects(f.pass.run(f.context()),/held for active renders/);assert.equal(f.calls(),0);assert.equal(f.starts(),1);assert.equal(await f.countCandidates(),0);jobs.cancelPlanningJob(f.queued.id);
  const g=await fixture();await assert.rejects(planning.executeDirectorMotionDraft(g.input,{...g.deps,profile:()=>"rtx5090"}),/DGX Spark only/);assert.equal(g.calls(),0);assert.equal(await g.countCandidates(),0);jobs.cancelPlanningJob(g.queued.id);
});

test("internal motion jobs have no generic planning run, edit or acceptance gate",async()=>{
  const f=await fixture(),off=planning.registerDirectorMotionPlanningPass();
  const routes=await import("@/lib/projects/planning/planning-route-server");
  try{await assert.rejects(routes.queuePlanningRun(f.project.id,planning.DIRECTOR_MOTION_DRAFT_STAGE,{}),/No planning stage/);
    assert.ok(await f.pass.guard({}));
    const table=await routes.readPlanningStageTable(f.project.id);assert.ok(!table.body.stages.some(row=>row.stage===planning.DIRECTOR_MOTION_DRAFT_STAGE));
  }finally{off();jobs.cancelPlanningJob(f.queued.id);}
});

/*
 * Plain names (2026-11-24): the reply the artist reads is read against the pack the specialist was given. Scoped to the
 * free text (review of d1104688): a reply the guard would withhold never fails a draft whose fields are valid; its
 * explanation is replaced by a plain sentence saying why, and that is recorded.
 */
test("a specialist reply's Studio id reads in words and is recorded; one copying the pack's instructions or quoting a hash keeps the draft without its explanation",async()=>{
  const named=await fixture({raw:{...raw,reply:"Review this proposed movement before saving; the film-design-style step is untouched."}});
  const result=await named.pass.run(named.context());
  assert.equal(result.content.reply,"Review this proposed movement before saving; the Film style lock step is untouched.");
  assert.deepEqual(result.metrics.plainNames,[{name:"film-design-style",label:"Film style lock",count:1}]);
  jobs.cancelPlanningJob(named.queued.id);
  const {DIRECTOR_MOTION_REPLY_GUIDANCE}=await import("@/lib/director/motion-proposal");
  const copiedLine="Preserve the requested movement and stopping point, rather than making it passive.";
  assert.ok(DIRECTOR_MOTION_REPLY_GUIDANCE.includes(copiedLine),"precondition: the copied line is the specialist's own instruction");
  for(const [reply,kind,why] of [[`Review this proposed movement. ${copiedLine}`,"instruction-copy","repeated the Director's own working instructions word for word"],
    [`Review this proposed movement (records ${"1e3b24bc13fbff5152a9810d624dd9dd37f011004c63325ee979f39380c84b03"}).`,"internal-record","quoted an internal record number"]]){
    const f=await fixture({raw:{...raw,reply}});
    const result=await f.pass.run(f.context());
    assert.equal(result.content.reply,`Review this proposed motion before saving. Its explanation is not shown because it ${why}.`,kind);
    assert.deepEqual(result.content.fields,fields,"the valid fields are the draft, unchanged");
    assert.deepEqual(result.metrics.plainWithheld,[kind]);assert.equal(result.metrics.plainNames,undefined);
    assert.equal(f.calls(),1);jobs.cancelPlanningJob(f.queued.id);
  }
  /* The artist's own shot words and the pack's facts are never a copied instruction, however long the run. */
  const prompt="The human watches the crystal while the light form ripples.";
  const delivered=await fixture({raw:{...raw,reply:`Review this proposed movement before saving; it keeps "${prompt}"`}});
  assert.equal(delivered.shot.motionPrompt,prompt,"precondition: the quoted words are the shot's saved motion");
  const kept=await delivered.pass.run(delivered.context());
  assert.equal(kept.content.reply,`Review this proposed movement before saving; it keeps "${prompt}"`);
  assert.equal(kept.metrics.plainWithheld,undefined);
  jobs.cancelPlanningJob(delivered.queued.id);
});

/* S1 checker coverage (docs/DIRECTOR_FOUNDATION.md), with review M1: the specialist's reply is read by the one claim checker
   against the conversation's FULL recorded-claims set, and a hit REPLACES the explanation as the plain-names withhold does.
   The draft is still issued: a checker hit never fails the job. */
const withProduction={production:async project=>(await import("@/lib/director/project-conversation-server")).readDirectorConversation(project)};
async function drafted(reply){
  const f=await fixture({...withProduction,raw:{...raw,reply}});
  const result=await f.pass.run(f.context());await f.settle(result);
  const issued=await planning.executeDirectorMotionDraft(f.input,f.deps);
  return {f,result,issued};
}
test("a specialist reply denying what this Studio does keeps its draft and loses its explanation, with the kind recorded",async()=>{
  const {f,result,issued}=await drafted("The Studio does not generate images, but you can press Draft. Review this proposed movement before saving.");
  assert.equal(result.content.reply,HELD_REPLY);
  assert.deepEqual(result.metrics.claimWithheld,["capability-denial"],"the kind is recorded, never the words");
  assert.deepEqual(result.content.fields,fields,"the draft itself is kept, under its own gate");
  assert.equal(issued.source,"director");assert.ok(issued.motionCandidate,"the candidate is issued");/* r11: the artist reads the Studio's account of the draft; the held explanation stays on the draft record. */assert.match(issued.text,/^Here is a revised motion instruction for Shot 3\. It is a proposal: nothing is saved and nothing renders until you save it and then authorize a take\./);
  assert.equal(await f.countCandidates(),1);
});
/* The reviewer's sentences (S1 review M1): with the full set they read as unseen-pixels (nobody recorded looking at the still),
   which failed the job; now each draft is issued and only its explanation is replaced. */
test("ordinary specialist sentences about the opening frame never fail the draft: each is issued with its explanation replaced",async()=>{
  for(const reply of ["The opening still is a wide view of the jetty, so a slow walk toward the far end reads clearly.",
    "Shot 3 is framed from the waist up, so the view drifts gently while she turns.","This still is dark, so keep the movement slow."]){
    const {result,issued}=await drafted(reply);
    assert.equal(issued.source,"director",reply);assert.ok(issued.motionCandidate,reply);assert.equal(issued.motionProposalError,undefined,reply);
    assert.deepEqual(result.content.fields,fields,reply);
    assert.deepEqual(result.metrics.claimWithheld,["unseen-pixels"],reply);
    assert.equal(result.content.reply,HELD_REPLY,reply);assert.match(issued.text,/^Here is a revised motion instruction for Shot 3\. It is a proposal: nothing is saved and nothing renders until you save it and then authorize a take\./,reply);assert.ok(!issued.text.includes(reply),reply);
  }
});
test("r11: an ordinary specialist reply is kept on the draft record; the artist reads the Studio's account of the draft, never a promise of a render",async()=>{
  const {result,issued}=await drafted(raw.reply);
  assert.equal(result.content.reply,raw.reply);assert.equal(result.metrics.claimWithheld,undefined);
  assert.match(issued.text,/^Here is a revised motion instruction for Shot 3\. It is a proposal: nothing is saved and nothing renders until you save it and then authorize a take\./);assert.match(issued.text,/\n\nSaved now: “/);assert.match(issued.text,/\n\nProposed: “/);assert.ok(!issued.text.includes(raw.reply));
});

test("r9: a withheld stand-in in the conversation never reaches the specialist as a Director turn; the artist's turn does",async()=>{
  const f=await fixture();
  const notice="The project changed while I was answering, so I withheld that answer; it stays in its recorded Room Pass.";
  await director.appendDirectorMessage(f.project.id,{role:"user",text:"Keep the light soft on the crystal."});
  await director.appendDirectorMessage(f.project.id,{role:"assistant",text:notice,conversation:{kind:"reply",source:"advisor",reading:{mode:"creative",modelInvoked:true,status:"completed",sources:[],validation:[],
    provenance:{version:1,path:"general",why:"a factual answer",delivery:{delivered:false,withheldBy:["source-changed"],stoppedBy:null,truncated:false}}}}});
  await f.pass.run(f.context());
  const messages=f.captured[0].messages;
  assert.ok(!messages.some(row=>row.role==="assistant"&&row.content.includes("withheld that answer")),"the stand-in is no Director turn");
  assert.ok(messages.some(row=>row.content.includes("Keep the light soft on the crystal.")),"the artist's turn reaches the specialist");
});

test("r12: a draft whose check failed is not offered to save; the artist reads what it got wrong and its words",async()=>{
  const f=await fixture();
  const result=await f.pass.run(f.context());
  const failing={...result,content:{...result.content,assessment:{verdict:"fails",checks:["it adds a camera move you did not ask for"],model:null,modelError:null,roomPassId:null}}};
  await f.settle(failing);
  const answer=await planning.executeDirectorMotionDraft(f.input,f.deps);
  assert.equal(answer.motionCandidate,undefined,"no candidate, so no Save");
  assert.equal(answer.source,"withheld");
  assert.match(answer.text,/^The draft I got back for Shot 3 does not do what you asked, so I am not offering it to save:\n\n- it adds a camera move you did not ask for/);
  assert.match(answer.text,/What the draft said: “The human bends his knees/);
  assert.equal(await f.countCandidates(),0);
});

test("r12: a draft that fails its check gets exactly one second attempt told what was wrong; a passing second attempt is the one offered",async()=>{
  const moving={...fields,camera:{mode:"text",text:"The view follows her as she lowers."}},held={...fields,camera:{mode:"static"}};
  const verdict={changes:[{asked:"the subject moves more slowly than in the saved instruction",addressed:true,how:"lowering slowly and stopping"}],keeps:[],contradictions:[],pace:{velocity:"slower",pauses:"same",distance:"shorter",how:"lowering slowly"}};
  const f=await fixture({semantic:{changes:[],keep:[],camera:"still",pace:"slower"},raws:[raw,{...raw,motionProposal:{fields:moving}},verdict,{...raw,motionProposal:{fields:held}},verdict]});
  const before=f.calls();
  const result=await f.pass.run(f.context());
  assert.equal(f.calls()-before,4,"draft, its check, ONE second draft, its check");
  /* The second attempt is a focused rewrite: the saved instruction, the requirements and the findings, not the whole pack again. */
  assert.equal(f.captured.at(-2).messages.length,2);
  assert.match(f.captured.at(-2).messages[1].content,/WHY IT WAS REJECTED:\n- the camera moves although you asked for it to stay still/);
  assert.match(f.captured.at(-2).messages[1].content,/^SAVED instruction: "The human watches the crystal while the light form ripples\."/);
  assert.deepEqual(f.captured.at(-2).options.jsonSchema.properties.motionProposal.properties.fields.properties.camera.properties.mode,{const:"static"},"the second attempt's schema holds the camera too");
  /* r13: a fixed viewpoint has no measured instruction; the held-framing sentence is a stated tradeoff, so the verdict is partial. */
  assert.equal(result.content.assessment.verdict,"partial");
  /* The meaning check read the FINAL compiled instruction, the Studio's camera sentence included (review r13, HIGH 1). */
  assert.match(f.captured.at(-1).messages[1].content,/PROPOSED instruction: ".*Handheld camera, small constant drift, never leaving the subject\."/);
  assert.match(result.content.assessment.tradeoffs[0],/^a fixed viewpoint: the camera sentence keeps her framed/);
  assert.deepEqual(result.content.retry.firstFailures,["the camera moves although you asked for it to stay still"]);
  await f.settle(result);
  const answer=await planning.executeDirectorMotionDraft(f.input,f.deps);
  assert.deepEqual(answer.motionCandidate.sourceFields.camera,{mode:"static"},"the passing second draft is the one offered");
  assert.match(answer.text,/Checked against your request \(the words, not a clip\): the subject moves more slowly than in the saved instruction: lowering slowly and stopping\./);
  assert.match(answer.text,/What this draft cannot promise: a fixed viewpoint/);
  assert.match(answer.text,/Camera: the Studio's measured framing sentence .* it keeps a subject framed, it does not fix the viewpoint/);
});

test("r12: a second failure is reported as it is; there is never a third attempt",async()=>{
  const moving={...fields,camera:{mode:"text",text:"The view follows her as she lowers."}};
  const verdict={changes:[],keeps:[],contradictions:[]};
  const f=await fixture({semantic:{changes:[],keep:[],camera:"still",pace:"unspecified"},raws:[raw,{...raw,motionProposal:{fields:moving}},verdict,{...raw,motionProposal:{fields:moving}},verdict,{...raw,motionProposal:{fields}}]});
  const before=f.calls();
  const result=await f.pass.run(f.context());
  assert.equal(f.calls()-before,4,"no third draft");
  assert.equal(result.content.assessment.verdict,"fails");
  await f.settle(result);
  const answer=await planning.executeDirectorMotionDraft(f.input,f.deps);
  assert.equal(answer.motionCandidate,undefined);
  assert.match(answer.text,/does not do what you asked, so I am not offering it to save:\n\n- the camera moves although you asked for it to stay still/);
  assert.equal(await f.countCandidates(),0);
});
