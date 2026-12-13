import fs from 'node:fs/promises';
import path from 'node:path';
import test,{after,mock} from 'node:test';import assert from 'node:assert/strict';
process.env.BRAIN_PLANNER_URL='http://film-stage.test';
const {fixture,store,artifacts}=await import('./film-projection-writer-fixture.mjs');
const {drawEveryPanel}=await import('./board-drawn-fixture.mjs');
import {sceneProposal,blockingProposalV2,shotProposalV2} from './film-plan-fixture.mjs';
const stages=await import('@/lib/projects/planning/stages/film-plan');
const {registerFilmDesignStages}=await import('@/lib/projects/planning/stages/film-design');
const registry=await import('@/lib/projects/planning/registry'),routes=await import('@/lib/projects/planning/planning-route-server');
const {runPlannerStage}=await import('@/lib/projects/planning/stage-kit');
const {currentFilmStageContext}=await import('@/lib/projects/planning/film-stage-kit');
const {storyboardBoardContentSha256}=await import('@/lib/projects/board-approval');
assert.ok(registry.planningPass('film-scenes'));assert.ok(registry.planningPass('film-shots'));
const off=stages.registerFilmPlanStages(),offDesign=registerFilmDesignStages();after(()=>{off();offDesign();});
process.env.BRAIN_PLANNER_URL='http://film-stage.test';const priorFetch=globalThis.fetch;let answer,calls=[];
globalThis.fetch=async(url,init={})=>{const u=new URL(String(url));if(u.origin!==process.env.BRAIN_PLANNER_URL)throw Error('Unstubbed HTTP '+u);
 const body=init.body?JSON.parse(init.body):null;if(u.pathname==='/props')return Response.json({default_generation_settings:{n_ctx:65536},total_slots:1,model_path:'/models/stub.gguf'});
 if(u.pathname==='/tokenize')return Response.json({tokens:new Array(Math.ceil(body.content.length/4)).fill(1)});
 if(u.pathname!=='/v1/chat/completions')throw Error('Unexpected path');calls.push(body);
 const text=JSON.stringify(answer);return new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});};
after(()=>{globalThis.fetch=priorFetch;});
async function run(f,definition,key,proposed){const project=await store.getProject(f.project.id);const context=await currentFilmStageContext(project,key,definition.stage,definition.inputs);answer=JSON.parse(JSON.stringify(proposed).replaceAll('person-1',f.character.id));
 const result=await runPlannerStage(definition,{...context,ensurePlanner:async()=>{}});
 return artifacts.createPlanningDraft({projectId:project.id,kind:definition.kind,key,schemaVersion:1,passVersion:definition.passVersion,origin:'brain',inputs:context.inputs,...result});}
/* film-shots@5 plans from the scene's accepted blocking (2026-11-19): block the unit from its place's read picture (film-blocking@2), accept it, then plan its shots. */
async function blocked(f,key,at){const blocking=await run(f,stages.filmBlockingStage,key,blockingProposalV2(f.material,at));
 const accepted=await routes.acceptPlanningStageArtifact(f.project.id,'film-blocking',{artifactId:blocking.id});assert.equal(accepted.body.artifact.status,'accepted');
 return run(f,stages.filmShotsStage,key,shotProposalV2(f.material,at));}
