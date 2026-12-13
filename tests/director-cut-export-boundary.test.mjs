import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/projects/store";
import { projectExportSource } from "@/lib/projects/export-source";

const realFfmpeg = await import("@/lib/comfy/ffmpeg");
const realMedia = await import("@/lib/projects/timeline-edit-media");
const stitchCalls=[], probes=[];
mock.module("@/lib/comfy/ffmpeg",{namedExports:{...realFfmpeg,
  stitchProject:async input=>{
    stitchCalls.push(input);
    return {ref:{filename:"test-film.mp4",subfolder:`export/${input.slug}/${input.exportId}`,type:"output"},timeline:[{inputIndex:0,start:0,seconds:5}]};
  },
}});
mock.module("@/lib/projects/timeline-edit-media",{namedExports:{...realMedia,
  probeTimelineEditSource:async(ref,clipRunId)=>{probes.push(ref);return {ref,clipRunId,sha256:"a".repeat(64),byteLength:1000,frameCount:120,fpsNumerator:24,fpsDenominator:1};},
}});
const {exportProject}=await import("@/lib/projects/export-server");

async function fixture() {
  const project=await store.createProject({name:`Bound export ${randomUUID()}`,kind:"visual",castPolicy:"none"});
  const shot=await store.addShot(project.id,{label:"One take",durationSeconds:5});
  await store.updateShot(project.id,shot.id,{clip:{filename:"test-clip.mp4",subfolder:"test",type:"output"},clipRunId:randomUUID(),status:"completed"});
  return store.getProjectReadOnly(project.id);
}

test("export refuses the changed reviewed cut before invoking ffmpeg, while old manual callers still export",async()=>{
  const project=await fixture(),expected=projectExportSource(project),exportId=randomUUID();
  await store.updateShot(project.id,project.shots[0].id,{durationSeconds:4});
  const before=await store.getProjectReadOnly(project.id),calls=stitchCalls.length;
  await assert.rejects(exportProject(project.id,{}, {expectedSource:expected,exportId}),/cut changed.*review/i);
  assert.equal(stitchCalls.length,calls,"the new source guard must run before any encode");
  assert.deepEqual(await store.getProjectReadOnly(project.id),before);
  const result=await exportProject(project.id);
  assert.equal(result.clipCount,1);
  assert.equal(stitchCalls.length,calls+1,"legacy two-argument export remains available through its original owner");
});

test("a source-bound export keeps its reserved identity and reconnect observes the published file without re-encoding",async()=>{
  const project=await fixture(),expected=projectExportSource(project),exportId=randomUUID(),calls=stitchCalls.length;
  const first=await exportProject(project.id,{}, {expectedSource:expected,exportId});
  assert.equal(stitchCalls.at(-1).exportId,exportId);
  assert.equal((await store.getProjectReadOnly(project.id)).finalCutApproved,false);
  const after=await store.getProjectReadOnly(project.id),probed=probes.length;
  const replay=await exportProject(project.id,{}, {expectedSource:expected,exportId,observeOnly:true});
  assert.deepEqual(replay,first);assert.equal(stitchCalls.length,calls+1);assert.equal(probes.length,probed+1);
  assert.deepEqual(await store.getProjectReadOnly(project.id),after);
  await store.updateShot(project.id,project.shots[0].id,{durationSeconds:3});
  await assert.rejects(exportProject(project.id,{}, {expectedSource:expected,exportId,observeOnly:true}),/not published.*exact cut/i);
  assert.equal(stitchCalls.length,calls+1);
});

test("pending recovery cannot start an unacknowledged export or adopt a different cut",async()=>{
  const project=await fixture(),expected=projectExportSource(project),calls=stitchCalls.length;
  await assert.rejects(exportProject(project.id,{}, {expectedSource:expected,exportId:randomUUID(),observeOnly:true}),/will not encode again/i);
  await assert.rejects(exportProject(project.id,{}, {expectedSource:expected,exportId:"../escape"}),/server-reserved export identity/i);
  await assert.rejects(exportProject(project.id,{enhance:true}, {expectedSource:expected,exportId:randomUUID()}),/exact cut/i);
  assert.equal(stitchCalls.length,calls);
});
