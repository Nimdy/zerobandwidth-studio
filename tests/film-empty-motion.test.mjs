import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {filmPlanFixture,sceneProposal,shotProposal} from './film-plan-fixture.mjs';
const motion=await import('@/lib/projects/planning/director-motion');
const stub=mock.module('@/lib/projects/planning/director-motion',{namedExports:{...motion,composeDirectorMotionText:()=>''}});
const {compileFilmScenePlan,compileFilmShotPlan}=await import('@/lib/projects/planning/film-plan');
const {createFilmShotProposal}=await import('@/lib/projects/planning/film-shot-proposal');
test('a filtered-empty directed motion cannot create an accepted Film preview or fall back to still words',()=>{
 try{const material=filmPlanFixture(),scene=compileFilmScenePlan(sceneProposal(material),material);assert.equal(scene.ok,true);
 const shots=compileFilmShotPlan(shotProposal(material),scene.value,material);assert.equal(shots.ok,true);
 const result=createFilmShotProposal(shots.value,scene.value,material,{runSeed:1,names:[],wardrobeReferenceSha256ByCharacter:{}});
 assert.equal(result.ok,false);assert.match(result.error,/no motion instruction/);
 }finally{stub.restore();}
});
