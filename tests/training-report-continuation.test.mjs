import { test } from "node:test";
import assert from "node:assert/strict";
const { projectTrainingReport } = await import("@/lib/training/training-report");
const A="a".repeat(64),B="b".repeat(64),C="c".repeat(64);
const parent="11111111-2222-4333-8444-555555555555";
const lineage=()=>({version:1,kind:"weights-and-optimizer",parentRunId:parent,parentSetDigest:A,parentRecipeDigest:B,parentConfigSha256:C,pair:{version:1,checkpoint:{sha256:A,byteLength:12,step:1000,epoch:71,parameterCount:2},optimizer:{sha256:B,byteLength:24,step:1000,parameterCount:2,learningRate:.0001,weightDecay:.0001,betas:[.9,.999],eps:.000001,amsgrad:false},nextStep:1000},additionalSteps:250,targetSteps:1250,optimizerProvenance:"retained-parent-snapshot",rngState:"not-retained",dataOrder:"restarted"});
const run=()=>({runId:"22222222-2222-4333-8444-555555555555",setId:"set",setDigest:A,recipeDigest:C,recipe:{steps:1250},status:"succeeded",manifest:{items:[]},record:{continuation:lineage(),attempts:[{jobId:"child",launch:{launchId:"child"},outcome:"completed",steps:1250}],checkpoints:[{file:"lora.safetensors",sha256:C,step:null}],streams:{lossSeries:{launches:["child"],points:Array.from({length:250},(_,i)=>[0,1001+i,.5,1e-4,4])}}}});
test("child report separates inherited updates, additional target and this child's loss samples",()=>{
 const value=run(),original=JSON.stringify(value);const report=projectTrainingReport(value,[]);
 assert.equal(report.checkpoint.step,1250);assert.equal(report.attempts[0].steps,1250);assert.equal(report.attempts[0].loss.count,250);
 assert.deepEqual([report.continuation.inheritedUpdates,report.continuation.additionalRequested,report.continuation.cumulativeTarget],[1000,250,1250]);
 assert.equal(report.continuation.parentCheckpointSha256,A);assert.equal(report.continuation.parentReportUrl,`/api/training/runs/${parent}/report`);assert.equal(report.continuation.optimizerProvenance,"retained-parent-snapshot");assert.equal(JSON.stringify(value),original);
});
test("ordinary historical absence remains absent and malformed lineage cannot mint inherited facts",()=>{
 const value=run();delete value.record.continuation;assert.equal(projectTrainingReport(value,[]).continuation,null);
 value.record.continuation={...lineage(),targetSteps:1500};const bad=projectTrainingReport(value,[]).continuation;assert.equal(bad.status,"unavailable");assert.equal(bad.inheritedUpdates,undefined);
});
test("a failed child reports the inspected inherited checkpoint step without claiming new updates",()=>{
 const value=run();value.status="failed";value.record.attempts=[{jobId:"child",launch:{launchId:"child"},outcome:"error",steps:0}];value.record.streams.lossSeries={launches:[],points:[]};
 const checkpoint=value.record.checkpoints[0];checkpoint.sha256=A;checkpoint.trainingState={step:1000,epoch:71,source:"safetensors-training-info"};
 const before=JSON.stringify(value),report=projectTrainingReport(value,[]);
 assert.equal(report.checkpoint.step,1000);assert.equal(report.checkpoint.stepSource,"checkpoint-training-state");assert.equal(report.attempts[0].steps,0);assert.equal(report.attempts[0].loss.count,0);assert.equal(JSON.stringify(value),before);
 for(const metadata of [{step:1250,source:"guessed"},{step:-1,source:"safetensors-training-info"},{step:1000.5,source:"safetensors-training-info"},{step:"1000",source:"safetensors-training-info"}]){
  checkpoint.trainingState=metadata;assert.equal(projectTrainingReport(value,[]).checkpoint.step,null);
 }
});
