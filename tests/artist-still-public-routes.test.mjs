import { test } from "node:test";
import assert from "node:assert/strict";
import * as store from "@/lib/projects/store";
import * as artist from "@/app/api/projects/[projectId]/shots/[shotId]/keyframe/render/artist/route";
import * as plain from "@/app/api/projects/[projectId]/shots/[shotId]/keyframe/render/route";
import * as drawing from "@/app/api/projects/[projectId]/shots/[shotId]/keyframe/render/from-sketch/route";
import * as character from "@/app/api/projects/[projectId]/shots/[shotId]/keyframe/render/conditioned/route";
import * as bulk from "@/app/api/projects/[projectId]/shots/render-all/route";

test("every current and compatibility still URL requires review before a new render",async()=>{
 const project=await store.createProject({name:"Unreviewed legacy route"});
 const shot=await store.addShot(project.id,{label:"Legacy",prompt:"A simple uncast scene."});
 const context={params:Promise.resolve({projectId:project.id,shotId:shot.id})};
 for(const [name,route] of Object.entries({artist,plain,drawing,character})){
  const result=await route.POST(new Request("http://test",{method:"POST",body:JSON.stringify(name === "artist" ? {expectedDirectionRevision:"a".repeat(64)} : {})}),context);
  assert.equal(result.status,409,name);assert.match((await result.json()).error,/Review and accept/i,name);
 }
 const response=await bulk.POST(new Request("http://test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({phase:"keyframes"})}),{params:Promise.resolve({projectId:project.id})});
 const body=await response.json();assert.equal(response.status,200);assert.equal(body.admitted.length,0);assert.equal(body.refused[0].shotId,shot.id);
 assert.match(body.refused[0].reason,/Review and accept/);
 const after=await store.getProject(project.id);assert.equal(after.shots[0].status,"draft");assert.equal(after.shots[0].keyframeRunId,null);
});


test("canonical artist render rejects missing, malformed or extra direction proofs before admission",async()=>{
 const context={params:Promise.resolve({projectId:"missing-project",shotId:"missing-shot"})};
 for(const body of ["", "{}", "null", "[]", "{", JSON.stringify({expectedDirectionRevision:42}), JSON.stringify({expectedDirectionRevision:["a".repeat(64)]}), JSON.stringify({expectedDirectionRevision:"x"+"a".repeat(64)}), JSON.stringify({expectedDirectionRevision:"A".repeat(64)}), JSON.stringify({expectedDirectionRevision:"a".repeat(63)}), JSON.stringify({expectedDirectionRevision:"a".repeat(64),prompt:"injected"})]){
  const result=await artist.POST(new Request("http://test",{method:"POST",body}),context);
  assert.equal(result.status,400,body);
  assert.match((await result.json()).error,/direction|expectedDirectionRevision/i);
 }
 const valid=await artist.POST(new Request("http://test",{method:"POST",body:JSON.stringify({expectedDirectionRevision:"a".repeat(64)})}),context);
 assert.equal(valid.status,404,"a well-shaped proof reaches the existing resource authority");
});

/*
 * THE STILLS VERB BINDS A REVIEWED BATCH (Completion Matrix P0 #5, 2026-11-27). The still step's batch names, for every
 * shot, the revision of the accepted direction its row showed. The real route refuses a malformed or partial map whole,
 * before any admission, and the real admission refuses, for that shot only, a direction that has moved since; nothing
 * is claimed and no Run is written.
 */
test("the stills verb refuses a malformed revision map whole, and a moved direction for its own shot, writing nothing",async()=>{
 const {stillDirectionExpected}=await import("@/lib/projects/artist-still-direction-authority");
 const {artistDirection}=await import("./artist-direction-fixture.mjs");
 const project=await store.createProject({name:"Reviewed batch"});
 const shot=await store.addShot(project.id,{label:"Moved",prompt:"A simple uncast scene."});
 const current=artistDirection([],"The words accepted after the batch was read.");
 const stored=await store.getProject(project.id);
 assert.equal((await store.commitStillDirection(project.id,shot.id,stillDirectionExpected(stored,stored.shots[0]),current)).outcome,"saved","fixture: an accepted direction");
 const shown=artistDirection([],"The words the batch row showed.");
 const post=body=>bulk.POST(new Request("http://test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),{params:Promise.resolve({projectId:project.id})});
 for(const body of [
  {phase:"clips",shotIds:[shot.id],expectedDirectionRevisions:{[shot.id]:shown.revision}},
  {phase:"keyframes",expectedDirectionRevisions:{[shot.id]:shown.revision}},
  {phase:"keyframes",shotIds:[shot.id],expectedDirectionRevisions:{}},
  {phase:"keyframes",shotIds:[shot.id],expectedDirectionRevisions:{[shot.id]:"x"}},
  {phase:"keyframes",shotIds:[shot.id],expectedDirectionRevisions:{[shot.id]:shown.revision,other:shown.revision}},
  {phase:"keyframes",shotIds:[shot.id],expectedDirectionRevisions:[shown.revision]},
 ]){
  const response=await post(body);
  assert.equal(response.status,400,JSON.stringify(body));
  assert.match((await response.json()).error,/one SHA-256 revision for each shot in shotIds/);
 }
 const response=await post({phase:"keyframes",shotIds:[shot.id],expectedDirectionRevisions:{[shot.id]:shown.revision}});
 assert.equal(response.status,200);
 const body=await response.json();
 assert.deepEqual(body.admitted,[]);
 assert.equal(body.refused[0].shotId,shot.id);
 assert.match(body.refused[0].reason,/displayed accepted direction changed/);
 const after=(await store.getProject(project.id)).shots[0];
 assert.equal(after.status,"draft");assert.equal(after.keyframeRunId,null);
 assert.equal(after.stillDirection.revision,current.revision,"the accepted direction is untouched");
});
