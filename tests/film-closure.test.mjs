import test,{after} from 'node:test';import assert from 'node:assert/strict';
import {fixture,composed,store,artifacts} from './film-projection-writer-fixture.mjs';
const routes=await import('@/lib/projects/planning/planning-route-server');
const {registerFilmPlanStages}=await import('@/lib/projects/planning/stages/film-plan');const off=registerFilmPlanStages();after(off);
const model=await import('@/lib/projects/planning/planning-card-model');

test('Film keyed rows carry accepted source-scene numbers in source order and confirmation names the actual scene panels',async()=>{
 const f=await fixture(),table=await routes.readPlanningStageTable(f.project.id),row=table.body.stages.find(row=>row.stage==='film-shots');
 assert.deepEqual(row.keys.map(row=>[row.key,row.label,row.sceneNumber]),f.scenePlan.scenes.map(scene=>[scene.sceneId,`Scene ${scene.sceneNumber}`,scene.sceneNumber]));
 const owned={id:'hand',sceneNumber:2,plan:null},other={id:'other',sceneNumber:1,plan:null};
 const project={shots:[],storyboardBoard:{...f.project.storyboardBoard,panels:[other,owned]}};
 const confirmation=model.planningConfirmation('film-shots',f.shots[1].key,f.shots[1].content,project,2);assert.deepEqual(confirmation.ids,['hand']);assert.match(confirmation.sentence,/Scene 2/);
 assert.equal(model.planningKeyLabel('film-shots',f.shots[1].key),'Earlier source scene');
});

test('Film motion display retains its recorded text when current library names differ',async()=>{
 const f=await fixture(),panel=composed(f,f.shots[0])[0],motion=await import('@/lib/projects/planning/director-motion');
 const value={...panel,id:'panel',subjectArrows:[],film:{...panel.film,draftInstructions:{...panel.film.draftInstructions,motion:'  A recorded motion sentence.  '}}};
 const display=motion.storyboardPanelMotionDisplay(value,{next:null,names:['recorded','sentence']});assert.equal(display.source,'plan');assert.equal(display.clipText,value.film.draftInstructions.motion);
});

test('Film look generation reads the recorded cast policy and reports an over-budget shared picture without splitting it',async()=>{
 const f=await fixture(),{filmLookStageDefinition:stage}=await import('@/lib/projects/planning/stages/film-look'),{currentFilmStageContext}=await import('@/lib/projects/planning/film-stage-kit');
 const context=await currentFilmStageContext(f.project,'','film-look',stage.inputs),material=await stage.gather(context);
 assert.deepEqual(material.castPolicy,f.material.castPolicy);assert.ok(stage.messages(material,null,null).some(row=>row.content.includes('RECORDED_CAST_POLICY_JSON: '+JSON.stringify(f.material.castPolicy))));
 const look=structuredClone(f.rows.find(row=>row.kind==='film.look').content);look.pitches[0].keyFrames[0]={...look.pitches[0].keyFrames[0],presence:'ensemble',characterId:null,characterIds:['one','two']};
 const result=stage.check(look,{...material,castPolicy:{version:1,policy:'single'}});assert.ok(result.findings.some(row=>row.code==='CAST'&&row.severity==='block'&&row.path==='pitches[0]'));assert.deepEqual(result.value.pitches[0].keyFrames[0].characterIds,['one','two']);
});


