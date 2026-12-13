import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
process.env.BRAIN_PLANNER_URL='http://film-offering.test';
const {store,characters,artifacts}=await import('./film-projection-writer-fixture.mjs');
const {drawEveryPanel}=await import('./board-drawn-fixture.mjs');
const routes=await import('@/lib/projects/planning/planning-route-server');
const jobs=await import('@/lib/projects/planning/job-store'),runner=await import('@/lib/projects/planning/runner');
const {currentFilmStageContext}=await import('@/lib/projects/planning/film-stage-kit');
const {filmSceneStage,filmShotsStage}=await import('@/lib/projects/planning/stages/film-plan');
const {filmLookStageDefinition}=await import('@/lib/projects/planning/stages/film-look');
const {filmStyleStage}=await import('@/lib/projects/planning/stages/film-design');
const {filmPlanFixture,sceneProposal,blockingProposalV2,shotProposalV2}=await import('./film-plan-fixture.mjs');
const {filmLookFixture,filmStyleFixture,filmPlaceFixture}=await import('./film-design-fixture.mjs');
const {planningWordsDigest,planningDigestSha,PLANNING_SOURCE_REFS}=await import('@/lib/projects/planning/sources');
const {planningSourceShas}=await import('@/lib/projects/planning/sources-server');
const {saveOutputFile}=await import('@/lib/comfy/comfy-io');
const registry=await import('@/lib/projects/planning/registry');
const {PLANNER_PROMPT_BINDING_VERSION}=await import('@/lib/projects/planning/stage-kit');
const previousFetch=globalThis.fetch;let answerFor=()=>{throw Error('No staged answer');};const requests=[];
globalThis.fetch=async(url,init={})=>{const u=new URL(String(url));if(u.origin!==process.env.BRAIN_PLANNER_URL)throw Error('Unstubbed HTTP '+u);
 const body=init.body?JSON.parse(init.body):null;
 if(u.pathname==='/props')return Response.json({default_generation_settings:{n_ctx:65536},total_slots:1,model_path:'/models/isolated-stub.gguf'});
 if(u.pathname==='/tokenize')return Response.json({tokens:new Array(Math.ceil(body.content.length/4)).fill(1)});
 if(u.pathname!=='/v1/chat/completions')throw Error('Unexpected planner path '+u.pathname);
 requests.push(body);const content=JSON.stringify(answerFor(body));
 return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});};
runner.ensurePlanningRunner({heartbeatMs:20,expireMs:5000,maxAttempts:3,plannerResidency:{configured:()=>false}});
after(()=>{runner.abandonPlanningRunnerForTests();globalThis.fetch=previousFetch;});
const FILM=['film-notes','film-look','film-design-style','film-design-presence','film-design-place','film-design-props','film-design-angles','film-scenes','film-blocking','film-shots'];
const MUSIC=['song-notes','look','design-style','design-presence','design-place','design-props','section-plan','shots','revise-panel'];
async function settle(id,stage,answer,key=''){
 answerFor=typeof answer==='function'?answer:()=>answer;
 const queued=await routes.queuePlanningRun(id,stage,{key});
 for(let at=0;at<1500;at++){const job=jobs.getPlanningJob(queued.body.planningJobId);if(job&&!['queued','running'].includes(job.status)){
  assert.equal(job.status,'done',job.error??JSON.stringify(job));const artifact=artifacts.getPlanningArtifact(job.artifactId);assert.equal(artifact.status,'draft','generation must not accept');
  assert.equal(Object.hasOwn(artifact.inputs,'source.song:'),false);return artifact;
 }await new Promise(resolve=>setTimeout(resolve,5));}
 throw Error('Planner did not settle '+stage);
}
async function accept(id,stage,row,extra={}){const result=await routes.acceptPlanningStageArtifact(id,stage,{artifactId:row.id,...extra});
 assert.notEqual(result.body.projection.status,'failed',JSON.stringify(result));return result.body.artifact;}
