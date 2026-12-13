import { test } from "node:test";
import assert from "node:assert/strict";
import { projectExportSource, projectExportSourceMatches } from "@/lib/projects/export-source";
const ref={filename:"take.mp4",subfolder:"test",type:"output"};
const edit={version:1,source:{ref,clipRunId:"run",sha256:"a".repeat(64),byteLength:100,frameCount:144,fpsNumerator:24,fpsDenominator:1},inFrame:48,outFrame:120,holdFrames:24,outputFps:24};
const project={fps:24,aspect:"16:9",timelineEditMode:{version:1,fps:24},shots:[{id:"s",index:0,clip:ref,clipRunId:"run",clipEdit:edit,durationSeconds:6,audioStart:5,audioEnd:11}]};
test("edited export captures the same four seconds and exact source selection as preview",()=>{
 const source=projectExportSource(project);
 assert.equal(source.plan.clips[0].seconds,4);assert.deepEqual(source.plan.clips[0].edit,edit);assert.deepEqual(source.plan.editMode,{version:1,fps:24});
 assert.equal(projectExportSourceMatches({...project,shots:[{...project.shots[0],clipEdit:{...edit,inFrame:24}}]},source),false);
 assert.equal(projectExportSourceMatches({...project,shots:[{...project.shots[0],durationSeconds:9,audioStart:0,audioEnd:3,prompt:"Changed generation only"}]},source),true);
});
test("edited export refuses absent metadata and refuses global crossfade/interpolation that would move its grid",()=>{
 assert.throws(()=>projectExportSource({...project,shots:[{...project.shots[0],clipEdit:null}]}),/metadata/i);
 assert.throws(()=>projectExportSource(project,{crossfade:.2}),/global crossfade.*zero/i);
 assert.throws(()=>projectExportSource(project,{enhance:true}),/interpolation/i);
 assert.equal(projectExportSourceMatches({...project,shots:[{...project.shots[0],clipRunId:"new"}]},projectExportSource(project)),false);
});
test("frame-edited video and independent audio overlaps preserve the exact source, cut grid and export identity",()=>{
 const secondRef={...ref,filename:"second.mp4"};
 const incoming={...edit,source:{...edit.source,ref:secondRef},inFrame:24,outFrame:96,holdFrames:0,videoOverlapFrames:12,audioOverlapFrames:6};
 const second={id:"second",index:1,clip:secondRef,clipRunId:"run",clipEdit:incoming};
 const input={...project,shots:[project.shots[0],second]};
 const snapshot=projectExportSource(input);
 assert.deepEqual(snapshot.plan.clips[1].edit,incoming);
 assert.equal(snapshot.plan.clips[0].seconds,4);
 assert.equal(snapshot.plan.clips[1].seconds,3,"overlap consumes verified pre-roll, never retained slot time");
 assert.equal(projectExportSourceMatches({...input,shots:[input.shots[0],{...second,clipEdit:{...incoming,audioOverlapFrames:3}}]},snapshot),false);
 assert.equal(incoming.source.sha256,"a".repeat(64));
});
test("frame-edited overlaps refuse missing source handles rather than clamp, repeat or slow the source",()=>{
 const incoming={...edit,inFrame:5,outFrame:77,holdFrames:0,videoOverlapFrames:12,audioOverlapFrames:6};
 const input={...project,shots:[project.shots[0],{...project.shots[0],id:"second",index:1,clipEdit:incoming}]};
 assert.throws(()=>projectExportSource(input),/12.*(?:pre-roll|handle).*5|5.*(?:pre-roll|handle).*12/i);
});
