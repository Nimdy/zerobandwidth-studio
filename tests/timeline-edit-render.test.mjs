import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import { renderTimelineEditClip } from "@/lib/projects/timeline-edit-render";
import { createWholeTakeTimelineEdit, timelineEditSample, timelineEditDurationFrames } from "@/lib/projects/timeline-edit";
const run=promisify(execFile),bin=await resolveFfmpeg();
async function fixture(fps,count) {
 const ref={filename:`${randomUUID()}.mp4`,subfolder:"timeline-render-tests",type:"output"};await mkdir(path.dirname(refToPath(ref)),{recursive:true});
 await run(bin,["-y","-f","lavfi","-i",`nullsrc=s=32x32:r=${fps},geq=lum='16+3*N':cb=128:cr=128`,"-f","lavfi","-i","sine=frequency=1000:sample_rate=48000","-frames:v",String(count),"-c:v","libx264","-threads","2","-crf","0","-pix_fmt","yuv420p","-c:a","aac","-t",String(count/fps),refToPath(ref)]);
 return {ref,source:await probeTimelineEditSource(ref,"fixture")};
}
async function pictures(ref) {
 const {stdout}=await run(bin,["-v","error","-threads","2","-i",refToPath(ref),"-vf","scale=1:1","-filter_threads","1","-pix_fmt","gray","-f","rawvideo","-"],{encoding:"buffer",maxBuffer:1024*1024});return [...stdout];
}
async function audioRms(ref,start,seconds) {
 const {stdout}=await run(bin,["-v","error","-threads","2","-i",refToPath(ref),"-ss",String(start),"-t",String(seconds),"-vn","-ac","1","-ar","48000","-f","s16le","-"],{encoding:"buffer",maxBuffer:1024*1024});
 assert.ok(stdout.length / 2 >= seconds * 48000 - 2048, "the requested audio interval must exist before silence can be measured");
 let sum=0;for(let i=0;i<stdout.length;i+=2)sum+=stdout.readInt16LE(i)**2;return Math.sqrt(sum/(stdout.length/2||1));
}
test("actual CPU trim/hold pixels agree with every preview frame and hold audio is silent",async()=>{
 const {ref,source}=await fixture(24,48);const edit={...createWholeTakeTimelineEdit(source,24),inFrame:12,outFrame:36,holdFrames:12};
 const result=await renderTimelineEditClip(edit,"fixture",randomUUID(),0);
 const original=await pictures(ref),actual=await pictures(result);assert.equal(actual.length,36);
 for(let frame=0;frame<actual.length;frame++)assert.ok(Math.abs(actual[frame]-original[timelineEditSample(edit,frame).sourceFrame])<=2,`frame ${frame}: ${actual[frame]}`);
 assert.ok(await audioRms(result,.2,.2)>100);assert.ok(await audioRms(result,1.15,.2)<10,"terminal hold must silence source audio");
 const decoded=await probeTimelineEditSource(result,null);assert.equal(decoded.frameCount,36);assert.equal(decoded.fpsNumerator,24);
});
test("downsampled hold deliberately shows last retained native frame even when motion sampling skipped it",async()=>{
 const {ref,source}=await fixture(60,60);const edit={...createWholeTakeTimelineEdit(source,24),holdFrames:3};
 const result=await renderTimelineEditClip(edit,"fixture",randomUUID(),0),original=await pictures(ref),actual=await pictures(result);
 assert.equal(actual.length,timelineEditDurationFrames(edit));assert.notEqual(timelineEditSample(edit,23).sourceFrame,59);
 for(let frame=0;frame<actual.length;frame++)assert.ok(Math.abs(actual[frame]-original[timelineEditSample(edit,frame).sourceFrame])<=2,`downsample frame ${frame}: expected ${original[timelineEditSample(edit,frame).sourceFrame]}, actual ${actual[frame]}`);
});

