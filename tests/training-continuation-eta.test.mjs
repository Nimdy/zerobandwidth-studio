import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
const ROOT = await fs.mkdtemp(path.join(os.tmpdir(), "continuation-eta-test-"));
after(() => fs.rm(ROOT, { recursive: true, force: true }));
let currentRun, currentJob;
mock.module("@/lib/training/training-run-store", { namedExports: { readTrainingRun: () => currentRun } });
mock.module("@/lib/projects/gpu-job-store", { namedExports: { trainingJobsForRun: () => [currentJob], listActiveGpuJobs: () => [] } });
mock.module("@/lib/server/sqlite-read-only", { namedExports: { readExistingCockpitDb: () => { throw new Error("This read fixture must not access any database"); } } });
const { readTrainingLive, ZERO_CURSORS } = await import("@/lib/training/training-live-server");
const { TRAINING_RECIPES } = await import("@/lib/training/training-recipes");
const { PREVIEW_HOUSE } = await import("@/lib/training/training-preview-plan");
const { G0_RATES } = await import("@/lib/training/training-rates");
const { RUN_FILES } = await import("@/lib/training/training-run-files");
const RUN="44444444-2222-4333-8444-555555555555",PARENT="55555555-2222-4333-8444-555555555555",DIGEST="d".repeat(64),AT="2026-09-30T12:00:00.000Z";
function lineage() { return { version:1,kind:"weights-and-optimizer",parentRunId:PARENT,parentSetDigest:DIGEST,parentRecipeDigest:"e".repeat(64),parentConfigSha256:"f".repeat(64),pair:{version:1,checkpoint:{sha256:"a".repeat(64),byteLength:100,step:1000,epoch:null,parameterCount:960},optimizer:{sha256:"b".repeat(64),byteLength:200,step:1000,parameterCount:960,learningRate:0.0001,weightDecay:0.01,betas:[0.9,0.999],eps:0.000001,amsgrad:false},nextStep:1000},additionalSteps:10,targetSteps:1010,optimizerProvenance:"retained-parent-snapshot",rngState:"not-retained",dataOrder:"restarted" }; }
let n=0;
async function fixture({continuation=lineage(),mode="extend",status="running",phase="loading",progress=null,series=[]}={}) {
 const dir=path.join(ROOT,String(++n)); await fs.mkdir(dir);
 const recipe={...TRAINING_RECIPES.find(r=>r.id==="ltx25-subject-stills-v2"),steps:1010};
 const plan={version:1,density:"every",step0:true,...PREVIEW_HOUSE,cells:[{index:0,prompt:"synthetic subject in a room",seed:77,label:"synthetic",purpose:"held-out",source:"typed"}]};
 currentRun={runId:RUN,runDir:dir,status:"running",setDigest:DIGEST,subjectName:"Synthetic subject",trigger:"testsubject",recipe,manifest:{items:[{role:"train",kind:"take-frame"}]},previewPlan:plan,previewPlanDigest:"c".repeat(64),record:continuation===undefined?{}:{continuation},updatedAt:AT};
 currentJob={id:"job-1",payload:{mode},result:{phase,launch:{launchId:"L1"}},status,stopRequested:false,createdAt:AT,updatedAt:AT,startedAt:status==="queued"?null:AT,finishedAt:null,lastError:null};
 if(progress)await fs.writeFile(path.join(dir,RUN_FILES.progress),JSON.stringify({launchId:"L1",...progress}));
 if(series.length)await fs.writeFile(path.join(dir,RUN_FILES.series),series.map(r=>JSON.stringify({launchId:"L1",t:1,at:AT,loss:0.1,lr:0.0001,dt:4,...r})).join("\n")+"\n");
 return async()=> (await readTrainingLive(RUN,{cursors:ZERO_CURSORS,full:true,nowMs:Date.parse(AT)})).view;
}

for(const status of ["queued","running"]){
 test(`Continuation ETA: ${status} before restoration estimates only ten new updates without inventing progress`,async()=>{
  const read=await fixture({status});const before=structuredClone(currentRun),view=await read();
  assert.equal(view.run.step,null);assert.equal(view.run.startStep,null);assert.equal(view.run.attempts[0].startStep,null);assert.equal(view.run.attempts[0].lastStep,null);
  assert.deepEqual(view.series,[]);assert.deepEqual(view.samples,[]);assert.equal(view.stops.now,null);
  assert.match(view.eta.parts.steps.words,/^10 steps ×/);assert.equal(view.eta.parts.steps.pointS,10*G0_RATES.x1.sPerStep);
  assert.match(view.eta.parts.previews.words,/^1 preview point/);assert.match(view.eta.parts.saves.words,/^1 save/);assert.equal(view.stops.atCheckpoint,null);
  assert.match(view.eta.basisWords,/frozen continuation.*1000.*not.*observed/i);assert.deepEqual(currentRun,before);
 });
}

