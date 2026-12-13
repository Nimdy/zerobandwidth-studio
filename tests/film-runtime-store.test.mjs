import test,{mock} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
import {fixture,projectAll,composed,accepted} from './film-projection-writer-fixture.mjs';
import {drawEveryPanel} from './board-drawn-fixture.mjs';
const store=await import('@/lib/projects/store'),build=await import('@/lib/projects/storyboard-build-server');
const {storyboardBoardContentSha256}=await import('@/lib/projects/board-approval');
// Drawn first, because a board is approved only once every panel is sketched.
async function approve(f){await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'db.json'),f.project.id);try{return await store.setStoryboardBoardApproval(f.project.id,true);}catch(error){if(!error.openBlocks)throw error;
 return store.setStoryboardBoardApproval(f.project.id,true,{acknowledge:error.openBlocks.map(row=>({code:row.code,panelId:row.panelId??null,note:'Explicit artist fixture acknowledgement of this recorded finding.'}))});}}
const addInput=p=>({label:p.beat,sceneNumber:p.sceneNumber,storyboardPanelId:p.panelId,prompt:p.prompt,motionPrompt:p.motionPrompt,durationSeconds:p.durationSeconds});
async function ready(options={source:true}){const f=await fixture(options);await projectAll(f);await approve(f);const project=await store.getProject(f.project.id),preview=await build.previewStoryboardBuild(f.project.id);
 assert.equal(preview.outcome,'ready');return{...f,project,plan:preview.plan,sha:storyboardBoardContentSha256(project)};}
test('Film build stores cast, seed, exact frame/script metadata and draft instructions together, without accepting stills or fabricating voice',async()=>{
 const f=await ready(),result=await build.buildProjectFromStoryboardBoard(f.project.id);assert.equal(result.outcome,'built',JSON.stringify(result));assert.equal(result.shots.length,f.plan.shots.length);
 const project=await store.getProject(f.project.id);for(const [at,shot]of result.shots.entries()){const planned=f.plan.shots[at];assert.equal(shot.prompt,planned.prompt);assert.equal(shot.motionPrompt,planned.motionPrompt);assert.equal(shot.seed,planned.seed);assert.equal(shot.fps,planned.film.fps);assert.equal(shot.durationSeconds,planned.durationSeconds);assert.deepEqual(shot.castMemberIds,planned.castMemberIds);assert.deepEqual(shot.film,planned.film);assert.ok(project.castDescriptors[shot.castMemberIds[0]].sourceArtifact);assert.equal(shot.keyframe,null);assert.equal(shot.clip,null);assert.equal(shot.stillDirection,undefined);assert.equal(shot.voiceLine,undefined);assert.equal(shot.audio,null);}
 assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome,'already-built');
});
test('Film add refuses missing precondition, altered instruction, changed board and missing source without any partial Shot',async()=>{
 const f=await ready(),planned=f.plan.shots[0],input=addInput(planned),option={filmBoard:{contentSha256:f.sha,panelId:planned.panelId}};
 await assert.rejects(store.addShot(f.project.id,input));await assert.rejects(store.addShot(f.project.id,{...input,prompt:input.prompt+' Extra.'},option));
 await assert.rejects(store.addShot(f.project.id,input,{filmBoard:{...option.filmBoard,contentSha256:'f'.repeat(64)}}));assert.deepEqual((await store.getProject(f.project.id)).shots,[]);
 await fs.unlink(path.join(process.env.COMFY_OUTPUT_DIR,f.sourceRef.subfolder,f.sourceRef.filename));
 await assert.rejects(store.addShot(f.project.id,input,option));assert.deepEqual((await store.getProject(f.project.id)).shots,[]);
});
test('two concurrent Film adds cannot duplicate one panel and each successful Shot is complete',async()=>{
 const f=await ready(),planned=f.plan.shots[0],input=addInput(planned),option={filmBoard:{contentSha256:f.sha,panelId:planned.panelId}};
 const out=await Promise.allSettled([store.addShot(f.project.id,input,option),store.addShot(f.project.id,input,option)]);assert.equal(out.filter(r=>r.status==='fulfilled').length,1);
 const project=await store.getProject(f.project.id);assert.equal(project.shots.length,1);assert.deepEqual(project.shots[0].film,planned.film);assert.deepEqual(project.shots[0].castMemberIds,planned.castMemberIds);
});
test('a changed raw source after preview refuses a Film add before the Shot can exist',async()=>{
 const f=await ready(),planned=f.plan.shots[0];await store.updateProject(f.project.id,{treatment:f.material.notes.source.treatment+' '});
 await assert.rejects(store.addShot(f.project.id,addInput(planned),{filmBoard:{contentSha256:f.sha,panelId:planned.panelId}}));assert.deepEqual((await store.getProject(f.project.id)).shots,[]);
});

