import { test } from "node:test";
import assert from "node:assert/strict";
import * as store from "@/lib/projects/store";
import { shotTimelineEditExpected, projectTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";
const ref = { filename: "take.mp4", subfolder: "test", type: "output" };
const edit = (run="run-a") => ({version:1, source:{ref,clipRunId:run,sha256:"a".repeat(64),byteLength:100,frameCount:144,fpsNumerator:24,fpsDenominator:1},inFrame:48,outFrame:120,holdFrames:24,outputFps:24});
async function fixture() {
 const project = await store.createProject({name:"Editorial boundary"});
 const shot = await store.addShot(project.id,{label:"Take",prompt:"A quiet scene."});
 await store.updateShot(project.id,shot.id,{clip:ref,clipRunId:"run-a",durationSeconds:6,audioStart:3,audioEnd:9,status:"completed",stage:"done"});
 return {projectId:project.id,shotId:shot.id};
}
async function enable(f) {
 const p=await store.getProject(f.projectId);
 return store.commitProjectTimelineEdits(f.projectId,projectTimelineEditExpected(p),[{shotId:f.shotId,edit:edit()}],{version:1,fps:24});
}
test("conversion/save are exact take CAS and preserve generation timing and artist approval",async()=>{
 const f=await fixture();const original=await store.getProject(f.projectId);
 const enabled=await enable(f);assert.equal(enabled.outcome,"saved");
 const shot=enabled.project.shots[0];assert.deepEqual([shot.durationSeconds,shot.audioStart,shot.audioEnd],[6,3,9]);
 assert.equal(shot.review,original.shots[0].review);assert.deepEqual(shot.clipEdit,edit());
 const expected=shotTimelineEditExpected(shot,enabled.project.timelineEditMode);
 const updated={...edit(),inFrame:24};
 const saved=await store.commitShotTimelineEdit(f.projectId,f.shotId,expected,updated);
 assert.equal(saved.outcome,"saved");assert.deepEqual(saved.project.shots[0].clipEdit,updated);
 assert.equal((await store.commitShotTimelineEdit(f.projectId,f.shotId,expected,edit())).outcome,"stale");
});
test("new Run at same locator cannot inherit an old edit or accept its stale save",async()=>{
 const f=await fixture();const p=(await enable(f)).project;const expected=shotTimelineEditExpected(p.shots[0],p.timelineEditMode);
 await store.updateShot(f.projectId,f.shotId,{clipRunId:"run-b"});
 const next=await store.getProject(f.projectId);assert.equal(next.shots[0].clipEdit,null);
 assert.equal((await store.commitShotTimelineEdit(f.projectId,f.shotId,expected,edit())).outcome,"stale");
});
test("restore and original-take transitions carry only their own edit",async()=>{
 const f=await fixture();await enable(f);
 await store.useShotTake(f.projectId,f.shotId,{...ref,filename:"new.mp4"},"run-b");
 let p=await store.getProject(f.projectId);assert.equal(p.shots[0].clipEdit,null);assert.deepEqual(p.shots[0].originalClipEdit,edit());
 await store.revertShotClip(f.projectId,f.shotId);p=await store.getProject(f.projectId);assert.deepEqual(p.shots[0].clipEdit,edit());
 await store.updateShot(f.projectId,f.shotId,{takes:[{clip:{...ref,filename:"past.mp4"},clipRunId:"past",createdAt:"past",clipEdit:{...edit("past"),source:{...edit("past").source,ref:{...ref,filename:"past.mp4"}}}}]});
 await store.restoreShotTake(f.projectId,f.shotId,"past");p=await store.getProject(f.projectId);
 assert.equal(p.shots[0].clipEdit.source.clipRunId,"past");assert.deepEqual(p.shots[0].takes[0].clipEdit,edit());
});
test("conversion and per-shot save refuse scoped active renders",async()=>{
 const f=await fixture();const p=(await enable(f)).project;const expected=shotTimelineEditExpected(p.shots[0],p.timelineEditMode);
 await store.updateShot(f.projectId,f.shotId,{status:"queued",promptId:"active"});
 assert.equal((await store.commitShotTimelineEdit(f.projectId,f.shotId,expected,edit())).outcome,"busy");
 const current=await store.getProject(f.projectId);
 assert.equal((await store.commitProjectTimelineEdits(f.projectId,projectTimelineEditExpected(current),[{shotId:f.shotId,edit:edit()}],{version:1,fps:24})).outcome,"busy");
});
test("edited reorder carries timing intent and take selection rather than assigning old musical slots",async()=>{
 const f=await fixture();await enable(f);const second=await store.addShot(f.projectId,{label:"Second",prompt:"Another."});
 await store.updateShot(f.projectId,second.id,{clip:{...ref,filename:"two.mp4"},clipRunId:"two",audioStart:20,audioEnd:22,durationSeconds:2});
 await store.reorderShots(f.projectId,[second.id,f.shotId]);const p=await store.getProject(f.projectId);
 const first=p.shots.find(s=>s.id===f.shotId);assert.deepEqual([first.index,first.audioStart,first.audioEnd,first.durationSeconds],[2,3,9,6],"second in play order: a reorder stores the creation convention, 1-based");assert.deepEqual(first.clipEdit,edit());
});
test("malformed edits fail before persistence and trusted batch clip clearing removes edit",async()=>{
 const f=await fixture();await enable(f);const p=await store.getProject(f.projectId);
 await assert.rejects(()=>store.commitShotTimelineEdit(f.projectId,f.shotId,shotTimelineEditExpected(p.shots[0],p.timelineEditMode),{...edit(),outFrame:999}),/edit/i);
 await store.applyShotPatches(f.projectId,[{shotId:f.shotId,patch:{clip:null,clipRunId:null}}]);
 assert.equal((await store.getProject(f.projectId)).shots[0].clipEdit,null);
});
test("manual beat grid is song-bound and replacement drops its grid",async()=>{
 const f=await fixture();const song={ref:{...ref,filename:"song.wav"},name:"Song",source:"upload",durationSeconds:60,attachedAt:"first"};await store.setProjectSong(f.projectId,song);
 const expected={ref:song.ref,attachedAt:song.attachedAt};
 assert.equal((await store.commitProjectBeatGrid(f.projectId,expected,{version:1,bpm:120,offsetSeconds:.25})).outcome,"saved");
 assert.equal((await store.getProject(f.projectId)).song.beatGrid.bpm,120);
 await store.setProjectSong(f.projectId,{...song,attachedAt:"replacement"});
 assert.equal((await store.getProject(f.projectId)).song.beatGrid,undefined);
 assert.equal((await store.commitProjectBeatGrid(f.projectId,expected,{version:1,bpm:120,offsetSeconds:0})).outcome,"stale");
});
test("trusted patch owners reject an edit belonging to another active or original take",async()=>{
 const f=await fixture();await enable(f);const before=await store.getProject(f.projectId);
 await assert.rejects(()=>store.updateShot(f.projectId,f.shotId,{clipEdit:edit("other")}),/selected take/);
 assert.deepEqual((await store.getProject(f.projectId)).shots[0],before.shots[0]);
 await assert.rejects(()=>store.updateShot(f.projectId,f.shotId,{originalClip:ref,originalClipRunId:"original",originalClipEdit:edit("other")}),/Original timeline edit/);
 assert.deepEqual((await store.getProject(f.projectId)).shots[0],before.shots[0]);
});

test("atomic edit save refuses broken neighbour handles before verification or persistence",async()=>{
 const f=await fixture(),second=await store.addShot(f.projectId,{label:"Incoming",prompt:"Another moment."});
 await store.updateShot(f.projectId,second.id,{clip:ref,clipRunId:"run-a",status:"completed",stage:"done"});
 let current=await store.getProject(f.projectId);
 const incoming={...edit(),videoOverlapFrames:24,audioOverlapFrames:12};
 const enabled=await store.commitProjectTimelineEdits(f.projectId,projectTimelineEditExpected(current),[{shotId:f.shotId,edit:edit()},{shotId:second.id,edit:incoming}],{version:1,fps:24});
 assert.equal(enabled.outcome,"saved");current=enabled.project;
 const unfinished=await store.addShot(f.projectId,{label:"Unfinished future shot",prompt:"Later."});
 current=await store.getProject(f.projectId);
 const allowed=await store.commitShotTimelineEdit(f.projectId,second.id,shotTimelineEditExpected(current.shots[1],current.timelineEditMode),{...incoming,audioOverlapFrames:6});
 assert.equal(allowed.outcome,"saved","unrelated unrendered Shots do not block a valid join edit");
 current=allowed.project;
 assert.equal(current.shots.find(shot=>shot.id===unfinished.id).clip,null);

 const before=structuredClone(current);let verified=0;
 await assert.rejects(()=>store.commitShotTimelineEdit(f.projectId,f.shotId,shotTimelineEditExpected(current.shots[0],current.timelineEditMode),{...edit(),outFrame:60,holdFrames:0},async()=>{verified++;}),/24.*previous Shot.*12/);
 assert.equal(verified,0);assert.deepEqual(await store.getProject(f.projectId),before);
 await assert.rejects(()=>store.commitShotTimelineEdit(f.projectId,second.id,shotTimelineEditExpected(current.shots[1],current.timelineEditMode),{...incoming,inFrame:4},async()=>{verified++;}),/24.*pre-roll.*4/);
 assert.equal(verified,0);assert.deepEqual(await store.getProject(f.projectId),before);
 const invalid=await fixture(),unconverted=await store.getProject(invalid.projectId);
 await assert.rejects(()=>store.commitProjectTimelineEdits(invalid.projectId,projectTimelineEditExpected(unconverted),[{shotId:invalid.shotId,edit:{...edit(),videoOverlapFrames:1}}],{version:1,fps:24}),/first Shot/);
 assert.deepEqual(await store.getProject(invalid.projectId),unconverted);
});
