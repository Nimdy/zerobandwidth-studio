import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixture,projectAll,composed,accepted,board,store,characters,server,writer} from './film-projection-writer-fixture.mjs';
test('the existing locked writer stores exact Film words, frames and unvoiced dialogue without approving a future still',async()=>{
 const f=await fixture();await projectAll(f);const result=await board(f),expected=f.shots.flatMap(row=>composed(f,row));
 assert.equal(result.panels.length,expected.length);for(const [at,panel]of result.panels.entries()){
  assert.equal(panel.beat,expected[at].beat);assert.equal(panel.sketchPrompt,expected[at].sketchPrompt);assert.deepEqual(panel.film,expected[at].film);assert.deepEqual(panel.plan,expected[at].plan);assert.equal(panel.holdSeconds,expected[at].holdSeconds);assert.equal(panel.art,null);assert.equal(Object.hasOwn(panel,'stillDirection'),false);}
 assert.deepEqual(await server.filmBoardProjectionErrorsNow(await store.getProject(f.project.id)),[]);
});
test('a raw-source change after composition refuses despite an unchanged board CAS, leaving every panel untouched',async()=>{
 const f=await fixture(),before=await board(f),panels=composed(f,f.shots[0]);await store.updateProject(f.project.id,{treatment:f.material.notes.source.treatment+' '});
 const current=await board(f);assert.equal(current.updatedAt,before.updatedAt);
 await assert.rejects(store.replaceStoryboardSection(f.project.id,1,panels,current.updatedAt));assert.deepEqual(await board(f),current);
});
test('new accepted identity refreshes Film metadata and keeps stable slots while a bare accepted plan cannot write',async()=>{
 const f=await fixture();await projectAll(f);const before=await board(f),row=f.shots[0],replacement=accepted(f.project.id,row.kind,row.key,row.content,row.inputs);
 await writer.projectFilmSceneShots({projectId:f.project.id,artifact:replacement,confirm:[]});const next=await board(f);
 assert.deepEqual(next.panels.map(p=>p.id),before.panels.map(p=>p.id));assert.equal(next.panels[0].film.artifactId,replacement.id);
 const bare=accepted(f.project.id,row.kind,row.key,row.content.plan,row.inputs);const frozen=await board(f);
 await assert.rejects(writer.projectFilmSceneShots({projectId:f.project.id,artifact:bare,confirm:[]}));assert.deepEqual(await board(f),frozen);
});
test('cast-only tampering refuses before writing and superseded accepted inputs cannot be acknowledged into approval',async()=>{
 const f=await fixture(),before=await board(f);
 for(const edit of [p=>{p.castExcluded=true;},p=>{delete p.film;},p=>{p.motion='  His coat moves.  ';}]){const panels=structuredClone(composed(f,f.shots[0]));edit(panels[0]);
  await assert.rejects(store.replaceStoryboardSection(f.project.id,1,panels,before.updatedAt));assert.deepEqual(await board(f),before);}
 await projectAll(f);const p=await store.getProject(f.project.id);const fence=await server.prepareFilmBoardProjection(p);assert.equal(typeof fence,'function');
 const old=f.rows.find(row=>row.kind==='film.design.style');accepted(f.project.id,old.kind,old.key,{...old.content,grade:old.content.grade+' Changed.'},old.inputs);
 assert.throws(fence);const frozen=await board(f);await assert.rejects(store.setStoryboardBoardApproval(f.project.id,true,{acknowledge:[{code:'W1',panelId:frozen.panels[0].id,note:'I approve'}]}));assert.deepEqual(await board(f),frozen);
});
test('writeDb precommit fence catches an accepted artifact superseded during its temporary-file await',async()=>{
 const f=await fixture(),row=f.shots[0],before=await board(f),original=fs.writeFile;let changed=false;
 const stub=mock.method(fs,'writeFile',async function(file,...args){const result=await original.call(this,file,...args);
  if(!changed&&path.basename(String(file)).startsWith('.db.')&&String(file).endsWith('.tmp')){changed=true;accepted(f.project.id,row.kind,row.key,row.content,row.inputs);}return result;});
 try{await assert.rejects(store.replaceStoryboardSection(f.project.id,1,composed(f,row),before.updatedAt));assert.equal(changed,true);assert.deepEqual(await board(f),before);}finally{stub.mock.restore();}
});

test('a concurrent library edit remains a documented snapshot boundary and the next current-use read refuses it',async()=>{
 const f=await fixture();await projectAll(f);assert.deepEqual(await server.filmBoardProjectionErrorsNow(await store.getProject(f.project.id)),[]);
 const before=await board(f),old=f.shots[0],row=accepted(f.project.id,old.kind,old.key,old.content,old.inputs),original=fs.writeFile;let changed=false;
 const stub=mock.method(fs,'writeFile',async function(file,...args){const result=await original.call(this,file,...args);
  if(!changed&&path.basename(String(file)).startsWith('.db.')&&String(file).endsWith('.tmp')){changed=true;await characters.updateCharacter(f.material.presence.people[0].characterId,{name:'Changed during project commit'});}return result;});
 try{await store.replaceStoryboardSection(f.project.id,1,composed(f,row),before.updatedAt);assert.equal(changed,true);}finally{stub.mock.restore();}
 const project=await store.getProject(f.project.id);assert.ok((await server.filmBoardProjectionErrorsNow(project)).length);
 await assert.rejects(server.prepareFilmBoardProjection(project));const frozen=await board(f);
 await assert.rejects(store.setStoryboardBoardApproval(f.project.id,true));assert.deepEqual(await board(f),frozen);
});