test("Continuation ETA: actual child progress overrides the inherited fallback and retains its own loss",async()=>{
 const read=await fixture({progress:{startStep:1000,step:1004},series:[{step:1001},{step:1002},{step:1003},{step:1004}]});const view=await read();
 assert.equal(view.run.step,1004);assert.equal(view.run.startStep,1000);assert.equal(view.run.attempts[0].lastStep,1004);assert.equal(view.series.length,4);assert.ok(view.series.every(r=>r.loss===0.1));
 assert.match(view.eta.parts.steps.words,/^6 steps ×/);assert.match(view.eta.parts.previews.words,/^1 preview point/);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});

test("Continuation ETA: explicit trainer cursor is authoritative even if it differs from expected lineage",async()=>{
 const view=await (await fixture({progress:{startStep:998,step:999}}))();assert.equal(view.run.step,999);assert.equal(view.run.startStep,998);assert.match(view.eta.parts.steps.words,/^11 steps ×/);assert.equal(view.stops.atCheckpoint.step,1000);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});

test("Continuation ETA: ordinary new runs retain their full initial estimate",async()=>{
 const read=await fixture({mode:"start"});delete currentRun.record.continuation;const view=await read();assert.equal(view.run.step,null);assert.equal(view.run.startStep,null);assert.match(view.eta.parts.steps.words,/^1010 steps ×/);assert.match(view.eta.parts.previews.words,/^12 preview points/);assert.equal(view.stops.atCheckpoint.step,100);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});

for(const [name,mutation] of [["set mismatch",c=>({...c,parentSetDigest:"0".repeat(64)})],["target mismatch",c=>({...c,additionalSteps:20,targetSteps:1020})],["self-parent",c=>({...c,parentRunId:RUN})],["malformed fields",c=>({...c,unexpected:true})]]){
 test(`Continuation ETA: ${name} lineage is not used as an inherited estimate cursor`,async()=>{
  const view=await (await fixture({continuation:mutation(lineage())}))();assert.equal(view.run.step,null);assert.equal(view.run.startStep,null);assert.match(view.eta.parts.steps.words,/^1010 steps ×/);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
 });
}


test("Continuation ETA: a restored cursor without child steps needs no lineage fallback",async()=>{
 const view=await (await fixture({progress:{startStep:1000,step:1000}}))();assert.equal(view.run.startStep,1000);assert.equal(view.run.step,1000);assert.deepEqual(view.series,[]);assert.match(view.eta.parts.steps.words,/^10 steps ×/);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});

test("Continuation ETA: existing resume starts at its own kept child checkpoint",async()=>{
 const read=await fixture({mode:"resume"});currentRun.record.checkpoints=[{file:"lora_000001005.safetensors",sha256:"c".repeat(64),byteLength:100}];const view=await read();assert.equal(view.run.step,1005);assert.equal(view.run.startStep,1005);assert.match(view.eta.parts.steps.words,/^5 steps ×/);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});

test("Continuation ETA: a different launch mode does not activate the extension fallback",async()=>{
 const view=await (await fixture({mode:"start"}))();assert.equal(view.run.startStep,null);assert.equal(view.run.step,null);assert.match(view.eta.parts.steps.words,/^1010 steps ×/);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});

test("Continuation ETA: the supervisor's loading step-zero placeholder does not count inherited updates again",async()=>{
 const read=await fixture({progress:{step:0,startStep:null,activity:{kind:"loading",step:null,k:null,n:null,t:0}}});const view=await read();
 assert.equal(view.run.step,0);assert.equal(view.run.startStep,null);assert.equal(view.activity.kind,"loading");assert.deepEqual(view.series,[]);
 assert.match(view.eta.parts.steps.words,/^10 steps ×/);assert.match(view.eta.parts.previews.words,/^1 preview point/);assert.match(view.eta.parts.saves.words,/^1 save/);assert.match(view.eta.basisWords,/frozen continuation.*1000.*not.*observed/i);
});

test("Continuation ETA: the real restored caching shape keeps reported zero while estimating after the restored start",async()=>{
 const read=await fixture({progress:{step:0,startStep:1000,activity:{kind:"caching",step:null,k:null,n:null,t:120.598}}});const view=await read();
 assert.equal(view.run.step,0);assert.equal(view.run.startStep,1000);assert.equal(view.activity.kind,"caching");assert.deepEqual(view.series,[]);
 assert.match(view.eta.parts.steps.words,/^10 steps ×/);assert.match(view.eta.parts.previews.words,/^1 preview point/);assert.match(view.eta.parts.saves.words,/^1 save/);assert.doesNotMatch(view.eta.basisWords,/frozen continuation/);
});
