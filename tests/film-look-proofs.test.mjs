import test from 'node:test';import assert from 'node:assert/strict';
import {fixture,store,characters,artifacts,accepted} from './film-projection-writer-fixture.mjs';
import {filmLookFixture} from './film-design-fixture.mjs';
const routes=await import('@/lib/projects/planning/planning-route-server'),proofs=await import('@/lib/projects/planning/film-look-proofs');
const look=await import('@/lib/projects/planning/film-look-types'),definition=(await import('@/lib/projects/planning/stages/film-look')).filmLookStageDefinition;
const music=await import('@/lib/projects/planning/look-types'),jobs=await import('@/lib/projects/gpu-job-store');
const {worldConceptBlocks}=await import('@/lib/projects/world-concepts');
async function grouped(){const friend=await characters.createCharacter({name:'Friend proof',description:''});await characters.updateCharacter(friend.id,{castForm:{embodiment:'human',form:'a woman',pronoun:'she'}});
 const f=await fixture(),content=filmLookFixture(f.material.notes.scenes[0].id);for(const pitch of content.pitches){pitch.story=f.material.pitch.story;pitch.cast=[{characterId:f.character.id,form:'a man',why:'First friend'},{characterId:friend.id,form:'a woman',why:'Second friend'}];
  pitch.keyFrames[0]={...pitch.keyFrames[0],presence:'ensemble',characterId:null,characterIds:[f.character.id,friend.id],words:'  A man and a woman lift a chest together beside the steel door.  '};}
 const read=look.parseFilmLookV1(content);assert.equal(read.ok,true,read.error);const inputs=await definition.inputs(await store.getProject(f.project.id),'');
 const artifact=artifacts.createPlanningDraft({projectId:f.project.id,kind:'film.look',key:'',schemaVersion:1,passVersion:'film-look@1',origin:'brain',inputs,content:read.value});return {...f,friend,artifact,look:read.value};}
test('one Film proof retains the ordered two-person picture, exact words and shared concept compilation without claiming identity references',async()=>{
 const f=await grouped(),pitch=f.look.pitches[0],blocks=proofs.filmPitchProofBlocks(pitch,0);assert.equal(blocks.design,pitch.keyFrames[0].words);assert.deepEqual(pitch.keyFrames[0].characterIds,[f.character.id,f.friend.id]);
 assert.equal(proofs.filmLookCastPolicyError(f.look,{version:1,policy:'ensemble'}),null);assert.match(proofs.filmLookCastPolicyError(f.look,{version:1,policy:'single'}),/shared frame/);
 const prepared=await routes.preparePitchProofs(f.project.id,'film-look',{artifactId:f.artifact.id,letter:'A'},{hardwareProfileId:'dgx-spark',admitted:()=>false});
 assert.equal(prepared.body.conceptIds.length,1);const concept=prepared.body.board.concepts.find(row=>row.id===prepared.body.conceptIds[0]);assert.equal(concept.role,'film-pitch');assert.equal(worldConceptBlocks(concept),worldConceptBlocks(blocks));assert.equal(proofs.filmPitchProofConcept(prepared.body.board.concepts,pitch,0).id,concept.id);assert.equal(music.pitchProofConceptMatches(concept,'A',0,blocks),false);
 assert.equal(concept.art,null);assert.equal(concept.artRunId,null);assert.deepEqual(jobs.listActiveGpuJobs(),[]);assert.deepEqual(jobs.listActiveWorkflowPackageJobs(),[]);
 const again=await routes.preparePitchProofs(f.project.id,'film-look',{artifactId:f.artifact.id,letter:'A'},{hardwareProfileId:'dgx-spark',admitted:()=>false});assert.deepEqual(again.body.conceptIds,prepared.body.conceptIds);
});
test('Film proof preparation keeps historical music concepts and refuses changed raw words before adding any concept',async()=>{
 const f=await grouped(),pitch=f.look.pitches[0],blocks=proofs.filmPitchProofBlocks(pitch,0);
 const musicProof=await store.ensureStoryboardPitchProofs(f.project.id,{letter:'A',frames:[blocks],words:pitch.logline,engine:'z-image-turbo',redraw:false,admitted:()=>false,live:[]});
 const prepared=await routes.preparePitchProofs(f.project.id,'film-look',{artifactId:f.artifact.id,letter:'A'},{hardwareProfileId:'dgx-spark',admitted:()=>false});assert.ok(prepared.body.board.concepts.some(row=>row.id===musicProof.conceptIds[0]&&row.role==='pitch'));assert.notEqual(prepared.body.conceptIds[0],musicProof.conceptIds[0]);
 await store.updateProject(f.project.id,{treatment:f.project.treatment+' Changed.'});const before=(await store.getProject(f.project.id)).storyboardBoard;
 await assert.rejects(routes.preparePitchProofs(f.project.id,'film-look',{artifactId:f.artifact.id,letter:'B'},{hardwareProfileId:'dgx-spark',admitted:()=>false}));assert.deepEqual((await store.getProject(f.project.id)).storyboardBoard,before);
});
test('Film ensemble declaration rejects missing, duplicate, foreign or hidden single-person identities',async()=>{
 const f=await grouped();for(const edit of [frame=>{frame.characterIds=[f.character.id];},frame=>{frame.characterIds=[f.character.id,f.character.id];},frame=>{frame.characterIds=[f.character.id,'other'];},frame=>{frame.presence='cast';frame.characterId=f.character.id;}]){
  const raw=structuredClone(f.look);edit(raw.pitches[0].keyFrames[0]);assert.equal(look.parseFilmLookV1(raw).ok,false);}
});
