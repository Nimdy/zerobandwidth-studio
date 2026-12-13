import test from 'node:test';
import assert from 'node:assert/strict';
import {createFilmShotProposal,readFilmShotProposal,readFilmShotContent,composeRecordedFilmShotProposal} from '../lib/projects/planning/film-shot-proposal.ts';
import {compileFilmScenePlan,compileFilmShotPlan} from '../lib/projects/planning/film-plan.ts';
import {filmBoardProjectionErrors} from '../lib/projects/planning/film-board-projection.ts';
import {filmBoardApprovalFixture} from './film-board-approval-fixture.mjs';
import {planningSha} from '../lib/projects/planning/staleness.ts';
import {filmPlanFixture,sceneProposal,shotProposal} from './film-plan-fixture.mjs';
const good=r=>{assert.equal(r.ok,true,r.error??JSON.stringify(r.errors));return r.value??r;};
function fixture(){const material=filmPlanFixture(),scenePlan=good(compileFilmScenePlan(sceneProposal(material),material)),plan=good(compileFilmShotPlan(shotProposal(material),scenePlan,material));
 return {material,scenePlan,plan,context:{runSeed:70707,names:['A library name'],wardrobeReferenceSha256ByCharacter:{'person-1':'a'.repeat(64)}}};}
test('recorded Film preview freezes exact strings and seed while identifying its reference snapshot as wardrobe-only',()=>{
 const f=fixture(),p=good(createFilmShotProposal(f.plan,f.scenePlan,f.material,f.context)),before=JSON.stringify(p);
 f.context.names.push('Later');f.context.wardrobeReferenceSha256ByCharacter['person-1']='b'.repeat(64);
 assert.equal(JSON.stringify(p),before);assert.equal(Object.isFrozen(p.preview.shots),true);assert.equal(p.preview.referenceSnapshotPurpose,'wardrobe-confirmation-only');
 assert.deepEqual(good(readFilmShotProposal(p,f.scenePlan,f.material)),p);assert.equal(p.preview.shots.some(s=>Object.hasOwn(s,'inputs')||Object.hasOwn(s,'acceptedImages')),false);
 for(const line of p.plan.shots.flatMap(s=>s.dialogue))for(const shot of p.preview.shots){assert.equal(shot.stillInstruction.includes(line.line.text),false);assert.equal(shot.motionInstruction.includes(line.line.text),false);}
});
test('projection supplies the actual artifact ID without changing any previewed render words or seed',()=>{
 const f=fixture(),p=good(createFilmShotProposal(f.plan,f.scenePlan,f.material,f.context)),out=good(composeRecordedFilmShotProposal(p,f.scenePlan,f.material,'actual-artifact-123'));
 assert.equal(out.shots.length,p.preview.shots.length);for(const [at,shot]of out.shots.entries()){const expected=p.preview.shots[at];assert.equal(shot.panel.film.artifactId,'actual-artifact-123');assert.equal(shot.panel.plan.artifactId,'actual-artifact-123');
 assert.equal(shot.panel.sketchPrompt,expected.sketchPrompt);assert.equal(shot.stillInstruction,expected.stillInstruction);assert.equal(shot.motionInstruction,expected.motionInstruction);assert.equal(shot.panel.seed,expected.seed);}
});
test('altered preview strings, picture, frame count, seed and composer version refuse rather than silently regenerate accepted bytes',()=>{
 const f=fixture(),p=good(createFilmShotProposal(f.plan,f.scenePlan,f.material,f.context));
 for(const change of [p=>{p.preview.shots[0].stillInstruction+=' Extra.';},p=>{p.preview.shots[0].motionInstruction+=' Extra.';},p=>{p.preview.shots[0].sketchPrompt+=' Extra.';},p=>{p.preview.shots[0].seed++;},
 p=>{p.preview.shots[0].durationFrames++;},p=>{p.preview.shots[0].picture.castExcluded=true;},p=>{p.preview.composerVersion='film-panel@old';},p=>{p.preview.runSeed++;}]){
 const bad=structuredClone(p);change(bad);assert.equal(readFilmShotProposal(bad,f.scenePlan,f.material).ok,false);assert.equal(composeRecordedFilmShotProposal(bad,f.scenePlan,f.material,'real').ok,false);}
});
test('historical pure plans stay readable but have no preview authority; context holes and invalid source refuse',()=>{
 const f=fixture(),old=good(readFilmShotContent(f.plan,f.scenePlan,f.material));assert.equal(old.proposal,null);assert.deepEqual(old.plan,f.plan);
 for(const edit of [c=>{c.runSeed=NaN;},c=>{c.runSeed=1.5;},c=>{c.names=[, 'Other'];},c=>{c.wardrobeReferenceSha256ByCharacter['person-1']='not-sha';}]){const c=structuredClone(f.context);edit(c);assert.equal(createFilmShotProposal(f.plan,f.scenePlan,f.material,c).ok,false);}
 const p=good(createFilmShotProposal(f.plan,f.scenePlan,f.material,f.context));f.material.clock.fps=30;assert.equal(readFilmShotProposal(p,f.scenePlan,f.material).ok,false);
});

test('the full accepted preview governs projected picture/motion/seed as well as exact source metadata',()=>{
 const f=fixture(),project=filmBoardApprovalFixture(),records=[],panels=[];
 for(let at=0;at<f.material.notes.scenes.length;at++){const plan=good(compileFilmShotPlan(shotProposal(f.material,at),f.scenePlan,f.material)),proposal=good(createFilmShotProposal(plan,f.scenePlan,f.material,f.context)),id=`accepted-${at}`;
  records.push({material:f.material,scenePlan:f.scenePlan,artifact:{id,projectId:project.id,kind:'film.shots',key:plan.sceneId,status:'accepted',content:proposal,contentSha:planningSha(proposal)}});
  for(const shot of good(composeRecordedFilmShotProposal(proposal,f.scenePlan,f.material,id)).shots){const order=panels.length;panels.push({...project.storyboardBoard.panels[0],...shot.panel,id:`projected-${order}`,order});}}
 project.storyboardBoard.panels=panels;assert.deepEqual(filmBoardProjectionErrors(project,records),[]);
 const bare=structuredClone(records);bare[0].artifact.content=bare[0].artifact.content.plan;bare[0].artifact.contentSha=planningSha(bare[0].artifact.content);
 assert.ok(filmBoardProjectionErrors(project,bare).some(e=>e.reason.includes('no recorded exact preview')),'a valid accepted bare historical plan has no current preview authority');
 for(const change of [p=>{p.sketchPrompt+=' New instruction.';},p=>{p.seed++;},p=>{p.castExcluded=true;},p=>{p.plan.motion.subject='He waves.';},p=>{p.subjectArrows=[{id:'new',from:{x:0,y:0},to:{x:1,y:1}}];},p=>{p.plan.presence=undefined;}]){
  const edited=structuredClone(project);change(edited.storyboardBoard.panels[0]);assert.doesNotThrow(()=>filmBoardProjectionErrors(edited,records));assert.ok(filmBoardProjectionErrors(edited,records).length);}
});
