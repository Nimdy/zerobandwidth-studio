import test from 'node:test';
import assert from 'node:assert/strict';
import {filmSectionProjectionErrors,filmBoardProjectionErrors} from '../lib/projects/planning/film-board-projection.ts';
import {createFilmShotProposal,composeRecordedFilmShotProposal} from '../lib/projects/planning/film-shot-proposal.ts';
import {compileFilmScenePlan,compileFilmShotPlan} from '../lib/projects/planning/film-plan.ts';
import {planningSha} from '../lib/projects/planning/staleness.ts';
import {filmPlanFixture,sceneProposal,shotProposal} from './film-plan-fixture.mjs';
import {filmBoardApprovalFixture} from './film-board-approval-fixture.mjs';
const good=r=>{assert.equal(r.ok,true,r.error??JSON.stringify(r.errors));return r.value??r;};
function fixture(at=0){const material=filmPlanFixture(),scenePlan=good(compileFilmScenePlan(sceneProposal(material),material)),plan=good(compileFilmShotPlan(shotProposal(material,at),scenePlan,material));
 const content=good(createFilmShotProposal(plan,scenePlan,material,{runSeed:9,names:[],wardrobeReferenceSha256ByCharacter:{}})),project=filmBoardApprovalFixture(),id=`source-${at}`;
 const panels=good(composeRecordedFilmShotProposal(content,scenePlan,material,id)).shots.map((row,order)=>({...project.storyboardBoard.panels[0],...row.panel,id:`panel-${order}`,order}));
 project.storyboardBoard.panels=panels;
 return {project,panels,record:{material,scenePlan,artifact:{id,projectId:project.id,kind:'film.shots',key:plan.sceneId,status:'accepted',content,contentSha:planningSha(content)}}};}
test('a complete source scene projects before its neighbours without falsely approving an incomplete Film',()=>{
 for(const at of [0,1]){const f=fixture(at);assert.deepEqual(filmSectionProjectionErrors(f.project,at+1,f.panels,f.record),[]);assert.ok(filmBoardProjectionErrors(f.project,[f.record]).length);}
});
test('section projection still requires every accepted shot exactly once and in its declared scene',()=>{
 for(const edit of [p=>p.pop(),p=>p.push(structuredClone(p[0])),p=>{p[0].sceneNumber=2;},p=>{delete p[0];}]){
  const f=fixture(),panels=structuredClone(f.panels);edit(panels);assert.doesNotThrow(()=>filmSectionProjectionErrors(f.project,1,panels,f.record));assert.ok(filmSectionProjectionErrors(f.project,1,panels,f.record).length);}
 const f=fixture();assert.ok(filmSectionProjectionErrors(f.project,2,f.panels,f.record).length);assert.ok(filmSectionProjectionErrors(f.project,1,[],f.record).length);
});
test('section validation preserves the full recorded picture, motion, integer frames and exact dialogue authority',()=>{
 for(const edit of [p=>{p.castExcluded=true;},p=>{p.sketchPrompt=p.sketchPrompt+' ';},p=>{p.holdSeconds+=0.01;},p=>{p.film.dialogue[0].line.text+=' ';},p=>{p.plan.motion.subject+=' Extra.';},p=>{p.motion='  His coat moves.  ';},p=>{delete p.film;}]){
  const f=fixture(),panels=structuredClone(f.panels);edit(panels[0]);assert.ok(filmSectionProjectionErrors(f.project,1,panels,f.record).length);}
});