test('real Film timing and shot stages retain exact frames/source lines and acceptance projects only reviewed drafts',async()=>{
 const f=await fixture({source:true,pictured:true}),scenes=await run(f,stages.filmSceneStage,'',sceneProposal(f.material));
 assert.equal(scenes.content.totalFrames,754);assert.equal(scenes.status,'draft');
 await routes.acceptPlanningStageArtifact(f.project.id,'film-scenes',{artifactId:scenes.id});
 const sceneId=f.material.notes.scenes[0].id,shot=await blocked(f,sceneId,0);
 assert.ok(shot.content.preview.shots[0].stillInstruction);assert.equal(shot.content.plan.shots[0].dialogue[0].status,'unvoiced');
 assert.equal(shot.content.plan.shots[0].dialogue[0].line.text,f.material.notes.scenes[0].dialogue[0].text);
 assert.equal((await store.getProject(f.project.id)).storyboardBoard.panels.length,0);
 const saved=await routes.acceptPlanningStageArtifact(f.project.id,'film-shots',{artifactId:shot.id});assert.equal(saved.body.projection.status,'done',JSON.stringify(saved));
 const panel=(await store.getProject(f.project.id)).storyboardBoard.panels[0];assert.equal(panel.film.durationFrames,shot.content.plan.shots[0].durationFrames);assert.equal(panel.art,null);assert.equal(panel.film.draftInstructions.still,shot.content.preview.shots[0].stillInstruction);
 assert.equal(Object.hasOwn(shot.inputs,'source.song:'),false);assert.ok(calls.some(call=>JSON.stringify(call.messages).includes('RECORDED_FILM_MATERIAL_JSON')));
 for(let at=1;at<f.material.notes.scenes.length;at++){const next=await blocked(f,f.material.notes.scenes[at].id,at);const accepted=await routes.acceptPlanningStageArtifact(f.project.id,'film-shots',{artifactId:next.id});assert.equal(accepted.body.projection.status,'done',JSON.stringify(accepted));}
 // Drawn first, because a board is approved only once every panel is sketched.
 await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'db.json'),f.project.id);
 try{await store.setStoryboardBoardApproval(f.project.id,true);}catch(error){if(!error.openBlocks)throw error;await store.setStoryboardBoardApproval(f.project.id,true,{acknowledge:error.openBlocks.map(row=>({code:row.code,panelId:row.panelId??null,note:'Fixture artist reviewed this exact craft finding.'}))});}
 const build=await import('@/lib/projects/storyboard-build-server'),built=await build.buildProjectFromStoryboardBoard(f.project.id);assert.equal(built.outcome,'built',JSON.stringify(built));
 assert.equal(built.shots.reduce((n,row)=>n+row.film.durationFrames,0),754);assert.ok(built.shots.every(row=>row.film&&row.castMemberIds.length===1&&row.stillDirection===undefined&&row.voiceLine===undefined));

});
test('stale Film choices/edits cannot relabel old source dependencies, while a current explicit design edit preserves artist words',async()=>{
 const f=await fixture(),base=f.rows.find(row=>row.kind==='film.design.style'),content={...base.content,grade:'  My exact finish.  '};
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-design-style',{key:'',content}),e=>e.status===422);
 const edited=await routes.savePlanningArtistEdit(f.project.id,'film-design-style',{key:'',baseArtifactId:base.id,content});assert.equal(edited.body.artifact.content.grade,content.grade);
 await store.updateProject(f.project.id,{treatment:f.project.treatment+' Changed.'});
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-design-style',{key:'',baseArtifactId:edited.body.artifact.id,content}),e=>e.status===422);
 const old=artifacts.getPlanningArtifact(base.id);assert.equal(old.contentSha,base.contentSha);
 const g=await fixture(),scenes=await run(g,stages.filmSceneStage,'',sceneProposal(g.material));await store.updateProject(g.project.id,{fps:30});
 await assert.rejects(routes.acceptPlanningStageArtifact(g.project.id,'film-scenes',{artifactId:scenes.id,acknowledge:'Cannot acknowledge stale clock.'}),e=>e.status===409);
 assert.equal(artifacts.getPlanningArtifact(scenes.id).status,'draft');
});
test('artist shot edit rederives preview from exact edited plan and prior snapshot without granting generated speaker authority',async()=>{
 const f=await fixture({pictured:true}),sceneId=f.material.notes.scenes[0].id,shot=await blocked(f,sceneId,0);
 const content=structuredClone(shot.content);content.plan.shots[0].visual.words=' A man waits by the steel door. ';content.plan.shots[0].dialogue[0].speakerBinding={origin:'artist',characterId:f.character.id};content.preview.shots[0].stillInstruction='Not authoritative derived text.';
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-shots',{key:sceneId,baseArtifactId:shot.id,content}),e=>e.status===422);
 const preview=await routes.previewPlanningArtistEdit(f.project.id,'film-shots',{key:sceneId,baseArtifactId:shot.id,content});
 const saved=await routes.savePlanningArtistEdit(f.project.id,'film-shots',{key:sceneId,baseArtifactId:shot.id,content:preview.body.content});assert.equal(saved.body.projection.status,'done',JSON.stringify(saved));
 assert.equal(saved.body.artifact.content.plan.shots[0].dialogue[0].speakerBinding.characterId,f.character.id);
 assert.notEqual(saved.body.artifact.content.preview.shots[0].stillInstruction,content.preview.shots[0].stillInstruction);
 assert.equal(saved.body.artifact.content.preview.runSeed,shot.content.preview.runSeed);
 const before=storyboardBoardContentSha256(await store.getProject(f.project.id));
 const rewritten=structuredClone(saved.body.artifact.content);rewritten.plan.shots[0].dialogue[0].line.text='Changed line';
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-shots',{key:sceneId,baseArtifactId:saved.body.artifact.id,content:rewritten}),e=>e.status===422);
 assert.equal(storyboardBoardContentSha256(await store.getProject(f.project.id)),before);
});

