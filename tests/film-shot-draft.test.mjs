import {parseFilmVisualSpecV1} from '../lib/projects/planning/film-visual.ts';
import {STORYBOARD_MAX_SKETCH_PROMPT_CHARS} from '../lib/projects/storyboard-board-types.ts';
import test from 'node:test';import assert from 'node:assert/strict';
import {planStoryboardShots,storyboardShotRefreshPatch} from '../lib/projects/storyboard-shot-plan.ts';
import {parseFilmPanelMetadata} from '../lib/projects/film-board-types.ts';
import {compileFilmScenePlan,compileFilmShotPlan} from '../lib/projects/planning/film-plan.ts';
import {createFilmShotProposal,composeRecordedFilmShotProposal} from '../lib/projects/planning/film-shot-proposal.ts';
import {filmBoardProjectionErrors} from '../lib/projects/planning/film-board-projection.ts';
import {planningSha} from '../lib/projects/planning/staleness.ts';
import {filmPlanFixture,sceneProposal,shotProposal} from './film-plan-fixture.mjs';
import {filmBoardApprovalFixture} from './film-board-approval-fixture.mjs';
const good=r=>{assert.equal(r.ok,true,r.error??JSON.stringify(r.errors));return r.value??r;};
function fixture(){const material=filmPlanFixture(),scenePlan=good(compileFilmScenePlan(sceneProposal(material),material)),project=filmBoardApprovalFixture(),records=[],panels=[],previews=[];
 for(let at=0;at<material.notes.scenes.length;at++){const plan=good(compileFilmShotPlan(shotProposal(material,at),scenePlan,material)),content=good(createFilmShotProposal(plan,scenePlan,material,{runSeed:7,names:[],wardrobeReferenceSha256ByCharacter:{}})),id=`accepted-${at}`;
  records.push({material,scenePlan,artifact:{id,projectId:project.id,kind:'film.shots',key:plan.sceneId,status:'accepted',content,contentSha:planningSha(content)}});
  for(const shot of good(composeRecordedFilmShotProposal(content,scenePlan,material,id)).shots){const order=panels.length;panels.push({...project.storyboardBoard.panels[0],...shot.panel,id:`panel-${order}`,order});previews.push(shot);}}
 project.storyboardBoard.panels=panels;return{project,records,previews};}
test('Film build planning carries exact recorded instruction drafts and frames without composing mutable board style',()=>{
 const f=fixture();assert.deepEqual(filmBoardProjectionErrors(f.project,f.records),[]);
 f.project.storyboardBoard.styleContract={world:'UNAPPROVED WORLD',staging:'UNAPPROVED STAGING',light:'UNAPPROVED LIGHT',filmLook:'UNAPPROVED FINISH',tags:'UNAPPROVED TAGS'};
 const result=planStoryboardShots({board:f.project.storyboardBoard,characters:[],castLimit:2});
 for(const [at,shot]of result.shots.entries()){const preview=f.previews[at];assert.equal(shot.prompt,preview.stillInstruction);assert.equal(shot.motionPrompt,preview.motionInstruction);assert.equal(shot.durationSeconds,preview.panel.film.durationFrames/25);
  assert.deepEqual(shot.castMemberIds,['person-1']);assert.deepEqual(shot.film,preview.panel.film);assert.equal(Object.hasOwn(shot,'stillDirection'),false);assert.equal(Object.hasOwn(shot,'voiceLine'),false);assert.equal(Object.hasOwn(shot,'audio'),false);assert.equal(shot.prompt.includes('UNAPPROVED'),false);}
});
test('historical metadata stays readable but missing, malformed or changed instruction drafts cannot build as current Film',()=>{
 const f=fixture(),old=structuredClone(f.project.storyboardBoard.panels[0].film);delete old.draftInstructions;assert.ok(parseFilmPanelMetadata(old));
 for(const edit of [p=>{delete p.film.draftInstructions;},p=>{p.film.draftInstructions.motion='\ud800';},p=>{p.plan.artifactId='other';},p=>{p.holdSeconds+=0.01;},p=>{p.castExcluded=true;}]){
  const board=structuredClone(f.project.storyboardBoard);edit(board.panels[0]);assert.throws(()=>planStoryboardShots({board,characters:[]}));}
 const changed=structuredClone(f.project);changed.storyboardBoard.panels[0].film.draftInstructions.still+=' Extra.';assert.ok(filmBoardProjectionErrors(changed,f.records).length);
});

test('Film refresh detects metadata-only changes, preserves ordered cast and restores recorded FPS/seed',()=>{
 const f=fixture(),planned=planStoryboardShots({board:f.project.storyboardBoard,characters:[],castLimit:2}).shots[0];
 const desired={...planned,castMemberIds:['second','first']},shot={...desired,fps:desired.film.fps,motionPrompt:desired.motionPrompt};
 assert.equal(storyboardShotRefreshPatch(shot,desired),null);
 const reordered={...shot,film:Object.fromEntries(Object.entries(shot.film).reverse())};assert.equal(storyboardShotRefreshPatch(reordered,desired),null);
 const stale={...shot,film:{...shot.film,shotArtifactId:'older'},castMemberIds:['first','second'],fps:30,seed:desired.seed+1};
 assert.deepEqual(storyboardShotRefreshPatch(stale,desired),{film:desired.film,fps:desired.film.fps,seed:desired.seed,castMemberIds:['second','first']});
 const music={...desired};delete music.film;assert.equal(storyboardShotRefreshPatch({...shot,castMemberIds:['first','second']},music),null);
});

test('Film declaration readers preserve artist picture words before recorded composition',()=>{
 const material=filmPlanFixture(),scene=good(compileFilmScenePlan(sceneProposal(material),material)),proposal=shotProposal(material);
 proposal.shots[0].visual.words='  A man waits by the steel door.  ';
 const plan=good(compileFilmShotPlan(proposal,scene,material));assert.equal(plan.shots[0].visual.words,proposal.shots[0].visual.words);
 const recorded=good(createFilmShotProposal(plan,scene,material,{runSeed:1,names:[],wardrobeReferenceSha256ByCharacter:{}}));
 assert.ok(recorded.preview.shots[0].sketchPrompt.includes(proposal.shots[0].visual.words));
});

test('exact Film text retention cannot bypass raw length, control-character or Unicode validation',()=>{
 const material=filmPlanFixture(),base=shotProposal(material).shots[0].visual;
 for(const field of ['words','gazeTarget','action']){for(const value of [' '.repeat(STORYBOARD_MAX_SKETCH_PROMPT_CHARS+1)+'x','x\u0001y','x\ud800y']){
  const parsed=parseFilmVisualSpecV1({...base,[field]:value});assert.equal(parsed.ok,false,field+' must reject invalid raw bytes');}}
 for(const field of ['subject','destination'])for(const value of [' '.repeat(201)+'x','x\u0001y','x\ud800y'])assert.equal(parseFilmVisualSpecV1({...base,motion:{...base.motion,[field]:value}}).ok,false);
 const valid=parseFilmVisualSpecV1({...base,words:'  A man waits.  ',gazeTarget:'  the door  ',action:'  he waits  '});assert.equal(valid.ok,true);assert.equal(valid.value.words,'  A man waits.  ');assert.equal(valid.value.gazeTarget,'  the door  ');
});