test('built ShotCard exposes exact Film script and frame timing without manufacturing a VoiceLine',async t=>{
 const f=await fixture(),panel=composed(f,f.shots[0])[0],{mkShot,mkProject}=await import('./helpers.mjs');
 const shot={...mkShot({id:'film-shot',index:1}),film:panel.film,keyframe:null,clip:null,prompt:panel.film.draftInstructions.still,motionPrompt:panel.film.draftInstructions.motion};
 const project={...mkProject([shot]),kind:'visual',fps:panel.film.fps};
 const {componentRuntime,renderedNodes,renderedText}=await import('./component-runtime.mjs');
 const runtime=await componentRuntime({clientModules:['@/components/director/film-shot-script']});t.after(()=>runtime.dispose());const {ShotCard}=await runtime.load('@/components/shot-card');
 const {readLtxShotWorkflowPackages}=await import('@/lib/projects/ltx-shot-package-server');
 const tree=runtime.render(ShotCard,{project,shot,ltxWorkflowPackages:await readLtxShotWorkflowPackages(),onUpdated:()=>assert.fail('Read-only'),onDeleted:()=>assert.fail('Read-only'),onProjectUpdated:()=>assert.fail('Read-only')});
 const script=renderedNodes(tree,row=>row.props['aria-label']==='Film script and timing')[0];assert.ok(script);
 assert.deepEqual(renderedNodes(script,row=>row.type==='blockquote').map(row=>row.props.children),shot.film.dialogue.map(row=>row.line.text));assert.match(renderedText(script),/Unvoiced script line.*recording needed/s);assert.match(renderedText(script),/planned frames/);assert.equal(shot.voiceLine,undefined);
});


test('accepted Film scenes clear only confirmed obsolete panels through the existing writer and preserve built Shots',async()=>{
 const f=await fixture(),panel=await store.addStoryboardPanel(f.project.id,{sceneNumber:3,beat:'Older scene',sketchPrompt:"The artist's older room."}),scene=f.rows.find(row=>row.kind==='film.scenes');
 assert.ok(panel);const shot=await store.addShot(f.project.id,{label:'Saved older shot',prompt:'Old draft',durationSeconds:5,storyboardPanelId:panel.id});assert.ok(shot);
 const refused=await routes.acceptPlanningStageArtifact(f.project.id,'film-scenes',{artifactId:scene.id});assert.equal(refused.body.projection.status,'failed');assert.ok((await store.getProject(f.project.id)).storyboardBoard.panels.some(row=>row.id===panel.id));
 const current=await store.getProject(f.project.id),confirm=model.planningConfirmation('film-scenes','',scene.content,current);assert.deepEqual(confirm.ids,[panel.id]);
 const cleared=await routes.acceptPlanningStageArtifact(f.project.id,'film-scenes',{artifactId:scene.id,confirm:confirm.ids});assert.equal(cleared.body.projection.status,'done',JSON.stringify(cleared));
 const after=await store.getProject(f.project.id);assert.equal(after.storyboardBoard.panels.length,0);assert.deepEqual(after.shots.find(row=>row.id===shot.id),current.shots.find(row=>row.id===shot.id));
 await assert.rejects(store.replaceStoryboardSection(f.project.id,1,[],after.storyboardBoard.updatedAt,{filmScenePlanArtifactId:scene.id}),/still belongs/);
});

test('obsolete Film scene removal refuses an accepted-plan change during the existing temporary-file await',async t=>{
 const f=await fixture(),panel=await store.addStoryboardPanel(f.project.id,{sceneNumber:3,beat:'Older scene',sketchPrompt:'An older room.'}),scene=f.rows.find(row=>row.kind==='film.scenes');
 const fs=(await import('node:fs/promises')).default,path=await import('node:path'),write=fs.writeFile;let moved=false;
 t.mock.method(fs,'writeFile',async function(file,...args){const value=await write.call(this,file,...args);if(!moved&&path.basename(String(file)).startsWith('.db.')&&String(file).endsWith('.tmp')){moved=true;artifacts.planningTransaction(()=>artifacts.insertPlanningArtifactInTransaction({projectId:f.project.id,kind:'film.scenes',key:'',content:scene.content,inputs:scene.inputs,schemaVersion:1,passVersion:'fixture',origin:'artist-edit'},'accepted',{decidedBy:'fixture'}));}return value;});
 const result=await routes.acceptPlanningStageArtifact(f.project.id,'film-scenes',{artifactId:scene.id,confirm:[panel.id]});assert.equal(moved,true);assert.equal(result.body.projection.status,'failed');assert.ok((await store.getProject(f.project.id)).storyboardBoard.panels.some(row=>row.id===panel.id));
});