test('accepted Film style projects through the locked board writer and refuses a superseded source without rewriting the board',async()=>{
 const f=await fixture(),style=f.rows.find(row=>row.kind==='film.design.style');
 const result=await routes.acceptPlanningStageArtifact(f.project.id,'film-design-style',{artifactId:style.id});assert.equal(result.body.projection.status,'done',JSON.stringify(result));
 const board=(await store.getProject(f.project.id)).storyboardBoard;assert.equal(board.sketchEngine,f.material.style.sketch.engine);assert.equal(board.sketchMedium,f.material.style.sketch.medium);
 await store.updateProject(f.project.id,{brief:'Changed Film instructions'});
 const stale=await routes.acceptPlanningStageArtifact(f.project.id,'film-design-style',{artifactId:style.id});assert.equal(stale.body.projection.status,'failed');
 assert.deepEqual((await store.getProject(f.project.id)).storyboardBoard,board);
});

test('Film style cannot commit when its accepted artifact is superseded during the existing temporary-file await',async()=>{
 const f=await fixture(),style=f.rows.find(row=>row.kind==='film.design.style'),before=(await store.getProject(f.project.id)).storyboardBoard,original=fs.writeFile;let changed=false;
 const stub=mock.method(fs,'writeFile',async function(file,...args){const value=await original.call(this,file,...args);
  if(!changed&&path.basename(String(file)).startsWith('.db.')&&String(file).endsWith('.tmp')){changed=true;artifacts.planningTransaction(()=>artifacts.insertPlanningArtifactInTransaction({projectId:f.project.id,kind:style.kind,key:'',content:style.content,inputs:style.inputs,schemaVersion:1,passVersion:'test@1',origin:'artist-edit'},'accepted',{decidedBy:'fixture'}));}return value;});
 try{const result=await routes.acceptPlanningStageArtifact(f.project.id,'film-design-style',{artifactId:style.id});assert.equal(changed,true);assert.equal(result.body.projection.status,'failed');assert.deepEqual((await store.getProject(f.project.id)).storyboardBoard,before);}finally{stub.mock.restore();}
});


test('Film readiness and admission reject stale accepted upstream before creating a planning job',async()=>{
 const {characters,sources,accepted}=await import('./film-projection-writer-fixture.mjs');
 const jobs=await import('@/lib/projects/planning/job-store'),runner=await import('@/lib/projects/planning/runner');
 const f=await fixture(),created=await store.createProject({name:'Unrun downstream Film',kind:'visual',castPolicy:'ensemble'});
 await store.updateProject(created.id,{fps:25,targetDurationSeconds:30.16,treatment:f.project.treatment,brief:f.project.brief});
 const project=await store.getProject(created.id),inputs=Object.fromEntries(await sources.currentPlanningInputShas(project)),saved=[];
 for(const kind of ['film.notes','film.look','film.design.style']){
  const source=f.rows.find(row=>row.kind===kind),deps=kind==='film.notes'?{'source.film-words:':inputs['source.film-words:']}:{...inputs};
  if(kind==='film.design.style')delete deps['source.film-clock:'];
  const row=accepted(project.id,kind,'',source.content,deps);saved.push(row);inputs[`${kind}:`]=row.contentSha;
 }
 const before=(await routes.readPlanningStageTable(project.id)).body.stages;
 assert.equal(before.find(row=>row.stage==='film-design-presence').keys[0].status,'ready');
 await characters.createCharacter({name:'A separate new library source',description:''});
 const after=(await routes.readPlanningStageTable(project.id)).body.stages,attempts=[],priorCalls=calls.length;
 try{
  for(const [stage,key] of [['film-design-presence',''],['film-design-place','hall']]){
   try{const result=await routes.queuePlanningRun(project.id,stage,{key});jobs.cancelPlanningJob(result.body.planningJobId);attempts.push({stage,status:result.status});}
   catch(error){attempts.push({stage,status:error.status,message:error.message});}
  }
 }finally{for(const job of jobs.listPlanningJobs(project.id))jobs.cancelPlanningJob(job.id);runner.abandonPlanningRunnerForTests();}
 for(const name of ['film-design-presence','film-design-place']){
  const row=after.find(row=>row.stage===name).keys[0];
  assert.equal(row.status,'waiting-upstream',`${name} cannot claim ready while its accepted inputs are stale`);
  assert.deepEqual(row.missingInputs,[],'the accepted references exist; staleness is not a missing reference');
  assert.match(row.inputsError,/accepted Film input .* stale/);
 }
 assert.deepEqual(attempts.map(row=>row.status),[409,409]);
 assert.ok(attempts.every(row=>/accepted Film input .* stale/.test(row.message)));
 assert.equal(jobs.listPlanningJobs(project.id).length,0,'refusal happens before durable admission');
 assert.equal(calls.length,priorCalls,'no planner request follows the stale refusal');
 for(const row of saved)assert.deepEqual(artifacts.getPlanningArtifact(row.id),row,'accepted source bytes and decisions are preserved');
});
