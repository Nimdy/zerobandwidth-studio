import { test } from "node:test";
import assert from "node:assert/strict";
import * as store from "@/lib/projects/store";
import { stillDirectionExpected, stillDirectionRevision } from "@/lib/projects/artist-still-direction-authority";
const content={version:1,exactInstruction:"  Artist's exact still.\n",inputs:[],treatment:{mode:"custom",text:""},compositionText:"Artist's exact still.",subjectText:""};
const direction={...content,revision:stillDirectionRevision(content),acceptedAt:"2026-09-08T00:00:00.000Z"};
async function fixture(){const p=await store.createProject({name:"Artist direction"});const s=await store.addShot(p.id,{label:"Still",prompt:"Old motion fallback."});return {p:await store.getProject(p.id),id:s.id};}
test("acceptance stores exact direction, preserves current artwork, and separates legacy motion",async()=>{
 const f=await fixture();
 const still={filename:"accepted.png",subfolder:"test",type:"output"};const clip={...still,filename:"accepted.mp4"};
 await store.updateShot(f.p.id,f.id,{keyframe:still,keyframeRunId:"accepted-still",clip,clipRunId:"accepted-clip",output:clip,status:"approved",stage:"done",takes:[{clip,clipRunId:"older-clip",createdAt:"2026-09-08T00:00:00.000Z"}]});
 f.p=await store.getProject(f.p.id);const s=f.p.shots[0];const before=structuredClone(s);
 const result=await store.commitStillDirection(f.p.id,s.id,stillDirectionExpected(f.p,s),direction);
 assert.equal(result.outcome,"saved");const shot=result.project.shots[0];
 assert.deepEqual(shot.stillDirection,direction);assert.equal(shot.prompt,content.exactInstruction);
 assert.equal(shot.motionPrompt,before.prompt);assert.deepEqual(shot.keyframe,before.keyframe);assert.deepEqual(shot.clip,before.clip);assert.deepEqual(shot.review,before.review);
 assert.deepEqual(shot.takes,before.takes);assert.equal(shot.status,"approved");assert.equal(shot.keyframeRunId,"accepted-still");assert.equal(shot.clipRunId,"accepted-clip");
 assert.deepEqual((await store.getProject(f.p.id)).shots[0].stillDirection,direction);
});
test("a competing still acceptance cannot overwrite a newer revision",async()=>{
 const f=await fixture();const expected=stillDirectionExpected(f.p,f.p.shots[0]);
 assert.equal((await store.commitStillDirection(f.p.id,f.id,expected,direction)).outcome,"saved");
 assert.equal((await store.commitStillDirection(f.p.id,f.id,expected,direction)).outcome,"stale");
});
test("empty and whitespace legacy motion fallbacks remain exact when a still is accepted",async()=>{
 for(const motionPrompt of ["","  ","Already exact motion."]){
  const f=await fixture();await store.updateShot(f.p.id,f.id,{motionPrompt});
  const p=await store.getProject(f.p.id);const shot=p.shots[0];
  const result=await store.commitStillDirection(p.id,shot.id,stillDirectionExpected(p,shot),direction);
  assert.equal(result.outcome,"saved");
  assert.equal(result.project.shots[0].motionPrompt,motionPrompt.trim()?motionPrompt:"Old motion fallback.");
 }
});
test("acceptance refuses scoped active work and invalid content; unrelated shot remains editable",async()=>{
 const f=await fixture();const second=await store.addShot(f.p.id,{label:"Busy",prompt:"Other."});
 await store.updateShot(f.p.id,second.id,{status:"queued",promptId:"job"});
 let p=await store.getProject(f.p.id);assert.equal((await store.commitStillDirection(p.id,f.id,stillDirectionExpected(p,p.shots[0]),direction)).outcome,"saved");
 p=await store.getProject(f.p.id);const busy=p.shots.find(s=>s.id===second.id);
 assert.equal((await store.commitStillDirection(p.id,busy.id,stillDirectionExpected(p,busy),direction)).outcome,"busy");
 await assert.rejects(()=>store.commitStillDirection(p.id,f.id,"x",{...direction,revision:"a".repeat(64)}),/direction/i);
});