test("the real export keeps exact edited duration beyond a short song and freezes a frame map",async()=>{
 const store=await import("@/lib/projects/store"),{projectTimelineEditExpected}=await import("@/lib/projects/timeline-edit-authority"),{exportProject}=await import("@/lib/projects/export-server");
 const {ref,source}=await fixture(24,48),project=await store.createProject({name:"Edited master CPU"}),shot=await store.addShot(project.id,{label:"One",prompt:"A moment."});
 await store.updateShot(project.id,shot.id,{clip:ref,clipRunId:"fixture",durationSeconds:2,status:"completed",stage:"done"});
 const edit={...createWholeTakeTimelineEdit(source,24),inFrame:12,outFrame:36,holdFrames:24};
 const current=await store.getProject(project.id);
 await store.commitProjectTimelineEdits(project.id,projectTimelineEditExpected(current),[{shotId:shot.id,edit}],{version:1,fps:24});
 const song={filename:`song-${randomUUID()}.wav`,subfolder:ref.subfolder,type:"output"};
 await run(bin,["-y","-f","lavfi","-i","sine=frequency=500:sample_rate=48000","-t","0.25",refToPath(song)]);
 await store.setProjectSong(project.id,{ref:song,name:"Short bed",durationSeconds:.25,source:"upload",attachedAt:"test"});
 const exported=await exportProject(project.id),metadata=await probeTimelineEditSource(exported.ref,null);
 assert.equal(metadata.frameCount,48,"short bed must not truncate the edited cut");
 const master=(await store.getProject(project.id)).finalCut;
 assert.equal(master.timeline[0].frameCount,48);assert.equal(master.timeline[0].startFrame,0);assert.equal(master.timeline[0].fps,24);assert.deepEqual(master.timeline[0].edit,edit);
 assert.ok(await audioRms(exported.ref,.05,.1)>100);assert.ok(await audioRms(exported.ref,1.3,.2)<10);
});

test("real edited encoding cannot publish after an edit or source-byte change",async t=>{
 const store=await import("@/lib/projects/store"),authority=await import("@/lib/projects/timeline-edit-authority"),{exportProject}=await import("@/lib/projects/export-server"),{promises:mediaFs}=await import("node:fs");
 const {ref,source}=await fixture(24,24),project=await store.createProject({name:"Edited export race"}),shot=await store.addShot(project.id,{label:"One",prompt:"Still."});
 await store.updateShot(project.id,shot.id,{clip:ref,clipRunId:"fixture",durationSeconds:1,status:"completed",stage:"done"});
 const edit={...createWholeTakeTimelineEdit(source,24),inFrame:2,outFrame:20,holdFrames:6};
 await store.commitProjectTimelineEdits(project.id,authority.projectTimelineEditExpected(await store.getProject(project.id)),[{shotId:shot.id,edit}],{version:1,fps:24});
 const first=await exportProject(project.id),before=(await store.getProject(project.id)).finalCut,originalBytes=await mediaFs.readFile(refToPath(first.ref));
 for(const change of ["edit","bytes"]) await t.test(change,async t=>{
   const nativeMkdir=mediaFs.mkdir;let changed=false;
   t.mock.method(mediaFs,"mkdir",async function(dir,...args){
     if(String(dir).endsWith("/edited")&&!changed){changed=true;
       if(change==="edit") {const current=await store.getProject(project.id);await store.commitShotTimelineEdit(project.id,shot.id,authority.shotTimelineEditExpected(current.shots[0],current.timelineEditMode),{...edit,holdFrames:8});}
       else await mediaFs.appendFile(refToPath(ref),"source changed after exact copy");
     }
     return nativeMkdir.call(this,dir,...args);
   });
   await assert.rejects(()=>exportProject(project.id),change==="edit" ? /cut changed/i : /bytes changed/i);
   assert.equal(changed,true,"mutation must land after exact source read and before encoding");
   assert.deepEqual((await store.getProject(project.id)).finalCut,before);assert.deepEqual(await mediaFs.readFile(refToPath(first.ref)),originalBytes);
 });
});

test("source audio that starts late keeps its silence at the beginning of an edited take",async()=>{
 const ref={filename:`offset-audio-${randomUUID()}.mp4`,subfolder:"timeline-render-tests",type:"output"};await mkdir(path.dirname(refToPath(ref)),{recursive:true});
 await run(bin,["-y","-f","lavfi","-i","color=black:size=32x32:rate=24","-itsoffset","0.3","-f","lavfi","-i","sine=frequency=1000:sample_rate=48000","-frames:v","24","-c:v","libx264","-threads","2","-pix_fmt","yuv420p","-c:a","aac","-t","1",refToPath(ref)]);
 const source=await probeTimelineEditSource(ref,null),edit=createWholeTakeTimelineEdit(source,24);
 const out=await renderTimelineEditClip(edit,"delayed-audio",randomUUID(),0);
 assert.ok(await audioRms(out,.05,.1)<10,"late source audio must not be pulled forward to source frame zero");
 assert.ok(await audioRms(out,.5,.1)>100,"retained late audio remains audible at its real position");
});