function notesAnswer(body){const user=body.messages.find(row=>row.role==='user').content;
 const line=user.split('\n').find(row=>row.startsWith('SOURCE_PAGE_JSON: '));assert.ok(line);const page=JSON.parse(line.slice('SOURCE_PAGE_JSON: '.length));
 const catalogLine=user.split('\n').find(row=>row.startsWith('CITATION_CATALOG_JSON: '));assert.ok(catalogLine);
 const catalog=JSON.parse(catalogLine.slice('CITATION_CATALOG_JSON: '.length));
 const cite=(start,length)=>{const entry=catalog.find(row=>row.start===start&&row.end===start+length);assert.ok(entry,'the real prompt must offer the exact source span');return entry.id;};
 const headings=[...page.text.matchAll(/^#[^\r\n]+/gm)].map(m=>cite(m.index,m[0].length));
 const dialogue=[...page.text.matchAll(/^(ZERO:|ANNA:)([^\r\n]+)/gm)].map(m=>({speaker:cite(m.index,m[1].length),spoken:cite(m.index+m[1].length,m[2].length)}));
 const durations=[...page.text.matchAll(/Duration: (\d+\.\d+) seconds/g)].map(m=>({value:cite(m.index+'Duration: '.length,m[1].length),context:cite(m.index,m[0].length) }));
 return {version:2,pageId:page.pageId,headings,dialogue,durations,ambiguities:[]};
}
async function actor(form,pronoun){const c=await characters.createCharacter({name:'Film Actor '+randomUUID(),description:''});await characters.updateCharacter(c.id,{castForm:{embodiment:'human',form,pronoun}});
 const ref=await saveOutputFile('film-test/'+c.id,'source.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=','base64'));
 await characters.replaceManagedCharacterReference(c.id,{view:'headshot',ref,expectedCurrent:null});await characters.selectCharacterSourceArtifact(c.id,{view:'headshot',expectedRef:ref,expectedSourceSha256:null});return c;}

test('boot offers Film or music by current source mode and retains historical artifacts while refusing new inactive decisions',async()=>{
 const f=await store.createProject({name:'Offering Film',kind:'visual'}),m=await store.createProject({name:'Offering music'});
 assert.deepEqual((await routes.readPlanningStageTable(f.id)).body.stages.filter(s=>s.applicable!==false).map(s=>s.stage),FILM);
 assert.deepEqual((await routes.readPlanningStageTable(m.id)).body.stages.filter(s=>s.applicable!==false).map(s=>s.stage),MUSIC);
 await assert.rejects(routes.queuePlanningRun(f.id,'song-notes',{}),e=>e.status===409);
 await assert.rejects(routes.queuePlanningRun(m.id,'film-notes',{}),e=>e.status===409);
 const before=planningDigestSha(planningWordsDigest(f));assert.equal((await planningSourceShas(f)).get(PLANNING_SOURCE_REFS.words),before);
 const reading=await settle(f.id,'film-notes',notesAnswer);await accept(f.id,'film-notes',reading);
 const content=artifacts.getPlanningArtifact(reading.id).content,sha=artifacts.getPlanningArtifact(reading.id).contentSha;
 await store.updateProject(f.id,{kind:'music-video'});
 const row=(await routes.readPlanningStageTable(f.id)).body.stages.find(s=>s.stage==='film-notes');assert.equal(row.applicable,false);assert.equal(row.keys[0].orphaned,true);
 assert.deepEqual((await routes.readPlanningStage(f.id,'film-notes','')).body.versions.find(v=>v.id===reading.id).content,content);
 await assert.rejects(routes.acceptPlanningStageArtifact(f.id,'film-notes',{artifactId:reading.id}),e=>e.status===409);
 await assert.rejects(routes.savePlanningArtistEdit(f.id,'film-notes',{content,baseArtifactId:reading.id}),e=>e.status===409);
 await assert.rejects(routes.lockPlanningStage(f.id,'film-notes',{locked:true}),e=>e.status===409);
 assert.equal(artifacts.getPlanningArtifact(reading.id).contentSha,sha);
 assert.equal(registry.planningPass('song-notes').passVersion,`song-notes@2#${PLANNER_PROMPT_BINDING_VERSION}`);
});

test('durable planner walks raw Film through explicit choices, designs, integer frames, two-person shots, board approval and unvoiced draft build',async()=>{
 const a=await actor('a man','he'),b=await actor('a woman','she');
 const material=filmPlanFixture(25,30.16),created=await store.createProject({name:'Isolated Film full walk',kind:'visual',castPolicy:'ensemble'});
 await store.updateProject(created.id,{fps:25,targetDurationSeconds:30.16,treatment:material.notes.source.treatment,brief:''});
 const id=created.id,initial=await store.getProject(id);assert.equal(initial.song,undefined);
 /* film-blocking@2 reads the hall's kept picture: the hall is a library place with a picture, picked for this film before its look. */
 const locations=await import('@/lib/projects/location-store'),hallLocation=await locations.createLocation({name:'Offering Hall '+randomUUID(),description:'A concrete hall with a steel door.'});
 await locations.updateLocation(hallLocation.id,{image:await saveOutputFile('location-library/'+hallLocation.id,'establishing_00001_.png',Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=','base64'),Buffer.from(randomUUID())]))});
 await store.updateProject(id,{filmLibrary:{locationIds:[hallLocation.id],characterIds:[]}});
 const notes=await settle(id,'film-notes',notesAnswer);assert.equal(artifacts.currentAcceptedPlanningArtifact(id,'film.notes',''),null);
 assert.equal(notes.content.notes.scenes.flatMap(s=>s.dialogue).length,3);assert.deepEqual(notes.content.notes.source,material.notes.source);
 await accept(id,'film-notes',notes);
 let project=await store.getProject(id),context=await currentFilmStageContext(project,'','film-look',filmLookStageDefinition.inputs),lookMaterial=await filmLookStageDefinition.gather(context);
 const look=filmLookFixture(lookMaterial.notes.notes.scenes[0].id);
 for(const [index,pitch] of look.pitches.entries()){
  pitch.idea=['The doorway slowly admits the two friends.','The two friends cross the hall toward its single lamp.','The two friends wait until the steel door opens.'][index];
  pitch.story=lookMaterial.notes.notes.scenes.map(scene=>({sceneId:scene.id,intention:'The two friends continue their exchange.',placeIds:['hall']}));
  pitch.places=pitch.places.map(place=>({...place,locationId:hallLocation.id}));
  pitch.cast=[{characterId:a.id,form:'a man',why:'The first friend.'},{characterId:b.id,form:'a woman',why:'The second friend.'}];
  pitch.keyFrames[0]={...pitch.keyFrames[0],presence:'ensemble',characterId:null,characterIds:[a.id,b.id],words:'A man and a woman lift a heavy chest together. Light spills across both faces.'};
 }
 const choices=await settle(id,'film-look',look);assert.equal(choices.content.chosen,null);assert.equal(artifacts.currentAcceptedPlanningArtifact(id,'film.look',''),null);
 await assert.rejects(routes.queuePlanningRun(id,'film-design-style',{}),e=>e.status===409);
 await assert.rejects(routes.acceptPlanningStageArtifact(id,'film-look',{artifactId:choices.id}),e=>e.status===400);
 const chosen=await accept(id,'film-look',choices,{choice:'B'});assert.equal(chosen.content.chosen,'B');
 assert.deepEqual(chosen.content.pitches,choices.content.pitches,'choice changes only chosen, preserving accepted exact words');
 const style=filmStyleFixture();style.pieceRules.maxPeoplePerShot=2;
 project=await store.getProject(id);context=await currentFilmStageContext(project,'','film-design-style',filmStyleStage.inputs);
 style.sketch.engine=(await filmStyleStage.gather(context)).engines[0];
 await accept(id,'film-design-style',await settle(id,'film-design-style',style));
 await accept(id,'film-design-presence',await settle(id,'film-design-presence',{embodiment:'human',people:[{characterId:a.id,form:'a man',pronoun:'he',wardrobe:null},{characterId:b.id,form:'a woman',pronoun:'she',wardrobe:null}],nonPerson:[]}));
 /* film-design-place@4/@5: a place names at least three marks to stand at, each in its paragraph, and its setting; the blocking lays every mark. */
 const place={...filmPlaceFixture(),setting:'interior',paragraph:'A concrete hall with a steel door, a long bench and a far stairway under a ceiling lamp.',furniture:['steel door','long bench','far stairway']};place.allowedSceneIds=lookMaterial.notes.notes.scenes.map(s=>s.id);
 /*
  * film-design-place@7: the hall is a library place with a picture, so asking for its design asks for that picture to be
  * listed, and it waits until it is. The reader (its vision model stubbed) lists it; the design chooses its marks from it.
  * The press is kept until then, not refused (wave 2 corr-9); the reader says when the listing lands, and this walk then
  * runs the design itself, so the kept press's own restart is stubbed here (it is tested in film-place-inventory-server).
  */
 const keptPlace=await routes.queuePlanningRun(id,'film-design-place',{key:'hall'});
 assert.equal(keptPlace.body.planningJobId,null);assert.equal(keptPlace.body.waiting.for,'listing');assert.match(keptPlace.body.waiting.words,/^Listing what .+'s picture shows…$/);
 const {runNextFilmPlaceReading:listNext}=await import('@/lib/projects/planning/film-place-reading-worker-server');
 const shows=[{label:'steel door',bbox_2d:[700,300,760,800]},{label:'long bench',bbox_2d:[100,500,300,700]},{label:'far stairway',bbox_2d:[800,200,950,600]}],resumed=[];
 const listPass=await listNext({health:async()=>null,reserve:async(_owner,action)=>({admitted:true,value:await action()}),listedModel:async()=>'/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf',
  encode:async()=>({bytes:Buffer.from('jpeg'),width:1,height:1,sourceWidth:1,sourceHeight:1}),ask:async()=>({text:'```json\n'+JSON.stringify(shows)+'\n```',model:null}),log:()=>{},
  resume:async(_keySha,settled)=>{resumed.push(settled.kind);}});
 assert.equal(listPass.worked,true);assert.deepEqual(resumed,['done'],'the listing says it landed');
 await accept(id,'film-design-place',await settle(id,'film-design-place',place,'hall'));
 await accept(id,'film-design-props',await settle(id,'film-design-props',{props:[]}));
 project=await store.getProject(id);context=await currentFilmStageContext(project,'','film-scenes',filmSceneStage.inputs);const timingMaterial=await filmSceneStage.gather(context);
 const sceneDraft=await settle(id,'film-scenes',sceneProposal(timingMaterial));assert.equal(sceneDraft.content.totalFrames,754);assert.equal(sceneDraft.content.status,'ready');
 await accept(id,'film-scenes',sceneDraft);
 const table=(await routes.readPlanningStageTable(id)).body.stages.find(s=>s.stage==='film-shots');assert.deepEqual(table.keys.map(k=>k.label),['Scene 1','Scene 2']);
 /*
  * film-blocking@2: asking for the blocking asks for the hall's picture to be read, and it waits until it is. The reader (its
  * vision model stubbed to answer boxes) reads it under the shared reservation; then the blocking runs from the measured hall.
  * Kept, not refused, until then (wave 2 corr-9), its restart stubbed as above.
  */
 const keptBlocking=await routes.queuePlanningRun(id,'film-blocking',{key:timingMaterial.notes.scenes[0].id});
 assert.equal(keptBlocking.body.planningJobId,null);assert.equal(keptBlocking.body.waiting.for,'readings');assert.match(keptBlocking.body.waiting.words,/^Reading where things stand in Hall…/);
 const {runNextFilmPlaceReading}=await import('@/lib/projects/planning/film-place-reading-worker-server');
 const boxes=[{label:'steel door',bbox_2d:[700,300,760,800]},{label:'long bench',bbox_2d:[100,500,300,700]},{label:'far stairway',bbox_2d:[800,200,950,600]}];
 const readPass=await runNextFilmPlaceReading({health:async()=>null,reserve:async(_owner,action)=>({admitted:true,value:await action()}),listedModel:async()=>'/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf',
  encode:async()=>({bytes:Buffer.from('jpeg'),width:1,height:1,sourceWidth:1,sourceHeight:1}),ask:async()=>({text:'```json\n'+JSON.stringify(boxes)+'\n```',model:null}),log:()=>{},
  resume:async(_keySha,settled)=>{resumed.push(settled.kind);}});
 assert.equal(readPass.worked,true);assert.deepEqual(resumed,['done','done'],'the reading says it landed');
 for(let at=0;at<timingMaterial.notes.scenes.length;at++){
  /* film-shots@5 is planned from the unit's accepted blocking: both friends enter at the door and stay there. */
  const blocking=await settle(id,'film-blocking',blockingProposalV2(timingMaterial,at,[a.id,b.id]),timingMaterial.notes.scenes[at].id);await accept(id,'film-blocking',blocking);
  assert.deepEqual(blocking.content.scenes[0].zones,[{furniture:'steel door',x:1,depth:0},{furniture:'long bench',x:-1,depth:1},{furniture:'far stairway',x:2,depth:2}],'the zones are the measured hall');
  const answer=shotProposalV2(timingMaterial,at,[a.id,b.id]);for(const shot of answer.shots){shot.visual.words=' A man and a woman lift a heavy chest together. Light spills across both faces. ';shot.visual.action='They lift the chest together.';shot.visual.motion.subject='They lift the chest together.';}
  const shots=await settle(id,'film-shots',answer,timingMaterial.notes.scenes[at].id);assert.equal((await store.getProject(id)).storyboardBoard.panels.length,at*2);
  assert.equal(shots.content.plan.version,2);assert.deepEqual(shots.content.plan.shots[0].visual.presence,{kind:'ensemble',members:[{characterId:a.id,wardrobe:'upper'},{characterId:b.id,wardrobe:'upper'}]});
  for(const shot of shots.content.plan.shots)for(const line of shot.dialogue){assert.equal(line.status,'unvoiced');assert.equal(line.speakerBinding.origin,'unresolved');}
  await accept(id,'film-shots',shots);
 }
 project=await store.getProject(id);assert.equal(project.storyboardBoard.panels.length,4);assert.equal(project.shots.length,0);
 const rawLines=notes.content.notes.scenes.flatMap(scene=>scene.dialogue).map(line=>line.text);
 assert.deepEqual(project.storyboardBoard.panels.flatMap(p=>p.film.dialogue.map(line=>line.line.text)),rawLines);
 const build=await import('@/lib/projects/storyboard-build-server');const refused=await build.buildProjectFromStoryboardBoard(id);assert.notEqual(refused.outcome,'built');
 // Drawn first, because a board is approved only once every panel is sketched.
 await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'db.json'),id);
 try{await store.setStoryboardBoardApproval(id,true);}catch(error){if(!error.openBlocks)throw error;await store.setStoryboardBoardApproval(id,true,{acknowledge:error.openBlocks.map(row=>({code:row.code,panelId:row.panelId??null,note:'Isolated fixture artist reviewed this exact craft finding.'}))});}
 const built=await build.buildProjectFromStoryboardBoard(id);assert.equal(built.outcome,'built',JSON.stringify(built));assert.equal(built.shots.length,4);
 assert.equal(built.shots.reduce((sum,s)=>sum+s.film.durationFrames,0),754);
 for(const shot of built.shots){assert.deepEqual(shot.castMemberIds,[a.id,b.id]);assert.equal(shot.stillDirection,undefined);assert.equal(shot.voiceLine,undefined);assert.equal(shot.motionPrompt,shot.film.draftInstructions.motion);assert.equal(shot.prompt,shot.film.draftInstructions.still);}
 assert.deepEqual(built.shots.flatMap(s=>s.film.dialogue.map(line=>line.line.text)),rawLines);
 assert.ok(jobs.listPlanningJobs(id).every(j=>j.status==='done'));assert.equal(jobs.listPlanningJobs(id).length,11);
 assert.equal(artifacts.listPlanningArtifactVersions(id,'look','').length,0);assert.equal(artifacts.listPlanningArtifactVersions(id,'design.style','').length,0);
 assert.ok(requests.length>=9);assert.ok(requests.every(row=>row.messages.length>0));
});