test('explicit Film refresh restores its recorded seed and metadata while preserving existing media and receipt links',async()=>{
 const f=await ready(),built=await build.buildProjectFromStoryboardBoard(f.project.id),shot=built.shots[0],old=f.shots[0];
 const kept={keyframe:{filename:'kept.png',subfolder:'fixture',type:'output'},clip:{filename:'kept.mp4',subfolder:'fixture',type:'output'},keyframeRunId:'old-still-receipt',clipRunId:'old-clip-receipt'};
 await store.updateShot(f.project.id,shot.id,{...kept,seed:shot.seed+1});
 const replacement=accepted(f.project.id,old.kind,old.key,old.content,old.inputs),writer=await import('@/lib/projects/planning/film-shots-projection-server');
 await writer.projectFilmSceneShots({projectId:f.project.id,artifact:replacement,confirm:[]});
 const result=await build.refreshProjectShotsFromStoryboardBoard(f.project.id);assert.equal(result.outcome,'refreshed',JSON.stringify(result));assert.equal(result.refused.length,0);assert.ok(result.refreshed.some(s=>s.id===shot.id));
 const after=(await store.getProject(f.project.id)).shots.find(s=>s.id===shot.id);assert.equal(after.film.artifactId,replacement.id);assert.equal(after.seed,shot.seed);for(const [key,value]of Object.entries(kept))assert.deepEqual(after[key],value);assert.equal(after.stillDirection,undefined);
 const again=await build.refreshProjectShotsFromStoryboardBoard(f.project.id);assert.equal(again.refreshed.length,0);assert.equal(again.unchanged,built.shots.length);
});
test('stale Film source has a clear preview/refresh refusal, with no Shot text or metadata writes',async()=>{
 const f=await ready();await build.buildProjectFromStoryboardBoard(f.project.id);await store.updateProject(f.project.id,{treatment:f.material.notes.source.treatment+' '});const before=(await store.getProject(f.project.id)).shots;
 assert.equal((await build.previewStoryboardBuild(f.project.id)).outcome,'invalid-film-plan');assert.equal((await build.refreshProjectShotsFromStoryboardBoard(f.project.id)).outcome,'invalid-film-plan');assert.deepEqual((await store.getProject(f.project.id)).shots,before);
});
test('Film refresh refuses an active Shot and an old Shot revision through the existing source-write owner',async()=>{
 const f=await ready(),built=await build.buildProjectFromStoryboardBoard(f.project.id),shot=built.shots[0];await store.updateShot(f.project.id,shot.id,{seed:shot.seed+1,status:'queued'});
 const before=(await store.getProject(f.project.id)).shots.find(s=>s.id===shot.id),result=await build.refreshProjectShotsFromStoryboardBoard(f.project.id,{shotIds:[shot.id]});
 assert.equal(result.outcome,'refreshed');assert.equal(result.refreshed.length,0);assert.equal(result.refused.length,1);assert.deepEqual((await store.getProject(f.project.id)).shots.find(s=>s.id===shot.id),before);
 await assert.rejects(store.updateShot(f.project.id,shot.id,{}, {filmBoard:{contentSha256:f.sha,panelId:shot.storyboardPanelId,shotUpdatedAt:'old-revision'}}));
});

test('source movement after one Film Shot commits reports the complete prefix instead of leaving a half-cast Shot or a 500',async()=>{
 const f=await ready(),original=fs.rename;let changed=false;
 const stub=mock.method(fs,'rename',async function(from,to){const result=await original.call(this,from,to);
  if(!changed&&path.basename(String(from)).startsWith('.db.')&&path.basename(String(to))==='db.json'){changed=true;const row=f.shots[0];accepted(f.project.id,row.kind,row.key,row.content,row.inputs);}return result;});
 try{const result=await build.buildProjectFromStoryboardBoard(f.project.id);assert.equal(changed,true);assert.equal(result.outcome,'build-interrupted');assert.equal(result.shots.length,1);const project=await store.getProject(f.project.id);assert.equal(project.shots.length,1);assert.deepEqual(project.shots[0].castMemberIds,f.plan.shots[0].castMemberIds);assert.deepEqual(project.shots[0].film,f.plan.shots[0].film);}finally{stub.mock.restore();}
});
