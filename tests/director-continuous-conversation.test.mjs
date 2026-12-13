import test from 'node:test';
import assert from 'node:assert/strict';
import { mkProject } from './helpers.mjs';
import { filmLookFixture, filmStyleFixture, filmPresenceFixture, filmPlaceFixture } from './film-design-fixture.mjs';
import { parseFilmLookV1 } from '@/lib/projects/planning/film-look-types';
import { filmPitchProofBlocks } from '@/lib/projects/planning/film-look-proofs';
import { storyboardConceptSourceSha256, storyboardConceptSourceSnapshot } from '@/lib/projects/storyboard-concept-contract';
import { planningSha } from '@/lib/projects/planning/staleness';
import { projectDirectorConversation, readDirectorConversation, typedDirectorPlanningCommand, parseDirectorConversationCommand, executeDirectorPlanningCommand, directorArtifactBinding } from '@/lib/director/project-conversation-server';
import { readProgram } from '@/lib/director/conversation-server';
import { directorFilmStateReading, buildDirectorContextPack } from '@/lib/director/context-pack';
import { beginDirectorRequest, finishDirectorRequest, appendDirectorMessage, readDirectorMessages } from '@/lib/projects/director';
import { cockpitDb } from '@/lib/server/sqlite';
import { directorStorySourceSha } from '@/lib/projects/director-story-source';
import { registerPlanningPass } from '@/lib/projects/planning/registry';

const ts='2026-10-14T01:00:00.000Z';
function artifact(kind,id,content,status='draft',version=1,extra={}) {
  return {id,projectId:'conversation-project',kind,key:'',schemaVersion:1,version,passVersion:'test',inputs:{'source.film-words:':'a'.repeat(64)},inputsSha:'b'.repeat(64),content,contentSha:planningSha(content),findings:[],metrics:{},origin:'brain',model:'Recorded35B',roomPassId:`room-${id}`,planningJobId:`job-${id}`,status,locked:false,decidedBy:status==='accepted'?'artist':null,decisionId:null,createdAt:ts,decidedAt:status==='accepted'?ts:null,stale:false,...extra};
}
function stage(name,kind,versions,note=null) {
  const jobs=versions.map(row=>({id:row.planningJobId,projectId:row.projectId,stage:name,key:row.key,status:'done',artifactId:row.id,error:null,createdAt:row.createdAt,updatedAt:row.createdAt,note,inputsSha:row.inputsSha,passVersion:'test',runnerId:null,heartbeatAt:null,attempts:1}));
  return {stage:name,kind,applicable:true,keys:[{key:versions[0]?.key??'',orphaned:false,jobs}],keysError:null};
}
function fixture({blocked=false,version=1}={}) {
  const raw=filmLookFixture();raw.pitches[2].title='Mechanical Suspense';raw.pitches[2].logline='The mechanism answers their patient investigation.';
  raw.pitches[0].keyFrames=Array.from({length:6},(_,at)=>({...raw.pitches[0].keyFrames[0],title:`Proof ${at+1}`,words:`A man waits beside steel door ${at+1}.`}));
  const parsed=parseFilmLookV1(raw);assert.equal(parsed.ok,true,parsed.error);
  const notes=artifact('film.notes','notes',{version:1},'accepted'),look=artifact('film.look',`look-${version}`,parsed.value,'draft',version);
  if(blocked)look.findings=[0,1,2].map(at=>({severity:'block',code:'CAST',path:`pitches[${at}].cast[0]`,message:'Zero has an invalid character identity; correct this proposal.'}));
  const concepts=parsed.value.pitches[0].keyFrames.map((_,at)=>{
    const blocks=filmPitchProofBlocks(parsed.value.pitches[0],at);
    const concept={id:`concept-${at}`,role:'film-pitch',pitchLetter:'A',pitchFrameIndex:at,...blocks,seed:at,artRunId:`proof-run-${at}`,lastRunId:`proof-run-${at}`,renderError:null,createdAt:ts,updatedAt:ts};
    return {...concept,art:{runId:`proof-run-${at}`,ref:{filename:`proof-${at}.png`,subfolder:'fixture',type:'output'},width:1344,height:768,sourceSha256:storyboardConceptSourceSha256(storyboardConceptSourceSnapshot('conversation-project',concept)),settledAt:ts}};
  });
  const project={...mkProject([]),id:'conversation-project',kind:'visual',song:null,storyboardBoard:{concepts,panels:[]}};
  const stages=[stage('film-notes','film.notes',[notes]),stage('film-look','film.look',[look],'The artist prefers Mechanical Suspense, but the identity must be corrected.')];
  const messages=[{id:'old-advice',ts:'2026-10-12T01:00:00.000Z',role:'assistant',shotId:null,shotLabel:null,text:'An earlier recommendation.'}];
  return {project,stages,artifacts:[notes,look],messages,look,notes};
}

function designFixture() {
  const f = fixture({ version: 6 }), chosen = { ...f.look.content, chosen: 'C' };
  f.look = { ...f.look, content: chosen, contentSha: planningSha(chosen), status: 'accepted', decidedBy: 'artist', decidedAt: ts };
  const prior = filmStyleFixture(); prior.grade = 'Earlier blocked style grade.';
  const content = filmStyleFixture();
  content.world = 'A concrete corridor opens onto visibly running machinery.';
  content.lightLaw = 'Ceiling lamps light the steel door and recessed controls.';
  content.grade = 'Deep shadows preserve the texture of cold metal.';
  content.pieceRules.castSizeFloor = 'waist-up'; content.pieceRules.maxPeoplePerShot = 2;
  const oldStyle = artifact('film.design.style', 'style-v1', prior, 'draft', 1, {
    findings: [{ code: 'S6', severity: 'block', path: 'style', message: 'The earlier palette contradicts its recorded group.' }],
  });
  const style = artifact('film.design.style', 'style-v2', content, 'draft', 2, { createdAt: '2026-10-15T10:00:00.000Z' });
  /* A style draft is asked about only as a change to a style that stands (2026-12-04): the one these changes are to. */
  const standing = artifact('film.design.style', 'style-standing', filmStyleFixture(), 'accepted', 0);
  return { ...f, style, oldStyle, standing, artifacts: [f.notes, f.look, oldStyle, style, standing],
    stages: [f.stages[0], stage('film-look', 'film.look', [f.look]), stage('film-design-style', 'film.design.style', [oldStyle, style])] };
}

function locationFixture(blocked = false) {
  const f = designFixture(); f.style.status = 'accepted';
  const place = artifact('film.design.place', 'hall-to-review', filmPlaceFixture(), 'draft', 1, {key:'hall',
    findings: blocked ? [{code:'RENDER-NAME',severity:'gate',path:'facets[0].paragraph',message:'This wording still needs review.'}] : []});
  f.artifacts.push(place); f.stages.push(stage('film-design-place',place.kind,[place]));
  const candidate = {id:'11111111-1111-4111-8111-111111111111',name:'The Foundry',description:'A foundry with turning machinery.',
    image:{filename:'foundry.png',subfolder:'library',type:'output'},sourceSha:'c'.repeat(64),imageSha256:'d'.repeat(64),byteLength:123,
    reason:'A metadata match; visual continuity remains unconfirmed.'};
  const world = {id:'22222222-2222-4222-8222-222222222222',name:'Foundry World',sourceSha:'e'.repeat(64)};
  const snapshot = projectDirectorConversation({...f,locationCandidates:[candidate],locationWorlds:[world]});
  return {...f,place,candidate,world,snapshot};
}

test('Film location review offers real reuse/new decisions without accepting text or inventing an image budget', async () => {
  const f=locationFixture(), before=structuredClone(f);
  assert.equal(f.snapshot.question.locationChoice.placeId,'hall');
  assert.equal(f.snapshot.question.locationChoice.selected,null);
  assert.deepEqual(f.snapshot.question.locationChoice.candidates,[f.candidate]);
  assert.ok(f.snapshot.question.allowedCommands.includes('select-location'));
  assert.ok(f.snapshot.question.allowedCommands.includes('create-location'));
  assert.equal(f.snapshot.question.allowedCommands.includes('accept-planning'),false,'Director continuation waits for the explicit reuse/create decision');
  assert.equal(f.snapshot.question.allowedCommands.includes('authorize-proofs'),false);
  const question=f.snapshot.messages.find(row=>row.id===f.snapshot.question.binding.messageId);
  assert.match(question.text,/The Foundry/);assert.match(question.text,/text matches/);assert.match(question.text,/reuse one or create/);
  const bound=f.snapshot.question.binding;
  await assert.rejects(executeDirectorPlanningCommand(f.project.id,f.snapshot,{kind:'accept-planning',binding:bound,continueTextPlanning:true},
    {accept:async()=>assert.fail('location continuation cannot bypass the asset choice'),correct:async()=>assert.fail('no downstream model job before asset choice')}),e=>e.status===409);
  assert.deepEqual(typedDirectorPlanningCommand('reuse location The Foundry',f.snapshot,bound.messageId),
    {kind:'select-location',binding:bound,locationId:f.candidate.id,sourceSha:f.candidate.sourceSha});
  assert.deepEqual(typedDirectorPlanningCommand('create a new location',f.snapshot,bound.messageId),{kind:'create-location',binding:bound});
  assert.deepEqual(typedDirectorPlanningCommand('create new location in Foundry World',f.snapshot,bound.messageId),
    {kind:'create-location',binding:bound,parentId:f.world.id,parentSourceSha:f.world.sourceSha});
  assert.throws(()=>typedDirectorPlanningCommand('reuse location The Foundry',f.snapshot,'old-question'),e=>e.status===409);
  assert.throws(()=>typedDirectorPlanningCommand('use location an invented room',f.snapshot,bound.messageId),e=>e.status===409);
  assert.equal(typedDirectorPlanningCommand('do not create a new location',f.snapshot,bound.messageId),null);
  /* "Fix/Correct/Revise …" that names no current question, or that another fixed answer owns, reaches its own reply, not a 409 (fix round part 2, finding 5). */
  for(const text of ['Fix the exit at the jetty.','Correct the door to oak.']) assert.equal(typedDirectorPlanningCommand(text,f.snapshot,'old-question'),null,text);
  for(const text of ['Fix the lip-sync on shot 2.','Correct the camera to a slow pan left across the water.','Revise it: I want a kitchen scene in the farmhouse.'])
    assert.equal(typedDirectorPlanningCommand(text,f.snapshot,bound.messageId),null,text);
  assert.equal(typedDirectorPlanningCommand('Fix the exit at the jetty.',f.snapshot,bound.messageId)?.kind,'request-correction','a reply to the question is still its correction');
  const modelInput=directorFilmStateReading({project:f.project,production:f.snapshot,message:'Which existing location should we reuse?'},false);
  assert.equal(modelInput.currentQuestion.locationChoice.candidates[0].id,f.candidate.id);
  assert.equal(modelInput.currentQuestion.locationChoice.candidates[0].sourceSha,f.candidate.sourceSha);
  assert.match(modelInput.currentQuestion.locationChoice.scope,/Image pixels.*not been evaluated/);
  assert.equal(modelInput.currentQuestion.locationChoice.recordedDesign.artifactId,f.place.id);
  assert.equal(modelInput.currentQuestion.locationChoice.recordedDesign.contentSha,f.place.contentSha);
  assert.equal(modelInput.currentQuestion.locationChoice.recordedDesign.paragraph.text,f.place.content.paragraph);
  assert.deepEqual(modelInput.currentQuestion.locationChoice.recordedDesign.facetSubjects,f.place.content.facets.map(facet=>facet.subject));
  const changedDesign={...f.snapshot,state:{...f.snapshot.state,artifacts:f.snapshot.state.artifacts.map(row=>row.id===f.place.id?{...row,contentSha:'f'.repeat(64)}:row)}};
  assert.match(directorFilmStateReading({project:f.project,production:changedDesign,message:'Compare locations.'},false).currentQuestion.locationChoice.recordedDesign.readingError,/exact bound location/);
  const many={...f.snapshot,question:{...f.snapshot.question,locationChoice:{...f.snapshot.question.locationChoice,
    candidates:Array.from({length:9},(_,at)=>({...f.candidate,id:`candidate-${at}`}))}}};
  for(const detailed of [false,true]){
    const bounded=directorFilmStateReading({project:f.project,production:many,message:'Suggest a location; compare reuse with creating a new location.'},detailed);
    const choices=bounded.currentQuestion.locationChoice;
    assert.equal(choices.candidates.length,3);assert.equal(choices.omittedCandidates,6);
    assert.equal(choices.candidates[0].description,f.candidate.description);
    assert.equal(choices.candidates[0].image,undefined,'non-executing chat does not need duplicate image locator/hash/length records');
    assert.equal(choices.candidates[0].imageSha256,undefined);assert.equal(choices.candidates[0].sourceSha,f.candidate.sourceSha);
    assert.equal(choices.candidates[0].hasImage,true);
    assert.match(choices.replyGuidance,/reuse it or develop a new location/);
    if(!detailed) assert.equal(bounded.pitches.proposals.some(proposal=>proposal.idea!==undefined||proposal.visualLaw!==undefined),false,'comparing locations does not load unrelated pitch descriptions');
  }
  const comparePitches=directorFilmStateReading({project:f.project,production:many,message:'Compare Pitch A and Pitch C for this location.'},false);
  assert.equal(typeof comparePitches.pitches.proposals[0].idea,'string','explicit pitch comparison still receives its direction details');
  assert.equal(comparePitches.currentQuestion.locationChoice.replyGuidance,undefined,'location recommendation guidance cannot contradict an explicit pitch comparison');
  assert.deepEqual(f,before);
});

test('location coverage reads accepted designs, available world rooms and runtime separately from the current draft', async () => {
  const f=locationFixture(), accepted=artifact('film.design.place','accepted-corridor',
    {...f.place.content,id:'corridor',name:'Industrial corridor',locationId:f.candidate.id},'accepted',3,{key:'corridor'});
  const stale={...accepted,id:'stale-place',key:'stale',stale:true};
  const orphaned={...accepted,id:'orphaned-place',key:'orphaned'};
  const draft={...accepted,id:'unaccepted-place',key:'unaccepted',status:'draft'};
  const cards=[{id:'roster-room',kind:'place',officialId:f.candidate.id,name:'Library corridor',status:'kept'},
    {id:'dropped-room',kind:'place',officialId:'dropped',name:'Dropped room',status:'dropped'}];
  const project={...f.project,targetDurationSeconds:240,storyboardBoard:{...f.project.storyboardBoard,casting:cards},
    locationDescriptors:{[f.candidate.id]:{name:'Library corridor',image:f.candidate.image}}};
  const otherWorld={id:'unrelated-world',name:'Unrelated world',sourceSha:'f'.repeat(64)};
  const snapshot={...f.snapshot,question:{...f.snapshot.question,locationChoice:{...f.snapshot.question.locationChoice,
    worlds:[f.world,otherWorld],candidates:[{...f.candidate,parentId:f.world.id},
      {...f.candidate,id:'unrelated-room',name:'Unrelated room',parentId:otherWorld.id}]}},state:{...f.snapshot.state,
    artifacts:[...f.snapshot.state.artifacts,accepted,stale,orphaned,draft],
    /* Accepted as the card reads it: an accepted version, not the status alone (gap analysis P1a reads the card's walk). */
    planningStages:[...f.snapshot.state.planningStages.filter(row=>row.stage!=='film-design-place').map(row=>({...row,keys:row.keys.map(key=>({...key,status:'accepted',acceptedId:key.acceptedId??`accepted-${row.stage}`}))})),
      {...stage('film-design-place','film.design.place',[f.place]),keys:[
        {key:'hall',status:'draft',acceptedId:null,orphaned:false,stale:false,jobs:[]},
        {key:'corridor',status:'accepted',acceptedId:accepted.id,orphaned:false,stale:false,jobs:[]},
        {key:'stale',acceptedId:stale.id,orphaned:false,stale:true,jobs:[]},
        {key:'orphaned',acceptedId:orphaned.id,orphaned:true,stale:false,jobs:[]},
        {key:'unaccepted',acceptedId:draft.id,orphaned:false,stale:false,jobs:[]},
      ]}, {stage:'film-design-props',applicable:true,keys:[{key:'',status:'waiting',orphaned:false,jobs:[]}]}]}};
  const before=structuredClone({project,snapshot});
  for(const detailed of [false,true]) {
    const reading=directorFilmStateReading({project,production:snapshot,message:'How many locations do you recommend for the length of this film?'},detailed);
    assert.equal(reading.locationScope.targetDurationSeconds,240);
    assert.deepEqual(reading.locationScope.acceptedDirectionPlaces,f.look.content.pitches.find(pitch=>pitch.letter==='C').places);
    assert.deepEqual(reading.locationScope.acceptedPlaces,[{artifactId:accepted.id,version:3,key:'corridor',
      name:'Industrial corridor',status:'accepted',locationId:f.candidate.id}]);
    assert.equal(reading.currentQuestion.status,'draft');
    assert.equal(reading.currentQuestion.locationChoice.recordedDesign.artifactId,f.place.id);
    assert.deepEqual(reading.locationScope.projectPlaces,[{libraryId:f.candidate.id,name:'Library corridor',hasFrozenImage:true}]);
    assert.deepEqual(reading.locationScope.libraryWorlds,[{name:f.world.name,hasImage:null,roomCount:1,
      rooms:[{name:f.candidate.name,hasImage:true}],omittedRooms:0}]);
    assert.equal(reading.locationScope.omittedLibraryWorlds,1,'unrelated worlds cannot be listed as rooms of the chosen project world');
    const {planningStageName}=await import('@/lib/projects/planning/planning-card-model');
    assert.deepEqual(reading.nextStages.map(row=>row.stage),['film-design-place','film-design-props'].map(planningStageName),'accepted style/cast cannot be presented as the next planning stage');
    assert.equal(reading.currentQuestion.nextStep,f.snapshot.question.nextStep);
    assert.equal(reading.currentQuestion.locationChoice.candidateDescriptionsRead,false);
    assert.equal(reading.currentQuestion.locationChoice.candidates[0].description,undefined,'count advice does not need repeated candidate design prose');
    assert.equal(reading.currentQuestion.locationChoice.replyGuidance,undefined,'location-count advice must not be redirected into choosing one source');
  }
  const many={...snapshot,question:{...snapshot.question,locationChoice:{...snapshot.question.locationChoice,
    candidates:Array.from({length:30},(_,at)=>({...f.candidate,id:`room-${at}`,parentId:f.world.id}))}}};
  const bounded=directorFilmStateReading({project,production:many,message:'More rooms for the movie.'},false);
  assert.equal(bounded.locationScope.libraryWorlds[0].rooms.length,24);
  assert.equal(bounded.locationScope.libraryWorlds[0].omittedRooms,6);
  const unread=directorFilmStateReading({project,production:{...snapshot,question:null},message:'How many locations?'},false);
  assert.equal(unread.locationScope.libraryWorlds,null,'missing library reads must not be represented as an empty library');
  assert.deepEqual({project,snapshot},before,'a recommendation context cannot change the project or accept a design');
  const turns=Array.from({length:12},(_,at)=>({role:at%2?'assistant':'user',text:at%2?`Earlier Director inventory ${at}: the unrelated rooftop is a room in this world; its target cannot change.`:`Saved artist guidance ${at}`}));
  const savedTurns=structuredClone(turns);
  const input={project,production:snapshot,productionSummary:snapshot.summary,focusShot:null,program:null,turns,
    message:'How many locations do you recommend for a three-minute film?',hardwareProfileId:'dgx-spark'};
  const options={countTokens:messages=>Math.ceil(messages.reduce((sum,row)=>sum+row.content.length,0)/4),budgetTokens:100_000};
  const pack=await buildDirectorContextPack(input,options),conversation=pack.sections.find(row=>row.id==='conversation');
  assert.equal(conversation.shown,4);assert.equal(conversation.total,12);assert.equal(conversation.status,'shortened');
  assert.deepEqual(pack.messages.slice(1,-1),[4,6,8,10].map(at=>({role:'user',content:`Saved artist guidance ${at}`})),
    'fresh coverage advice retains artist guidance without replaying earlier Director inventories as current facts');
  assert.equal(pack.messages.some(row=>row.role==='assistant'||row.content.includes('Earlier Director inventory')),false);
  assert.ok(conversation.note?.length>0,'the omitted saved history is disclosed in the recorded pack');
  const ordinary=await buildDirectorContextPack({...input,message:'Which existing location should we reuse?'},options);
  assert.equal(ordinary.sections.find(row=>row.id==='conversation').shown,8,'ordinary conversation retains the existing turn limit');
  assert.deepEqual(ordinary.messages.slice(1,-1),turns.slice(-8).map(turn=>({role:turn.role,content:turn.text})));
  assert.deepEqual(turns,savedTurns,'shortening a model reading cannot alter saved conversation history');
});

test('a location choice records only its exact ID and image provenance in a new draft; it cannot accept, project or generate', async () => {
  const f=locationFixture(true), calls=[], bound=f.snapshot.question.binding;
  const selection={locationId:f.candidate.id,sourceSha256:f.candidate.sourceSha,
    image:{ref:f.candidate.image,sha256:f.candidate.imageSha256,byteLength:f.candidate.byteLength}};
  const owners={project:async()=>f.project,locationSelection:async()=>selection,
    editLocation:async(...args)=>{calls.push(args);return {body:{artifact:{...f.place,version:2,status:'draft',locked:false},projection:{status:'none'}}};},
    accept:async()=>assert.fail('source selection cannot accept'),correct:async()=>assert.fail('source selection cannot call a model'),
    createLocation:async()=>assert.fail('reuse cannot create a new location')};
  const command=parseDirectorConversationCommand({kind:'select-location',binding:bound,locationId:f.candidate.id,sourceSha:f.candidate.sourceSha});
  const result=await executeDirectorPlanningCommand(f.project.id,f.snapshot,command,owners);
  assert.deepEqual(calls,[[f.project.id,'film-design-place',{mode:'draft',key:'hall',baseArtifactId:f.place.id,
    content:{...f.place.content,locationId:f.candidate.id},locationSelection:selection}]]);
  assert.match(result.text,/unaccepted/);assert.match(result.text,/does not clear design findings/);
  assert.equal(f.place.status,'draft');assert.equal(f.snapshot.question.blocked,true);
  for(const changed of [{...command,sourceSha:'f'.repeat(64)},{...command,binding:{...bound,artifactVersion:2}},
    {...command,binding:{...bound,projectId:'another-project'}}]){
    await assert.rejects(executeDirectorPlanningCommand(f.project.id,f.snapshot,changed,owners),e=>e.status===409);
  }
  await assert.rejects(executeDirectorPlanningCommand(f.project.id,f.snapshot,command,{...owners,
    locationSelection:async()=>({...selection,sourceSha256:'a'.repeat(64)})}),e=>e.status===409);
  assert.equal(calls.length,1);
});

test('creating a Canvas location requires a valid explicit choice and creates no image or artist acceptance', async () => {
  const f=locationFixture(), calls=[], created={id:'33333333-3333-4333-8333-333333333333',name:f.place.content.name,
    description:f.place.content.paragraph,image:null};
  const selection={locationId:created.id,sourceSha256:'f'.repeat(64),image:null};
  const owners={project:async()=>f.project,locationSelection:async()=>selection,
    createLocation:async input=>{calls.push(['create',input]);return created;},
    editLocation:async(...args)=>{calls.push(['edit',...args]);return {body:{artifact:{...f.place,version:2,status:'draft',locked:false},projection:{status:'none'}}};},
    accept:async()=>assert.fail('creation cannot accept'),correct:async()=>assert.fail('creation cannot call a model')};
  const command=parseDirectorConversationCommand({kind:'create-location',binding:f.snapshot.question.binding});
  const result=await executeDirectorPlanningCommand(f.project.id,f.snapshot,command,owners);
  assert.deepEqual(calls[0],['create',{name:f.place.content.name,description:f.place.content.paragraph}]);
  assert.equal(calls[1][3].mode,'draft');assert.equal(calls[1][3].content.locationId,created.id);
  assert.equal(calls[1][3].locationSelection.image,null);
  assert.match(result.text,/no image/i);assert.match(result.text,/No GPU job/);assert.match(result.text,/bounded authorization/);
  const held=locationFixture(true);
  await assert.rejects(executeDirectorPlanningCommand(held.project.id,held.snapshot,{...command,binding:held.snapshot.question.binding},owners),e=>e.status===409);
  assert.equal(calls.length,2);
  assert.throws(()=>parseDirectorConversationCommand({...command,maxNewRuns:3}),e=>e.status===400);
  assert.throws(()=>parseDirectorConversationCommand({...command,parentId:'world-without-sha'}),e=>e.status===400);
});

/* Owner's film, 2026-12-04: "Looks right · continue" on a place keeps it as a location, accepts it and goes on, in one press. */
test('a place kept and accepted in one press is accepted only as the version that was linked, and one with a real problem stays a draft', async () => {
  const f=locationFixture(), created={id:'33333333-3333-4333-8333-333333333333',name:f.place.content.name,description:f.place.content.paragraph,image:null}, accepted=[];
  const run=async (findings)=>executeDirectorPlanningCommand(f.project.id,f.snapshot,parseDirectorConversationCommand({kind:'create-location',binding:f.snapshot.question.binding,continueTextPlanning:true}),{
    project:async()=>f.project,locationSelection:async()=>({locationId:created.id,sourceSha256:'f'.repeat(64),image:null}),createLocation:async()=>created,
    editLocation:async()=>({body:{artifact:{...f.place,id:'place-linked',version:2,status:'draft',locked:false,findings},projection:{status:'none'}}}),
    accept:async(...args)=>{accepted.push(args);return {body:{artifact:{...f.place,id:'place-linked',version:2,status:'accepted'},projection:{status:'none'},stale:false}};},
    table:async()=>({body:{stages:f.stages}}),correct:async()=>assert.fail('nothing is corrected')});
  const result=await run([{code:'HANDS',severity:'gate',path:'paragraph',message:'a wording note'}]);
  assert.deepEqual(accepted,[[f.project.id,'film-design-place',{artifactId:'place-linked'}]]);
  assert.match(result.text,/is kept as a new location in your library\./);
  assert.equal(result.operation.createdLocationId,created.id);
  const held=await run([{code:'RENDER-NAME',severity:'gate',path:'paragraph',message:'names someone'}]);
  assert.equal(accepted.length,1,'a name in every picture\'s words is asked about first');
  assert.match(held.text,/unaccepted/);
});

test('the canonical Film location read supplies library matches and exact effective images without mutating a project', async () => {
  const f=locationFixture(), calls=[], before=structuredClone(f.project);
  const snapshot=await readDirectorConversation(f.project,{
    messages:async()=>f.messages,table:async()=>({body:{stages:f.stages}}),
    stage:async(_projectId,name)=>({body:{versions:f.artifacts.filter(row=>row.kind===f.stages.find(stage=>stage.stage===name).kind)}}),
    proofAuthorizations:async()=>[],locations:async()=>[{id:f.candidate.id,name:f.candidate.name,description:f.candidate.description,image:f.candidate.image,parentId:f.world.id}],
    locationSelection:async(project,id)=>{calls.push([project.id,id]);return {locationId:id,sourceSha256:f.candidate.sourceSha,
      image:{ref:f.candidate.image,sha256:f.candidate.imageSha256,byteLength:f.candidate.byteLength}};},
  });
  assert.deepEqual(calls,[[f.project.id,f.candidate.id]]);
  const candidate=snapshot.question.locationChoice.candidates[0];
  assert.equal(candidate.id,f.candidate.id);assert.equal(candidate.sourceSha,f.candidate.sourceSha);
  assert.equal(candidate.parentId,f.world.id,'the Director receives recorded world membership without inferring spatial continuity');
  assert.deepEqual(candidate.image,f.candidate.image);assert.match(candidate.reason,/unconfirmed/);
  assert.deepEqual(f.project,before);
  const missing=await readDirectorConversation(f.project,{
    messages:async()=>[],table:async()=>({body:{stages:f.stages}}),
    stage:async(_id,name)=>({body:{versions:f.artifacts.filter(row=>row.kind===f.stages.find(stage=>stage.stage===name).kind)}}),
    proofAuthorizations:async()=>[],locations:async()=>[{id:f.candidate.id,name:'Missing source',description:'A source no longer available.',image:f.candidate.image}],
    locationSelection:async()=>{throw new Error('Missing exact bytes');},
  });
  assert.equal(missing.question.locationChoice.candidates.length,0,'unreadable images cannot be offered as reusable sources');
});

test('a library picture another place of this film already shows is offered last, and says which place', async () => {
  /* Four Seasons take 6 (2026-11-21): Blossom Meadow's top offer was Stone Farmhouse, the film's own farmhouse picture. */
  const read=async(f,locations)=>readDirectorConversation(f.project,{
    messages:async()=>[],table:async()=>({body:{stages:f.stages}}),
    stage:async(_id,name)=>({body:{versions:f.artifacts.filter(row=>row.kind===f.stages.find(stage=>stage.stage===name).kind)}}),
    proofAuthorizations:async()=>[],locations:async()=>locations,
    locationSelection:async(_project,id)=>({locationId:id,sourceSha256:'c'.repeat(64),image:{ref:{filename:`${id}.png`,subfolder:'library',type:'output'},sha256:'d'.repeat(64),byteLength:9}}),
  });
  const hallId='33333333-3333-4333-8333-333333333333', foundryId='11111111-1111-4111-8111-111111111111';
  const locations=[{id:foundryId,name:'The Foundry',description:'A foundry with turning machinery.'},
    {id:hallId,name:'Steel Door Hall',description:'A concrete hall with a steel door under a ceiling lamp.'}];
  const alone=locationFixture();
  assert.deepEqual((await read(alone,locations)).question.locationChoice.candidates.map(row=>row.id),[hallId,foundryId],'control: the words alone rank the hall first');
  const f=locationFixture(), farm={...filmPlaceFixture(),id:'farm',name:'Farm',locationId:hallId};
  const other=artifact('film.design.place','farm-accepted',farm,'accepted',1,{key:'farm'});
  f.artifacts.push(other);
  const snapshot=await read(f,locations), choice=snapshot.question.locationChoice;
  assert.equal(choice.placeId,'hall');
  assert.deepEqual(choice.candidates.map(row=>row.id),[foundryId,hallId]);
  assert.match(choice.candidates[1].reason,/^Already the picture for Farm in this film/);
  assert.doesNotMatch(choice.candidates[0].reason,/Already the picture/);
});

/* Owner decision C (2026-11-23): an inside belongs in its building's world, and the Director offers that world first. */
test('a new location for an inside is offered its building\'s world first, marked; a design with no passage is offered exactly as before', async () => {
  const read=async(f,locations)=>readDirectorConversation(f.project,{
    messages:async()=>[],table:async()=>({body:{stages:f.stages}}),
    stage:async(_id,name)=>({body:{versions:f.artifacts.filter(row=>row.kind===f.stages.find(stage=>stage.stage===name).kind)}}),
    proofAuthorizations:async()=>[],locations:async()=>locations,
    locationSelection:async(_project,id)=>({locationId:id,sourceSha256:'c'.repeat(64),image:{ref:{filename:`${id}.png`,subfolder:'library',type:'output'},sha256:'d'.repeat(64),byteLength:9}}),
  });
  const matrixId='55555555-5555-4555-8555-555555555555', farmId='44444444-4444-4444-8444-444444444444', nookId='66666666-6666-4666-8666-666666666666';
  const locations=[{id:matrixId,name:'Matrix Underworld',description:'A world of wet neon.',worldLook:'wet neon on black glass'},{id:nookId,name:'Neon Nook',description:'A nook.',parentId:matrixId},
    {id:farmId,name:'Stone Farmhouse',description:'A stone farmhouse at dawn.'}];
  const rows=(worlds)=>worlds.map(row=>[row.name,row.look,row.connected ?? null]);
  const alone=locationFixture();
  assert.deepEqual(rows((await read(alone,locations)).question.locationChoice.worlds),[['Matrix Underworld',true,null],['Stone Farmhouse',false,null]],'no passage: the library order, as before');
  /* The farmhouse yard is accepted and bound to the top-level Stone Farmhouse, and its door leads into the hall being designed. */
  const f=locationFixture(), yard={...filmPlaceFixture(),id:'yard',name:'Yard',locationId:farmId,passages:[{placeId:'hall',through:'steel door'}]};
  f.artifacts.push(artifact('film.design.place','yard-accepted',yard,'accepted',1,{key:'yard'}));
  const worlds=(await read(f,locations)).question.locationChoice.worlds;
  assert.deepEqual(rows(worlds),[['Stone Farmhouse',false,true],['Matrix Underworld',true,null]],'the top-level location the yard is bound to is that world');
  assert.match(worlds[0].sourceSha,/^[a-f0-9]{64}$/,'a create-location command still names the world by its id and sha');
  /* A place inside a world: that world comes first. */
  const g=locationFixture(), nook={...yard,locationId:nookId,passages:[]}, hallPassage={placeId:'yard',through:'steel door'};
  g.artifacts.push(artifact('film.design.place','yard-in-world',nook,'accepted',1,{key:'yard'}));
  g.artifacts.find(row=>row.id==='hall-to-review').content={...g.place.content,passages:[hallPassage]};
  g.artifacts.find(row=>row.id==='hall-to-review').contentSha=planningSha(g.artifacts.find(row=>row.id==='hall-to-review').content);
  assert.deepEqual(rows((await read(g,locations)).question.locationChoice.worlds),[['Matrix Underworld',true,true],['Stone Farmhouse',false,null]],'the hall\'s own passage, into a place of a world');
});

test('the latest unaccepted Film style becomes the exact current conversation question while older blocks remain history', async () => {
  const f = designFixture(), before = structuredClone(f), seen = [];
  const snapshot = await readDirectorConversation(f.project, {
    messages: async () => f.messages,
    table: async () => ({ body: { stages: f.stages } }),
    stage: async (_projectId, name) => { seen.push(name); return { body: { versions: f.artifacts.filter(row => row.kind === f.stages.find(stage => stage.stage === name).kind) } }; },
    proofAuthorizations: async () => [],
  });
  assert.deepEqual(snapshot.question.binding, directorArtifactBinding(f.project.id, 'film-design-style', f.style));
  assert.equal(snapshot.question.status, 'draft'); assert.equal(snapshot.question.blocked, false);
  assert.deepEqual(snapshot.question.options.map(option => option.value), ['accept']);
  assert.equal(snapshot.question.allowedCommands.includes('accept-planning'), true);
  assert.equal(snapshot.question.allowedCommands.includes('request-correction'), true);
  assert.equal(snapshot.question.allowedCommands.includes('choose-pitch'), false);
  assert.equal(snapshot.question.allowedCommands.includes('authorize-proofs'), false);
  const summary = snapshot.question.reviewSummary.map(row => row.value).join('\n');
  for (const field of ['world', 'lightLaw', 'grade']) assert.ok(summary.includes(f.style.content[field]), `the actual ${field} is presented for review`);
  assert.match(summary, /waist-up/); assert.match(summary, /not an accepted restriction/i);
  assert.match(snapshot.question.nextStep, /Film cast/i);
  assert.match(snapshot.question.nextStep, /No images or video/i);
  const prior = snapshot.messages.find(row => row.conversation?.artifactId === f.oldStyle.id && row.conversation?.kind === 'decision');
  assert.ok(prior, 'the older blocked proposal remains readable');
  assert.equal(prior.conversation.historical, true); assert.deepEqual(prior.conversation.decision.allowedCommands, []);
  assert.equal(snapshot.question.reviewSummary.some(row => row.value.includes('Earlier blocked style grade.')), false);
  assert.ok(seen.includes('film-design-style'));
  assert.deepEqual(f, before, 'GET/projection never accepts, queues, locks or rewrites the current style');
});

test('typed Film style acceptance and correction bind the current stage and cannot become a pitch choice', () => {
  const f = designFixture(), snapshot = projectDirectorConversation(f), id = snapshot.question.binding.messageId;
  for (const text of ['accept film style', 'accept this proposal', 'yes']) {
    assert.deepEqual(typedDirectorPlanningCommand(text, snapshot, id), { kind: 'accept-planning', binding: snapshot.question.binding, continueTextPlanning: true });
  }
  for (const text of ['do not accept film style', 'not yet', 'yes, but revise the framing floor']) {
    assert.notEqual(typedDirectorPlanningCommand(text, snapshot, id)?.kind, 'accept-planning', text);
  }
  for (const reply of [undefined, 'old-style-question']) {
    assert.throws(() => typedDirectorPlanningCommand('accept film style', snapshot, reply), error => error.status === 409);
  }
  const note = 'Please revise the framing floor so a full-body entrance remains possible.';
  assert.deepEqual(typedDirectorPlanningCommand(note, snapshot, id), { kind: 'request-correction', binding: snapshot.question.binding, note });
  assert.throws(() => typedDirectorPlanningCommand('use C', snapshot, id), error => error.status === 409);
  assert.throws(() => typedDirectorPlanningCommand('accept film props', snapshot, id), error => error.status === 409);
  assert.throws(() => parseDirectorConversationCommand({ kind: 'accept-planning', binding: snapshot.question.binding, continueTextPlanning: 'yes' }), error => error.status === 400);
});

test('generic planning acceptance refuses stale, cross-project, changed-version, block and gate decisions before the existing writer', async () => {
  const f = designFixture(), snapshot = projectDirectorConversation(f);
  const command = { kind: 'accept-planning', binding: snapshot.question.binding }, calls = [];
  const accept = async (...args) => { calls.push(args); return { body: { artifact: { ...f.style, status: 'accepted' }, projection: { status: 'done' } } }; };
  const result = await executeDirectorPlanningCommand(f.project.id, snapshot, command, { accept,
    correct: async () => assert.fail('acceptance cannot imply a new model job') });
  assert.deepEqual(calls, [[f.project.id, 'film-design-style', { artifactId: f.style.id }]]);
  assert.match(result.text, /accepted/i); assert.match(result.text, /Film cast/i);
  const newer = artifact('film.design.style', 'style-v3', f.style.content, 'draft', 3);
  const changed = projectDirectorConversation({ ...f, artifacts: [...f.artifacts, newer] });
  const stale = projectDirectorConversation({ ...f, artifacts: f.artifacts.map(row => row.id === f.style.id ? { ...row, stale: true } : row) });
  const tampered = structuredClone(snapshot);
  tampered.state.artifacts.find(row => row.id === f.style.id).content.grade = 'Changed after binding without a new content hash.';
  for (const reading of [changed, stale, tampered]) await assert.rejects(executeDirectorPlanningCommand(f.project.id, reading, command, { accept }), error => error.status === 409);
  await assert.rejects(executeDirectorPlanningCommand('foreign-project', snapshot, command, { accept }), error => error.status === 409);
  for (const severity of ['block', 'gate']) {
    const held = projectDirectorConversation({ ...f, artifacts: f.artifacts.map(row => row.id === f.style.id
      ? { ...row, findings: [{ code: 'REVIEW', severity, path: 'pieceRules', message: 'This exact proposal needs artist review.' }] } : row) });
    assert.equal(held.question.blocked, true);
    await assert.rejects(executeDirectorPlanningCommand(f.project.id, held, { ...command, binding: held.question.binding }, { accept }), error => error.status === 409);
  }
  await assert.rejects(executeDirectorPlanningCommand(f.project.id, snapshot, { kind: 'choose-pitch', binding: command.binding, choice: 'C' }, { accept }), error => error.status === 409);
  assert.equal(calls.length, 1, 'every held or mismatched decision stops before the acceptance owner');
  assert.equal(f.style.status, 'draft', 'the stubbed acceptance result never mutates the source fixture');
});

test('only an explicit accept-and-continue queues one ready text proposal and never bypasses an existing draft, active job or failed projection', async () => {
  const f = designFixture(), snapshot = projectDirectorConversation(f), calls = [];
  const key = (status, patch = {}) => ({ key: '', status, orphaned: false, acceptedId: null, draftIds: [], jobs: [], locked: false,
    stale: false, inputsError: null, missingInputs: null, ...patch });
  const live = [
    { stage: 'film-notes', kind: 'film.notes', order: 10, applicable: true, keys: [key('accepted', { acceptedId: f.notes.id })] },
    { stage: 'film-design-style', kind: 'film.design.style', order: 90, applicable: true, keys: [key('accepted', { acceptedId: f.style.id })] },
    { stage: 'film-design-presence', kind: 'film.design.presence', order: 100, applicable: true, keys: [key('ready')] },
  ];
  const accepted = { artifact: { ...f.style, status: 'accepted' }, stale: false, projection: { status: 'done' } };
  const command = { kind: 'accept-planning', binding: snapshot.question.binding, continueTextPlanning: true };
  const owners = { accept: async () => ({ body: accepted }), table: async () => ({ body: { stages: live } }),
    correct: async (...args) => { calls.push(args); return { body: { planningJobId: 'next-film-cast-job' } }; } };
  const next = await executeDirectorPlanningCommand(f.project.id, snapshot, command, owners);
  assert.deepEqual(calls, [[f.project.id, 'film-design-presence', { key: '', note: null }]]);
  assert.deepEqual(next.continuation, { status: 'queued', stage: 'film-design-presence', key: '', planningJobId: 'next-film-cast-job' });
  assert.match(next.text, /next proposal will remain unaccepted/i); assert.match(next.text, /No image or video job/i);
  for (const changed of [
    { live: live.map(row => row.stage === 'film-design-presence' ? { ...row, keys: [key('draft', { draftIds: ['current-cast-draft'] })] } : row) },
    { live: live.map(row => row.stage === 'film-design-presence' ? { ...row, keys: [key('ready', { jobs: [{ id: 'active-cast-job', status: 'queued' }] })] } : row) },
    { live: live.map(row => row.stage === 'film-notes' ? { ...row, keys: [key('accepted', { acceptedId: 'different-notes-version' })] } : row) },
    { acceptance: { ...accepted, projection: { status: 'failed', error: 'The board contract changed.' } } },
  ]) {
    const result = await executeDirectorPlanningCommand(f.project.id, snapshot, command, { ...owners,
      accept: async () => ({ body: changed.acceptance ?? accepted }), table: async () => ({ body: { stages: changed.live ?? live } }) });
    assert.equal(result.continuation.status, 'waiting'); assert.equal(calls.length, 1, 'held continuation cannot queue another job');
  }
  const scenes = artifact('film.scenes', 'scenes-current', { version: 1, scenes: [] });
  const sceneFixture = { ...f, artifacts: [...f.artifacts.filter(row => row.id !== f.style.id), { ...f.style, status: 'accepted' }, scenes],
    stages: [...f.stages, stage('film-scenes', scenes.kind, [scenes])] };
  const sceneSnapshot = projectDirectorConversation(sceneFixture);
  assert.equal(sceneSnapshot.question.binding.stage, 'film-scenes');
  for (const keysError of [null, 'The scene frame budget is unresolved.']) {
    const result = await executeDirectorPlanningCommand(f.project.id, sceneSnapshot,
      { kind: 'accept-planning', binding: sceneSnapshot.question.binding, continueTextPlanning: true }, { ...owners,
        accept: async () => ({ body: { ...accepted, artifact: { ...scenes, status: 'accepted' } } }),
        table: async () => ({ body: { stages: [live[0],
          { stage: 'film-scenes', kind: 'film.scenes', order: 130, applicable: true, keys: [key('accepted', { acceptedId: scenes.id })] },
          { stage: 'film-shots', kind: 'film.shots', order: 140, applicable: true, keyed: true, keys: [], keysError },
        ] } }),
      });
    assert.equal(result.continuation.status, 'waiting');
    assert.equal(result.continuation.stage, 'film-shots');
    assert.match(result.continuation.reason, /key|frame budget/i);
    assert.doesNotMatch(result.text, /stages are complete|planning is complete/i);
    assert.equal(calls.length, 1, 'an unresolved keyed stage cannot queue or be mistaken for completed planning');
  }
  assert.equal(f.style.status, 'draft');
});

test('later keyed Film design questions preserve their exact key and correction guidance without accepting anything', async () => {
  const f = designFixture(); f.style.status = 'accepted'; f.style.decidedBy = 'artist'; f.style.decidedAt = ts;
  const presence = artifact('film.design.presence', 'presence-accepted', filmPresenceFixture(), 'accepted');
  const place = artifact('film.design.place', 'place-draft', filmPlaceFixture(), 'draft', 2, { key: 'hall' });
  f.artifacts.push(presence, place); f.stages.push(stage('film-design-presence', presence.kind, [presence]), stage('film-design-place', place.kind, [place]));
  const snapshot = projectDirectorConversation(f), note = 'Please revise the door position in this exact hall.', calls = [];
  assert.deepEqual(snapshot.question.binding, directorArtifactBinding(f.project.id, 'film-design-place', place));
  const command = typedDirectorPlanningCommand(note, snapshot, snapshot.question.binding.messageId);
  await executeDirectorPlanningCommand(f.project.id, snapshot, command, {
    accept: async () => assert.fail('correction cannot accept the place'),
    correct: async (...args) => { calls.push(args); return { body: { planningJobId: 'exact-place-correction' } }; },
  });
  /* The typed correction revises the exact place version its question is bound to (wave 2 corr-1). */
  assert.deepEqual(calls, [[f.project.id, 'film-design-place', { key: 'hall', note, fresh: true, baseArtifactId: place.id }]]);
  await assert.rejects(executeDirectorPlanningCommand(f.project.id, snapshot,
    { kind: 'accept-planning', binding: { ...snapshot.question.binding, key: 'other-hall' } }, { accept: async () => assert.fail('wrong key') }), error => error.status === 409);
});

test('accepting style leaves its older draft inert and presents the next unaccepted Film cast proposal for its own gate', () => {
  const f = designFixture(); f.style.status = 'accepted'; f.style.decidedBy = 'artist'; f.style.decidedAt = ts;
  const presence = artifact('film.design.presence', 'presence-next', filmPresenceFixture(), 'draft', 1);
  f.artifacts.push(presence); f.stages.push(stage('film-design-presence', presence.kind, [presence]));
  const before = structuredClone(f), snapshot = projectDirectorConversation(f);
  assert.equal(snapshot.question.binding.stage, 'film-design-presence');
  assert.equal(snapshot.question.binding.artifactId, presence.id);
  assert.equal(snapshot.question.status, 'draft');
  assert.equal(snapshot.question.allowedCommands.includes('accept-planning'), true);
  assert.equal(snapshot.state.artifacts.find(row => row.id === f.style.id).status, 'accepted');
  assert.equal(snapshot.state.artifacts.find(row => row.id === presence.id).status, 'draft');
  assert.deepEqual(f, before, 'advancing the conversation never accepts the next proposal or starts its execution');
});

test('durable planning completions become stable grounded milestones, exact current questions, and six existing proof images without writes or calls',()=>{
  const f=fixture({blocked:true}),before=structuredClone(f);
  const first=projectDirectorConversation(f),second=projectDirectorConversation(f);
  assert.deepEqual(second,first,'reconnect/polling produces the same IDs and facts');
  assert.equal(new Set(first.messages.map(row=>row.id)).size,first.messages.length);
  assert.deepEqual(f,before,'the read projection does not mutate its durable sources');
  assert.match(first.summary,/Film Notes version 1 is accepted/);
  assert.match(first.summary,/Mechanical Suspense \(C\).*not an accepted choice/);
  assert.equal(first.state.proofs.filter(row=>row.status==='completed').length,6);
  assert.equal(first.state.proofs.every(row=>row.art.ref.filename),true,'the actual recorded refs are returned');
  assert.equal(first.state.proofs.every(row=>row.current),true,'the fixture has actual matching source hashes before a verdict');
  assert.equal(first.messages.find(row=>row.id==='old-advice').conversation.historical,true);
  assert.equal(first.question.binding.artifactId,f.look.id);
  assert.equal(first.question.blocked,true);
  assert.equal(first.question.options.every(row=>row.blockers.length===1),true);
  assert.equal(first.question.allowedCommands.includes('request-correction'),true);
  assert.equal(first.question.allowedCommands.includes('authorize-proofs'),false);
  assert.equal(first.messages.find(row=>row.conversation?.jobId===f.look.planningJobId).roomPassId,f.look.roomPassId);
  f.project.storyboardBoard.concepts[0].seed++;
  const changed=projectDirectorConversation(f);
  assert.equal(changed.state.proofs[0].current,false,'unchanged words cannot make old art current after its source seed changed');
  assert.deepEqual(changed.state.proofs[0].art,first.state.proofs[0].art,'the older image remains available unchanged');
});

test('the canonical read uses existing owners and requires no model call, message writer, or GPU admission',async()=>{
  const f=fixture(),seen=[];
  const snapshot=await readDirectorConversation(f.project,{
    messages:async(id)=>{seen.push(['messages',id]);return f.messages;},
    table:async(id)=>{seen.push(['table',id]);return {body:{stages:f.stages}};},
    stage:async(id,name,key)=>{seen.push(['stage',id,name,key]);return {body:{versions:f.artifacts.filter(row=>row.kind===(name==='film-notes'?'film.notes':'film.look'))}};},
    proofAuthorizations:async(id)=>{seen.push(['authorization',id]);return [];},
  });
  assert.equal(snapshot.question.binding.artifactId,f.look.id);
  assert.equal(seen.filter(row=>row[0]==='stage').length,2);
  assert.equal(seen.every(row=>row[1]===f.project.id),true);
});

test('a four-frame current pitch preserves all six historical proofs and marks only existing matching frames current',async()=>{
  const f=fixture({version:2}),content=structuredClone(f.look.content);
  content.pitches[0].keyFrames=content.pitches[0].keyFrames.slice(0,4);
  const current=artifact('film.look','look-3',content,'draft',3,{createdAt:'2026-10-14T01:01:00.000Z'});
  const versions=[...f.artifacts,current],stages=[f.stages[0],stage('film-look','film.look',[f.look,current])];
  const sourceBytes=JSON.stringify(f.project),originalArt=structuredClone(f.project.storyboardBoard.concepts.map(row=>row.art));
  const snapshot=await readDirectorConversation(f.project,{
    messages:async()=>f.messages,table:async()=>({body:{stages}}),
    stage:async(_id,name)=>({body:{versions:versions.filter(row=>row.kind===(name==='film-notes'?'film.notes':'film.look'))}}),
    proofAuthorizations:async()=>[],
  });
  assert.equal(snapshot.question.binding.artifactId,current.id);
  assert.equal(snapshot.state.proofs.length,6,'shortening a proposal never removes older proof images');
  assert.deepEqual(snapshot.state.proofs.map(row=>row.current),[true,true,true,true,false,false],
    'valid matching frames remain reusable; missing historical frame indices are not current');
  assert.deepEqual(snapshot.state.proofs.map(row=>row.art),originalArt,'all six recorded image references and source hashes remain exact');
  assert.equal(JSON.stringify(f.project),sourceBytes,'reading a shorter proposal preserves its project source bytes');
});

test('a pitch mention cannot create a preference and an explicit negative can revoke earlier positive guidance',()=>{
  for(const note of ["I don't want C — Mechanical Suspense.",'I do not prefer C — Mechanical Suspense.','Compare Mechanical Suspense with the other proposals.','Make the hall look like a photographic set; compare Mechanical Suspense.']) {
    const f=fixture();f.stages[1].keys[0].jobs[0].note=note;
    assert.equal(projectDirectorConversation(f).state.preference,null,note);
    if (/don't|do not/.test(note)) {
      f.stages[1].keys[0].jobs.push({...f.stages[1].keys[0].jobs[0],id:'earlier-guidance',note:'My preference is C — Mechanical Suspense.',createdAt:'2026-10-12T01:00:00.000Z'});
      assert.equal(projectDirectorConversation(f).state.preference,null,'the newer explicit refusal revokes that preference');
    }
  }
  const f=fixture();f.stages[1].keys[0].jobs[0].note='My current preference is C — Mechanical Suspense, but that is not acceptance.';
  assert.equal(projectDirectorConversation(f).state.preference.letter,'C');
  f.stages[1].keys[0].jobs.push({...f.stages[1].keys[0].jobs[0],id:'earlier-preference',note:'My preference is C — Mechanical Suspense.',createdAt:'2026-10-12T01:00:00.000Z'});
  const retained = [["I don't want C proofs or images; keep the same creative direction.",'C'],["I don't want A.",'C'],["I don't want a harsh glow.",'A']].map(([note,letter]) => {
    f.stages[1].keys[0].jobs[0].note=note;
    f.stages[1].keys[0].jobs[1].note=`My preference is ${letter}.`;
    f.stages[1].keys[0].jobs[1].id=`earlier-${letter}`;
    const preference=projectDirectorConversation(f).state.preference;
    return {letter:preference?.letter,jobId:preference?.jobId};
  });
  assert.deepEqual(retained,[{letter:'C',jobId:'earlier-C'},{letter:'C',jobId:'earlier-C'},{letter:'A',jobId:'earlier-A'}],
    'declining proofs and rejecting another pitch preserve C; an English article preserves A');
});

test('a recorded preference survives newer neutral corrections and aged chat, while a later preference reverses it without acceptance',()=>{
  const f=fixture({version:5}),currentJob=f.stages[1].keys[0].jobs[0];
  currentJob.note='Correct the mechanism-only insert in Mechanical Suspense; keep the existing source events.';
  const earlier={...currentJob,id:'older-positive-guidance',note:'My preference is C — Mechanical Suspense, not acceptance.',createdAt:'2026-10-12T01:00:00.000Z'};
  f.stages[1].keys[0].jobs.push(earlier);
  f.messages=Array.from({length:12},(_,at)=>({id:`aged-neutral-${at}`,ts:`2026-10-15T01:00:${String(at).padStart(2,'0')}.000Z`,role:at%2?'assistant':'user',shotId:null,shotLabel:null,text:`Discuss the light and the doorway detail ${at}.`}));
  const before=structuredClone(f),snapshot=projectDirectorConversation(f);
  assert.equal(snapshot.state.preference?.letter,'C','current neutral correction and the last eight turns cannot erase a recorded creative preference');
  assert.equal(snapshot.state.preference?.jobId,earlier.id,'the preference names its actual older source');
  assert.equal(snapshot.question.binding.artifactId,f.look.id,'preference still reviews the latest version');
  assert.equal(f.look.content.chosen,null,'preference never accepts a direction');
  assert.deepEqual(f,before,'reading preference leaves all sources unchanged');
  currentJob.note='I now prefer B, not C. Keep the same source events.';
  const reversed=projectDirectorConversation(f);
  assert.equal(reversed.state.preference?.letter,'B','a newer positive choice of preference supersedes the older one');
  assert.equal(reversed.state.preference?.jobId,currentJob.id);
  assert.equal(reversed.question.status,'draft');assert.equal(f.look.content.chosen,null);
});

test('active planning and authorized proof activity use stable grounded milestones; reuse never claims a new Planner call',()=>{
  const f=fixture(),job=f.stages[1].keys[0].jobs[0];job.status='queued';job.artifactId=null;
  const queued=projectDirectorConversation(f),activeId=`director-planning:${job.id}`;
  assert.match(queued.messages.find(row=>row.id===activeId).text,/queued/);assert.equal(queued.question,null);
  job.status='running';const running=projectDirectorConversation(f);
  assert.match(running.messages.find(row=>row.id===activeId).text,/developing three Film directions/);
  job.status='done';job.artifactId=f.look.id;job.linkedExisting=true;
  assert.match(projectDirectorConversation(f).messages.find(row=>row.id===activeId).text,/reused recorded[\s\S]*no new planning work ran/);
  const authorization={authorizationId:'authorized-set',status:'running',maxNewRuns:18,usedRuns:1,completedImages:6,reusedImages:6,createdAt:ts,updatedAt:ts,activeRunIds:['exact-child-run'],letters:['A','B','C']};
  const proof=projectDirectorConversation({...f,authorizations:[authorization]}).messages.find(row=>row.id==='director-proof-authorization:authorized-set');
  assert.match(proof.text,/1 of 18 new-image budget committed/);assert.match(proof.text,/6 existing images reused/);assert.equal(proof.conversation.jobId,'exact-child-run');
  const cancelled=projectDirectorConversation({...f,authorizations:[{...authorization,status:'cancelled'}]}).messages.find(row=>row.id===proof.id);
  assert.match(cancelled.text,/No further images will be admitted/);
});

test('typed choice is bound to the displayed current question; a change clause requests correction instead of accepting',()=>{
  const f=fixture(),snapshot=projectDirectorConversation(f),id=snapshot.question.binding.messageId;
  assert.equal(typedDirectorPlanningCommand("Let's use C.",snapshot,id).kind,'choose-pitch');
  const correction=typedDirectorPlanningCommand('I like B, but make the control interaction stronger.',snapshot,id);
  assert.equal(correction.kind,'request-correction');assert.equal(correction.note,'I like B, but make the control interaction stronger.');
  assert.throws(()=>typedDirectorPlanningCommand('use C',snapshot),error=>error.status===409);
  assert.throws(()=>typedDirectorPlanningCommand('use C',snapshot,'older-question'),error=>error.status===409);
  assert.equal(typedDirectorPlanningCommand('I am curious about C',snapshot,id),null,'preference/advice is not a decision');
  assert.throws(()=>parseDirectorConversationCommand({kind:'choose-pitch',binding:snapshot.question.binding,choice:'C',note:'but change it'}),error=>error.status===400);
});

test('typed proof authorization requires exact question, explicit letters and a bounded numeric new-image budget',()=>{
  const f=fixture(),snapshot=projectDirectorConversation(f),id=snapshot.question.binding.messageId;
  const command=typedDirectorPlanningCommand('Authorize A, B and C concept proofs, with at most 18 new images.',snapshot,id);
  assert.deepEqual(command,{kind:'authorize-proofs',binding:snapshot.question.binding,letters:['A','B','C'],maxNewRuns:18});
  assert.equal(typedDirectorPlanningCommand('Please generate A and B proofs, up to 6 new images.',snapshot,id).maxNewRuns,6);
  for(const text of ['Yes, develop the visuals.','Authorize A, B and C concept proofs.','Do not authorize A, B and C concept proofs, with at most 18 new images.']) assert.equal(typedDirectorPlanningCommand(text,snapshot,id),null,text);
  assert.throws(()=>typedDirectorPlanningCommand('Authorize A, B and C concept proofs, with at most 25 new images.',snapshot,id),error=>error.status===400);
  assert.throws(()=>typedDirectorPlanningCommand('Authorize A and A concept proofs, with at most 18 new images.',snapshot,id),error=>error.status===400);
  assert.throws(()=>typedDirectorPlanningCommand('Authorize A, B and C concept proofs, with at most 18 new images.',snapshot,'old-question'),error=>error.status===409);
});

test('stale, wrong-project and blocked decisions actually refuse before the existing acceptance owner is reached',async()=>{
  const f=fixture(),snapshot=projectDirectorConversation(f),command={kind:'choose-pitch',binding:snapshot.question.binding,choice:'C'};
  let calls=0;
  const accept=async()=>{calls++;return {body:{}};};
  const result=await executeDirectorPlanningCommand(f.project.id,snapshot,command,{accept});assert.equal(calls,1);assert.match(result.text,/Pitch C is accepted/);
  const changed=fixture({version:2}),current=projectDirectorConversation({...changed,artifacts:[...f.artifacts,...changed.artifacts]});
  await assert.rejects(executeDirectorPlanningCommand(f.project.id,current,command,{accept}),error=>error.status===409);
  await assert.rejects(executeDirectorPlanningCommand('another-project',snapshot,command,{accept}),error=>error.status===409);
  const blocked=projectDirectorConversation(fixture({blocked:true}));
  await assert.rejects(executeDirectorPlanningCommand(f.project.id,blocked,{...command,binding:blocked.question.binding},{accept}),error=>error.status===409&&error.message.includes('invalid character identity'));
  assert.equal(calls,1,'the rejected cases never reach the writer; removing the guard makes this regression fail');
});

/*
 * THE ACCEPT REPLY SAYS WHAT THE ACCEPTANCE WROTE, OR THAT ITS BOARD WRITE WAS REFUSED (wave 2 PT5). It named the stage
 * and version only and never read `projection`, so a style whose board write was refused read as a clean accept; and
 * after "Choose A" it named the draft's version while the choice recorded a new one.
 */
test('an accept reply says what the acceptance wrote, a refused board write with its retry, and the version the accept recorded',async()=>{
  const f=designFixture(),snapshot=projectDirectorConversation(f),binding=snapshot.question.binding;
  const REFUSAL="Confirm replacing this artist board's style contract and sketch settings; its drawings will become stale.";
  const reply=async(projection,continueTextPlanning)=>(await executeDirectorPlanningCommand(f.project.id,snapshot,{kind:'accept-planning',binding,...(continueTextPlanning?{continueTextPlanning:true}:{})},{
    accept:async()=>({body:{artifact:{...f.style,status:'accepted'},stale:false,projection}}),table:async()=>({body:{stages:[]}}),correct:async()=>assert.fail('nothing queues here')})).text;
  const refused=await reply({status:'failed',error:REFUSAL,refusal:REFUSAL},false);
  assert.match(refused,/^Film style lock version 2 is accepted through the existing artist gate\. It was not written onto the board: Confirm replacing this artist board's style contract and sketch settings; its drawings will become stale\. To try the write once more, press “Write onto the board again” on Film style lock under Director planning\./);
  const held=await reply({status:'failed',error:'ENOENT: /home/someone/secret',refusal:'The board write could not be completed.'},true);
  assert.match(held,/It was not written onto the board: The board write could not be completed\. To try the write once more, press “Write onto the board again” on Film style lock under Director planning\. Text planning is waiting:/);
  assert.doesNotMatch(held,/ENOENT|secret/,'an internal failure\'s text never reaches the reply');
  const wrote=await reply({status:'done',writes:["Created the film's board.","Wrote this style onto the board: its rules, and sketches in graphite by the quick sketch engine at drawn detail."]},false);
  assert.match(wrote,/is accepted through the existing artist gate\. Created the film's board\. Wrote this style onto the board: its rules/);
  assert.equal(await reply({status:'done'},false),`Film style lock version 2 is accepted through the existing artist gate. ${snapshot.question.nextStep}`,'a projection that says nothing reads as before');
  /* Choose A: the reply names the version the choice recorded, not the draft's. */
  const look=fixture(),lookSnapshot=projectDirectorConversation(look);
  const chosen=await executeDirectorPlanningCommand(look.project.id,lookSnapshot,{kind:'choose-pitch',binding:lookSnapshot.question.binding,choice:'A',continueTextPlanning:true},{
    accept:async()=>({body:{artifact:{...look.look,id:'look-chosen',version:2,status:'accepted'},stale:false,projection:{status:'none'}}}),table:async()=>({body:{stages:[]}}),correct:async()=>assert.fail('nothing queues here')});
  assert.equal(lookSnapshot.question.binding.artifactVersion,1);
  assert.match(chosen.text,/ version 2 is accepted through the existing artist gate\./);
});

/*
 * EVERY DIRECTOR CORRECTION REVISES ITS BOUND VERSION (wave 2 corr-1, 2026-11-24). The panel's "Ask the Director" and
 * "Request this correction" send no base, as the evaluation's P7 and P8 did (log.jsonl lines 103 and 105): those passes
 * read the guidance and never the version they corrected. This test pinned that no-base call until corr-1.
 */
test('a correction with no base, as the panel sends it, revises the version it is bound to and never accepts',async()=>{
  const f=fixture({blocked:true}),snapshot=projectDirectorConversation(f),note='Keep C, but correct the identity and strengthen the control interaction.',seen=[];
  const result=await executeDirectorPlanningCommand(f.project.id,snapshot,{kind:'request-correction',binding:snapshot.question.binding,note},{
    accept:async()=>assert.fail('a correction must not accept'),correct:async(...args)=>{seen.push(args);return {status:202,body:{planningJobId:'requested-job'}};},
  });
  assert.deepEqual(seen,[[f.project.id,'film-look',{key:'',note,fresh:true,baseArtifactId:snapshot.question.binding.artifactId}]]);
  assert.match(result.text,new RegExp(`revises version ${snapshot.question.binding.artifactVersion}, which it reads whole`));
  assert.match(result.text,/nothing was accepted/);
});

/* A typed "Fix …" on a blocking or a shot list, the evaluation's P7 and P8 stages: the base reaches the planning owner. */
test('a typed correction of a blocking or a shot list forwards the bound version as its base',async()=>{
  for (const [name,kind] of [['film-blocking','film.blocking'],['film-shots','film.shots']]) {
    const f=fixture(), draft=artifact(kind,`${name}-v2`,{version:2,scenes:[]},'draft',2,{key:'scene-1'});
    const snapshot=projectDirectorConversation({...f,stages:[f.stages[0],stage(name,kind,[draft])],artifacts:[f.notes,draft]});
    assert.equal(snapshot.question.binding.stage,name);
    const typed=typedDirectorPlanningCommand('Fix the exits in each place and keep every set-up.',snapshot,snapshot.question.binding.messageId);
    assert.deepEqual(typed,{kind:'request-correction',binding:snapshot.question.binding,note:'Fix the exits in each place and keep every set-up.'},'the parser names no base; the default is applied at execution');
    const seen=[];
    await executeDirectorPlanningCommand(f.project.id,snapshot,typed,{accept:async()=>assert.fail('no accept'),correct:async(...args)=>{seen.push(args);return {status:202,body:{planningJobId:'j'}};}});
    assert.deepEqual(seen,[[f.project.id,name,{key:'scene-1',note:typed.note,fresh:true,baseArtifactId:draft.id}]],`${name}: the bound version is the base`);
  }
});

/* A Fix kept until its picture is listed (wave 2 corr-9; the evaluation's F10) is said as kept, never as refused or started. */
test('a correction the planning owner keeps until its picture is listed gets the not-started reply, and no error',async()=>{
  const f=fixture({blocked:true}),snapshot=projectDirectorConversation(f),binding=snapshot.question.binding;
  const waiting={for:'listing',placeId:'lake-jetty',placeName:'Lake Jetty',placeNames:['Lake Jetty'],words:"Listing what Lake Jetty's picture shows…"};
  const result=await executeDirectorPlanningCommand(f.project.id,snapshot,{kind:'request-correction',binding,note:'Fix the furniture.'},
    {accept:async()=>assert.fail('no accept'),correct:async()=>({status:202,body:{planningJobId:null,waiting}})});
  assert.equal(result.text,"Not started yet: Lake Jetty's picture is being listed first; the picture reader waits while the GPU is busy. Your fix is saved and starts by itself once the listing lands. Nothing was accepted.");
  assert.deepEqual(result.operation,{planningJobId:null,waiting});
  const readings=await executeDirectorPlanningCommand(f.project.id,snapshot,{kind:'request-correction',binding,note:'Fix the exits.'},
    {accept:async()=>assert.fail('no accept'),correct:async()=>({status:202,body:{planningJobId:null,waiting:{for:'readings',placeId:'hall',placeName:'Hall',placeNames:['Hall','Lake Jetty'],words:'Reading…'}}})});
  assert.match(readings.text,/^Not started yet: the pictures of Hall and Lake Jetty are being read first; .* Your fix is saved and starts by itself once the readings land\. Nothing was accepted\.$/);
});

/* The card's two scene-timing presses restructure the timing, so they send an explicit "revise nothing" (critic conflict 13). */
test('a scene-timing press that sends no base on purpose queues without one, and a stage that cannot revise gets none',async()=>{
  const f=fixture({blocked:true}),snapshot=projectDirectorConversation(f),binding=snapshot.question.binding,seen=[];
  const correct=async(...args)=>{seen.push(args);return {status:202,body:{planningJobId:'j'}};};
  const parsed=parseDirectorConversationCommand({kind:'request-correction',binding,note:'Set up the scenes first.',baseArtifactId:null});
  assert.deepEqual(parsed,{kind:'request-correction',binding,note:'Set up the scenes first.',baseArtifactId:null});
  const result=await executeDirectorPlanningCommand(f.project.id,snapshot,parsed,{accept:async()=>assert.fail('no accept'),correct});
  assert.deepEqual(seen,[[f.project.id,'film-look',{key:'',note:'Set up the scenes first.',fresh:true}]],'no base reaches the planning owner');
  assert.match(result.text,/The current proposal remains available; nothing was accepted\./);
  /* A pass outside the stage kit binds no revision prompt: it takes the change as guidance alone, never a base it would refuse. */
  const plain='correction-plain-director', off=registerPlanningPass(plain,{kind:plain,passVersion:'correction-plain-director@1',order:4,inputs:async()=>({}),run:async()=>({content:{version:1}})});
  try {
    const plainBinding={...binding,stage:plain,messageId:`director-question:${plain}`};
    const plainSnapshot={...snapshot,question:{...snapshot.question,binding:plainBinding,allowedCommands:['request-correction']}};
    seen.length=0;
    await executeDirectorPlanningCommand(f.project.id,plainSnapshot,{kind:'request-correction',binding:plainBinding,note:'Change it.'},{accept:async()=>assert.fail('no accept'),correct});
    assert.deepEqual(seen,[[f.project.id,plain,{key:'',note:'Change it.',fresh:true}]]);
  } finally { off(); }
});

/* Four Seasons take 2, 2026-11-19: the Fix press's note could not carry a place or a shot list, so each fix rewrote from scratch. */
test('a correction that names the version it revises sends that exact version as the planning base, and only the question\'s own version',async()=>{
  const f=fixture({blocked:true}),snapshot=projectDirectorConversation(f),binding=snapshot.question.binding,note='Correct the version being revised.',seen=[];
  const correct=async(...args)=>{seen.push(args);return {status:202,body:{planningJobId:'requested-job'}};};
  const parsed=parseDirectorConversationCommand({kind:'request-correction',binding,note,baseArtifactId:binding.artifactId});
  assert.deepEqual(parsed,{kind:'request-correction',binding,note,baseArtifactId:binding.artifactId});
  assert.deepEqual(parseDirectorConversationCommand({kind:'request-correction',binding,note}),{kind:'request-correction',binding,note},'a typed correction names no base');
  assert.throws(()=>parseDirectorConversationCommand({kind:'request-correction',binding,note,baseArtifactId:7}),error=>error.status===400);
  const result=await executeDirectorPlanningCommand(f.project.id,snapshot,parsed,{accept:async()=>assert.fail('a correction must not accept'),correct});
  assert.deepEqual(seen,[[f.project.id,'film-look',{key:'',note,fresh:true,baseArtifactId:binding.artifactId}]]);
  assert.match(result.text,new RegExp(`revises version ${binding.artifactVersion}, which it reads whole`));
  assert.match(result.text,/nothing was accepted/);
  /* A base other than the version the question shows is refused before the planning owner is reached. */
  await assert.rejects(executeDirectorPlanningCommand(f.project.id,snapshot,{...parsed,baseArtifactId:f.notes.id},{correct}),error=>error.status===409&&/revises the version its question shows/.test(error.message));
  assert.equal(seen.length,1,'the refused base never reaches the planning owner; removing the guard makes this regression fail');
});

test('an accepted Notes version with no pitches asks for an explicit visual budget without accepting anything again',()=>{
  const f=fixture(),snapshot=projectDirectorConversation({...f,stages:[f.stages[0]],artifacts:[f.notes]});
  assert.equal(snapshot.question.status,'accepted');assert.deepEqual(snapshot.question.binding,directorArtifactBinding(f.project.id,'film-notes',f.notes));
  assert.equal(snapshot.question.allowedCommands.includes('authorize-proofs'),true);
  assert.equal(snapshot.question.allowedCommands.includes('accept-notes'),false);
});

test('readProgram consumes the same Film planning table as the UI, so accepted Notes advance chat to Look',async()=>{
  const f=fixture();f.stages[0].keys[0]={...f.stages[0].keys[0],acceptedId:f.notes.id,stale:false,inputsError:null};
  f.stages[1].keys[0]={...f.stages[1].keys[0],acceptedId:null,stale:false,inputsError:null,status:'draft'};
  const program=await readProgram(f.project,{listCharacters:async()=>[],staleSketchPanelIds:async()=>[],planningTable:async()=>({body:{stages:f.stages}}),planningBuild:async()=>({outcome:'no-board'})});
  assert.equal(program.current.id,'style');assert.match(program.current.say.join(' '),/draft/i);
  assert.doesNotMatch(program.current.say.join(' '),/Reading the current Film planning/);
});

test('existing ledger request identity replays the saved outcome and refuses a second or changed action',async()=>{
  const input={text:'use C',command:{kind:'choose-pitch',choice:'C'}};
  const first=beginDirectorRequest('request-project','request-once',input);assert.equal(first.claimed,true);
  const duplicate=beginDirectorRequest('request-project','request-once',input);assert.equal(duplicate.claimed,false);assert.equal(duplicate.record.state,'pending');
  const user=await appendDirectorMessage('request-project',{role:'user',shotId:null,shotLabel:null,text:'use C'},undefined,{id:`${first.id}:user`});
  await appendDirectorMessage('request-project',{role:'user',shotId:null,shotLabel:null,text:'use C'},undefined,{id:user.id});
  const response={userMessage:user,operation:'accepted'};finishDirectorRequest(first.id,'request-project',first.record,response,200);
  const replay=beginDirectorRequest('request-project','request-once',input);assert.equal(replay.claimed,false);assert.deepEqual(replay.record.response,response);
  assert.equal(beginDirectorRequest('request-project','request-once',{command:{choice:'C',kind:'choose-pitch'},text:'use C'}).claimed,false,'JSON property order does not create a different instruction');
  assert.throws(()=>beginDirectorRequest('request-project','request-once',{...input,text:'use B'}),/different conversation turn/);
  assert.equal((await readDirectorMessages('request-project')).length,1,'one artist turn after a retry');
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM director_ledger WHERE id = ?").get(first.id).n,1);
});

test('new advisor turns carry current provenance while old stored turns remain historical without being rewritten',async()=>{
  const f=fixture();
  const current=await appendDirectorMessage(f.project.id,{role:'assistant',shotId:null,shotLabel:null,text:'Current grounded advice.'});
  assert.deepEqual(current.conversation,{kind:'reply',source:'advisor'});
  const historical=structuredClone(f.messages[0]);
  const snapshot=projectDirectorConversation({...f,messages:[historical,current]});
  assert.equal(snapshot.messages.find(row=>row.id===current.id).conversation.historical,undefined);
  assert.equal(snapshot.messages.find(row=>row.id===historical.id).conversation.historical,true);
  assert.equal(historical.conversation,undefined,'the historical source row is preserved exactly');
});


function editedPitchFixture(indices = [1, 2, 5]) {
  const f = fixture({ version: 5 }), original = structuredClone(f.look.content);
  original.pitches[2].keyFrames = Array.from({ length: 6 }, (_, index) => ({
    ...original.pitches[2].keyFrames[0], title: `Fixture C${index + 1}`, words: `The mechanism moves beside plate ${index + 1}.`,
  }));
  const base = { ...f.look, content: original, contentSha: planningSha(original) };
  f.project.storyboardBoard.concepts = original.pitches[2].keyFrames.map((_, index) => {
    const blocks = filmPitchProofBlocks(original.pitches[2], index);
    const concept = { ...f.project.storyboardBoard.concepts[index], ...blocks, pitchLetter: 'C' };
    return { ...concept, art: { ...concept.art, sourceSha256: storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(f.project.id, concept)) } };
  });
  const content = structuredClone(original);
  for (const index of indices) content.pitches[2].keyFrames[index].words = `  The revised mechanism moves beside plate ${index + 1}.  `;
  const edited = artifact('film.look', 'edited-look-6', content, 'draft', 6, {
    origin: 'artist-edit', model: null, roomPassId: null, planningJobId: null, createdAt: '2026-10-14T01:02:00.000Z',
    metrics: { editedFrom: base.id, editedFromContentSha: base.contentSha, editedFromVersion: base.version, editMode: 'draft' },
  });
  return { ...f, base, edited, artifacts: [f.notes, base, edited], stages: [f.stages[0], stage('film-look', 'film.look', [base])] };
}

test('an exact words-only draft edit appears in the canonical conversation with its instructions, matching proof refs and an unapproved bounded proposal', () => {
  const f = editedPitchFixture(), before = structuredClone(f), first = projectDirectorConversation(f);
  const edit = first.messages.find(row => row.id === `director-draft-edit:${f.edited.id}:${f.edited.contentSha}`);
  assert.ok(edit, 'the actual draft artifact has its own visible system milestone, without an Advisor answer');
  assert.deepEqual(projectDirectorConversation(f), first, 'reconnect derives the same message and binding without writing');
  assert.deepEqual(f, before, 'projection preserves every planning version and proof image');
  assert.equal(edit.conversation.kind, 'milestone'); assert.equal(edit.conversation.source, 'system');
  assert.equal(edit.conversation.historical, false); assert.equal(edit.conversation.artifactId, f.edited.id);
  assert.equal(edit.roomPassId, undefined, 'an artist edit has no fabricated Planner call');
  for (const index of [1, 2, 5]) assert.ok(edit.text.includes(f.edited.content.pitches[2].keyFrames[index].words), `exact C${index + 1} words are shown`);
  assert.deepEqual(edit.conversation.proofs.map(row => row.frameIndex), [0, 3, 4], 'only source-qualified unchanged C1/C4/C5 refs are offered for reuse');
  assert.match(edit.text, /up to 3 new/); assert.match(edit.text, /not authorized/); assert.match(edit.text, /queued zero/);
  assert.match(edit.text, /identity, wardrobe, geography/);
  assert.equal(first.question.binding.artifactId, f.edited.id); assert.equal(first.question.status, 'draft');
  assert.equal(first.question.allowedCommands.includes('authorize-proofs'), true);
  assert.equal(first.state.proofAuthorizations.length, 0, 'a proposed number is not a grant');
  assert.equal(first.state.proofs.length, 6, 'all six original images remain readable');
  assert.deepEqual(first.state.proofs.map(row => row.current), [true, false, false, true, true, false]);
});

test('draft edit presentation follows actual provenance, change count and proof qualification while earlier instructions remain history', () => {
  const f = editedPitchFixture([2]);
  const snapshot = projectDirectorConversation(f), edit = snapshot.messages.find(row => row.id.startsWith('director-draft-edit:'));
  assert.ok(edit); assert.match(edit.text, /up to 1 new/); assert.equal(edit.conversation.proofs.length, 5);
  f.project.storyboardBoard.concepts[0].seed++;
  const staleProof = projectDirectorConversation(f).messages.find(row => row.id === edit.id);
  assert.equal(staleProof.conversation.proofs.length, 4, 'an old image with a changed intent hash is never offered as qualified reuse');
  for (const override of [{ editedFrom: 'missing-base' }, { editedFromContentSha: 'f'.repeat(64) }, { editedFromVersion: 4 }]) {
    const bad = { ...f.edited, metrics: { ...f.edited.metrics, ...override } };
    assert.equal(projectDirectorConversation({ ...f, artifacts: [f.notes, f.base, bad] }).messages.some(row => row.id.startsWith('director-draft-edit:')), false);
  }
  const changedOtherFields = structuredClone(f.edited); changedOtherFields.content.pitches[0].idea += ' A changed idea.';
  changedOtherFields.contentSha = planningSha(changedOtherFields.content);
  assert.equal(projectDirectorConversation({ ...f, artifacts: [f.notes, f.base, changedOtherFields] }).messages.some(row => row.id.startsWith('director-draft-edit:')), false,
    'the narrow message never misrepresents a broader edit as words-only');
  const newer = artifact('film.look', 'later-look-7', structuredClone(f.edited.content), 'draft', 7, { createdAt: '2026-10-14T01:03:00.000Z' });
  const later = projectDirectorConversation({ ...f, artifacts: [...f.artifacts, newer] });
  const history = later.messages.find(row => row.id === edit.id);
  assert.ok(history); assert.equal(history.conversation.historical, true);
  assert.ok(history.text.includes(f.edited.content.pitches[2].keyFrames[2].words));
  assert.equal(later.question.binding.artifactId, newer.id);
});

function completedEditedPitchFixture() {
  const f = editedPitchFixture();
  for (const frameIndex of [1, 2, 5]) {
    const original = f.project.storyboardBoard.concepts.find(row => row.pitchFrameIndex === frameIndex);
    const runId = `replacement-run-${frameIndex}`, concept = {
      ...original, ...filmPitchProofBlocks(f.edited.content.pitches[2], frameIndex), id: `replacement-concept-${frameIndex}`,
      seed: 100 + frameIndex, artRunId: runId, lastRunId: runId,
    };
    concept.art = { ...original.art, runId, ref: { ...original.art.ref, filename: `replacement-${frameIndex}.png` },
      sourceSha256: storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(f.project.id, concept)) };
    f.project.storyboardBoard.concepts.push(concept);
  }
  return f;
}

test('a recorded same-draft proof grant suppresses the old budget proposal without accepting v6 or discarding earlier images', () => {
  const f = completedEditedPitchFixture(), before = structuredClone(f);
  const grant = { authorizationId: 'completed-C-grant', artifactId: f.edited.id, letters: ['C'], status: 'completed',
    maxNewRuns: 3, usedRuns: 3, completedImages: 6, reusedImages: 3, createdAt: ts, updatedAt: ts };
  for (const status of ['completed', 'running', 'cancelled']) {
    const snapshot = projectDirectorConversation({ ...f, authorizations: [{ ...grant, status }] });
    const edit = snapshot.messages.find(row => row.id === `director-draft-edit:${f.edited.id}:${f.edited.contentSha}`);
    assert.ok(edit); assert.doesNotMatch(edit.text, /Would you authorize|Proposed limit|up to 3 new/,
      `a recorded ${status} grant must not be presented as an unasked-for budget`);
    assert.equal(snapshot.question.binding.artifactId, f.edited.id); assert.equal(snapshot.question.status, 'draft');
    assert.equal(snapshot.state.artifacts.find(row => row.id === f.edited.id).content.chosen, null);
    assert.equal(snapshot.state.proofs.filter(row => row.letter === 'C' && row.status === 'completed' && row.current).length, 6);
    assert.equal(snapshot.state.proofs.filter(row => row.letter === 'C' && row.status === 'completed' && !row.current).length, 3);
    assert.equal(snapshot.state.proofs.length, 9); assert.equal(snapshot.state.proofAuthorizations.length, 1);
  }
  for (const authorization of [null, { ...grant, artifactId: f.base.id }, { ...grant, letters: ['A'] }]) {
    const snapshot = projectDirectorConversation({ ...f, authorizations: authorization ? [authorization] : [] });
    const edit = snapshot.messages.find(row => row.id.startsWith('director-draft-edit:'));
    assert.match(edit.text, /up to 3 new/); assert.match(edit.text, /Would you authorize/,
      'only a grant for this exact draft covering its edited letters can suppress the proposal');
  }
  assert.deepEqual(f, before, 'reading a completed grant never mutates acceptance, source instructions or old proofs');
});

test('ready proof messages count current completed results and distinguish preserved earlier results', () => {
  const f = completedEditedPitchFixture(), before = structuredClone(f);
  const check = expected => {
    const snapshot = projectDirectorConversation(f), group = snapshot.messages.find(row => row.id.startsWith('director-proofs:C:'));
    assert.ok(group); assert.equal(group.conversation.proofs.length, expected + 3);
    assert.equal(Number(group.text.match(/^(\d+) current\b/)?.[1]), expected, 'ready is the current source-qualified count');
    assert.equal(Number(group.text.match(/\b(\d+) earlier concept proofs\b/)?.[1]), 3, 'older images are explicitly preserved history');
    assert.equal(group.conversation.proofs.filter(row => row.current && row.status === 'completed').length, expected);
  };
  check(6); assert.deepEqual(f, before);
  f.project.storyboardBoard.concepts.pop();
  check(5);
});


function selectedAssetReading() {
 return {binding:{projectId:'conversation-project',lookArtifactId:'look-6',styleArtifactId:'style-v2'},phaseId:'actual-selected-phase',cards:['Kael','Vire'].map((name,index)=>({cardId:`card-${index}`,cardSha:'c'.repeat(64),kind:'character',name,
  role:index?'A wanderer':'A light-being',description:'Recorded source',picture:'Recorded picture',officialId:`official-${index}`,selectedConceptId:`selected-${index}`,reviewed:true,castLinked:false,sourceArtifactSha256:'d'.repeat(64),candidates:[]})),
  castNeeds:[{index:0,needs:'Kael: a light-being',why:'The source names him.',embodiment:'light-being'},{index:1,needs:'Vire: a human wanderer',why:'The source names him.',embodiment:'human'}],authorizations:[],carryForwardArtifactId:null,error:null};
}
test('selected asset images retain their decisions and expose the exact role/form handoff without inventing an artifact question',()=>{
 const f=designFixture();f.style.status='accepted';f.style.stale=true;f.look.stale=true;f.artifacts=[f.notes,f.look,f.style];
 const assets=selectedAssetReading(),before=structuredClone({f,assets}),snapshot=projectDirectorConversation({...f,assets});
 assert.equal(snapshot.question,null,'asset review is distinct from accepting another planning artifact');
 assert.match(snapshot.state.assets.nextStep,/selected images.*saved/i);
 assert.match(snapshot.state.assets.nextStep,/Kael.*Vire/);
 assert.match(snapshot.state.assets.nextStep,/stale.*casting inputs/i);
 assert.match(snapshot.state.assets.nextStep,/form.*role|role.*form/i);
 assert.match(snapshot.state.assets.nextStep,/unaccepted cast draft/i);
 assert.doesNotMatch(snapshot.state.assets.nextStep,/choose.*(?:A|B|C)|render|generate/i);
 assert.ok(snapshot.summary.includes(snapshot.state.assets.nextStep));
 assert.ok(snapshot.messages.some(row=>row.conversation?.kind==='milestone'&&row.text===snapshot.state.assets.nextStep));
 const linked={...assets,cards:assets.cards.map(row=>({...row,castLinked:true}))};
 assert.match(projectDirectorConversation({...f,assets:linked}).state.assets.nextStep,/prepare.*unaccepted cast draft/i);
 const blocked=projectDirectorConversation({...f,assets:{...assets,error:'The selected image source changed.'}});
 assert.match(blocked.state.assets.nextStep,/selected image source changed/);
 assert.doesNotMatch(blocked.state.assets.nextStep,/prepare.*draft/i);
 assert.equal(snapshot.state.artifacts.find(row=>row.id===f.look.id).stale,true);
 assert.equal(snapshot.state.artifacts.find(row=>row.id===f.style.id).stale,true);
 assert.deepEqual({f,assets},before,'GET projection cannot save a form, role, artifact or artist decision');
});
test('a provenance-checked cast-only draft explains identity links and typed choice continues the existing text path',()=>{
 const f=fixture(),baseContent=structuredClone(f.look.content);baseContent.chosen='A';
 baseContent.pitches[0].cast=[{needs:'Kael: a light-being',why:'The source names him.'},{needs:'Vire: a human wanderer',why:'The source names him.'}];
 baseContent.pitches[0].keyFrames=baseContent.pitches[0].keyFrames.map(row=>({...row,presence:'anonymous',characterId:null}));
 const base={...f.look,id:'accepted-creative-direction',status:'accepted',content:baseContent,contentSha:planningSha(baseContent),stale:true};
 const content=structuredClone(baseContent);content.chosen=null;content.pitches[0].cast=[{characterId:'official-0',form:'a shifting light form',why:baseContent.pitches[0].cast[0].why},{characterId:'official-1',form:'a gaunt figure',why:baseContent.pitches[0].cast[1].why}];
 const current=artifact('film.look','identity-link-draft',content,'draft',2,{origin:'artist-edit',metrics:{editMode:'draft',editedFrom:base.id,editedFromContentSha:base.contentSha,editedFromVersion:base.version,assetPhaseId:'actual-selected-phase',
  castLinks:[{cardId:'card-0',officialId:'official-0',needIndex:0},{cardId:'card-1',officialId:'official-1',needIndex:1}]}});
 const assets={...selectedAssetReading(),binding:{...selectedAssetReading().binding,lookArtifactId:base.id,lookContentSha:base.contentSha,lookInputsSha:base.inputsSha},carryForwardArtifactId:current.id,cards:selectedAssetReading().cards.map(row=>({...row,castLinked:true}))};
 const input={...f,artifacts:[f.notes,base,current],stages:[f.stages[0],stage('film-look','film.look',[base,current])],assets};
 const snapshot=projectDirectorConversation(input),question=snapshot.question;
 assert.equal(question.binding.artifactId,current.id);
 assert.match(question.title,/identity|cast/i);
 assert.ok(question.reviewSummary.some(row=>row.value.includes('Kael')&&row.value.includes('a shifting light form')));
 assert.ok(question.reviewSummary.some(row=>row.value.includes('Vire')&&row.value.includes('a gaunt figure')));
 assert.equal(question.reviewSummary.some(row=>/official-[01]/.test(row.value)),false,'artist-facing identity review uses actual card names');
 assert.equal(snapshot.state.artifacts.find(row=>row.id===current.id).content.pitches[0].cast[0].characterId,'official-0','exact IDs remain in the recorded proposal');
 assert.match(question.nextStep,/creative.*unchanged|unchanged.*creative/i);
 assert.deepEqual(typedDirectorPlanningCommand('Use A.',snapshot,question.binding.messageId),{kind:'choose-pitch',binding:question.binding,choice:'A',continueTextPlanning:true});
 assert.equal(current.status,'draft');assert.equal(current.content.chosen,null);assert.deepEqual(base.content,baseContent);
 const invalid={...current,metrics:{...current.metrics,editedFromContentSha:'f'.repeat(64)}};
 const untrusted=projectDirectorConversation({...input,artifacts:[f.notes,base,invalid]});
 assert.equal(untrusted.question.reviewSummary?.some(row=>row.value.includes('official-0')),undefined,'bad provenance cannot claim identity-only review');
 const altered=structuredClone(content);altered.pitches[0].idea+=' A different creative direction.';
 const creativeChange=projectDirectorConversation({...input,artifacts:[f.notes,base,{...current,content:altered,contentSha:planningSha(altered)}]});
 assert.equal(creativeChange.question.reviewSummary,undefined,'a real creative change cannot be described as identity links only');
 const chosenContent={...structuredClone(content),chosen:'A'},accepted=artifact('film.look','accepted-linked-direction',chosenContent,'accepted',3,{origin:'artist-edit',inputs:current.inputs,inputsSha:current.inputsSha,
  metrics:{...current.metrics,chosenFrom:current.id,choice:'A'}});
 const oldError='Review and accept this exact Film direction and style before developing its assets.';
 const completedInput={...input,artifacts:[f.notes,{...base,status:'superseded'},{...current,status:'rejected'},accepted],
  assets:{...assets,binding:{...assets.binding,sourceSha:directorStorySourceSha(f.project)},error:oldError}};
 const completed=projectDirectorConversation(completedInput);
 assert.deepEqual(completed.state.assets.completedHandoff,{artifactId:accepted.id,version:accepted.version});
 assert.equal(completed.state.assets.error,oldError,'the old phase refusal remains an unchanged historical record');
 assert.match(completed.state.assets.nextStep,/style/i);assert.doesNotMatch(completed.state.assets.nextStep,/blocked|confirm.*role|prepare.*draft/i);
 const currentStyle=artifact('film.design.style','fresh-accepted-style',filmStyleFixture(),'accepted',4);
 const progressed=projectDirectorConversation({...completedInput,artifacts:[...completedInput.artifacts,currentStyle]});
 assert.deepEqual(progressed.state.assets.completedHandoff,completed.state.assets.completedHandoff);
 assert.equal(progressed.state.assets.nextStep,undefined,'once the current Style is accepted, the actual next planning question owns the composer');
 // Later explicit edits may amend location coverage and refresh source inputs
 // without copying the completed asset phase's historical cast-link metrics.
 const amendedContent=structuredClone(chosenContent);amendedContent.pitches[0].places.push({...amendedContent.pitches[0].places[0],id:'the-revealed-chamber',name:'The revealed chamber'});
 const amended=artifact('film.look','accepted-location-amendment',amendedContent,'accepted',4,{origin:'artist-edit',
  inputs:{...accepted.inputs,'source.planning-guidance:location-coverage':'c'.repeat(64)},inputsSha:'e'.repeat(64),metrics:{}});
 const historical={...accepted,status:'superseded',stale:true};
 const amendInput=structuredClone({...completedInput,artifacts:[f.notes,{...base,status:'superseded'},{...current,status:'rejected'},historical,amended,currentStyle],
  assets:{...completedInput.assets,cards:completedInput.assets.cards.map((card,index)=>({...card,reviewed:false,castLinked:false,sourceArtifactSha256:`${index+1}`.repeat(64),
   candidates:[{conceptId:card.selectedConceptId,status:'completed',artSha256:`${index+1}`.repeat(64)}]}))}});
 // These are the live source checks already captured by the asset reader and
 // project build, not new decisions inferred from the old phase's review flags.
 amendInput.artifacts.find(row=>row.id===current.id).metrics.castLinks=current.metrics.castLinks.map((link,index)=>({...link,conceptId:`selected-${index}`,sourceArtifactSha256:`${index+1}`.repeat(64)}));
 amendInput.artifacts.find(row=>row.id===historical.id).metrics.castLinks=amendInput.artifacts.find(row=>row.id===current.id).metrics.castLinks;
 amendInput.project={...f.project,castDescriptors:Object.fromEntries(amendInput.assets.cards.map(card=>[card.officialId,{name:card.name,description:'',sourceArtifact:{artifactSha256:card.sourceArtifactSha256}}]))};
 // The actual place cards have completed image candidates but no character
 // Source Artifact field. Completing a cast handoff does not qualify geography.
 amendInput.assets.cards.push(...['Hollow Spire','Resonance Chamber'].map((name,index)=>({cardId:`place-${index}`,kind:'place',name,officialId:`location-${index}`,selectedConceptId:`place-selected-${index}`,
  reviewed:false,castLinked:false,sourceArtifactSha256:null,candidates:[{conceptId:`place-selected-${index}`,status:'completed',artSha256:`${index+3}`.repeat(64)}]})));
 const amendBefore=structuredClone(amendInput),amendedSnapshot=projectDirectorConversation(amendInput);
 assert.deepEqual(amendedSnapshot.state.assets.completedHandoff,{artifactId:historical.id,version:historical.version},'a later accepted coverage amendment cannot reopen a completed identity handoff');
 assert.equal(amendedSnapshot.state.assets.nextStep,undefined);
 assert.equal(amendedSnapshot.state.assets.error,oldError,'the superseded phase refusal remains historical evidence');
 assert.deepEqual(amendedSnapshot.state.assets.cards,amendInput.assets.cards,'a current handoff does not manufacture review flags');
 assert.deepEqual(amendInput,amendBefore,'recognizing historical completion is a pure read');
 for(const change of ['stale-current','new-choice','different-cast','different-form','changed-source','changed-image','changed-concept','missing-place-image','foreign-handoff','unaccepted-amendment']){
  const changed=structuredClone(amendInput),look=changed.artifacts.find(row=>row.id===amended.id);
  if(change==='stale-current')look.stale=true;
  if(change==='new-choice')look.content.chosen='B';
  if(change==='different-cast')look.content.pitches[0].cast[0].characterId='foreign-identity';
  if(change==='different-form')look.content.pitches[0].cast[0].form='a human man';
  if(change==='changed-source')changed.project.treatment='A different current story.';
  if(change==='changed-image')changed.assets.cards[0].sourceArtifactSha256='f'.repeat(64);
  if(change==='changed-concept')changed.assets.cards[0].selectedConceptId='a-different-candidate';
  if(change==='missing-place-image')changed.assets.cards[2].candidates[0].status='idle';
  if(change==='foreign-handoff')changed.artifacts.find(row=>row.id===historical.id).metrics.chosenFrom='foreign-draft';
  if(change==='unaccepted-amendment')look.status='draft';
  look.contentSha=planningSha(look.content);
  const refused=projectDirectorConversation(changed);
  assert.equal(refused.state.assets.completedHandoff,undefined,`${change} cannot borrow an old accepted handoff`);
  assert.match(refused.state.assets.nextStep,/blocked/);
 }
 for(const changed of [{...accepted,stale:true},{...accepted,metrics:{...accepted.metrics,chosenFrom:'foreign-draft'}},
  {...accepted,content:{...chosenContent,chosen:'B'},contentSha:planningSha({...chosenContent,chosen:'B'})},
  {...accepted,content:altered,contentSha:planningSha(altered)}]){
  const refusal=projectDirectorConversation({...completedInput,artifacts:[f.notes,base,current,changed]});
  assert.equal(refusal.state.assets.completedHandoff,undefined,'a stale, foreign or changed creative choice cannot complete this phase');
  assert.match(refusal.state.assets.nextStep,/blocked/);
 }
 const editedSource=projectDirectorConversation({...completedInput,project:{...f.project,treatment:'A different current source.'}});
 assert.equal(editedSource.state.assets.completedHandoff,undefined);assert.match(editedSource.state.assets.nextStep,/blocked/);

});
/*
 * A COMPLETED HANDOFF SURVIVES A LENGTH OR NAME CHANGE (story-identity U2, 2026-11-23). The same completed cast-link
 * handoff as above, on a project holding a real adoption whose look recorded its cast policy: a later length or name
 * change keeps it complete; changed story words or a cast-policy change still reopen it.
 */
test('a completed asset handoff of an adopted story stays complete through a length or name change',async()=>{
 const {FILM_CAST_POLICY_REF,filmCastPolicySource,filmCastPolicySourceSha256}=await import('@/lib/projects/planning/film-visual');
 const {planningJsonValue}=await import('@/lib/projects/planning/staleness');
 const f=fixture(),story={title:'Kael and Vire',outline:'Kael guides Vire through the Hollow Spire.',characters:[],locations:[{name:'Hollow Spire',description:'A tall hollow tower.'}]};
 const project={...f.project,treatment:story.outline,brief:'',targetDurationSeconds:60,castPolicy:'ensemble'};
 const messageId=globalThis.crypto.randomUUID(),storyContentSha=planningSha(planningJsonValue(story));
 await appendDirectorMessage(project.id,{role:'assistant',shotId:null,shotLabel:null,text:story.outline,conversation:{kind:'reply',source:'advisor',
  story:{binding:{projectId:project.id,messageId,revision:1,contentSha:storyContentSha,sourceSha:directorStorySourceSha(project)},content:story,roomPassId:null}}},undefined,{id:messageId});
 project.directorStoryAdoption={version:1,proposalMessageId:messageId,contentSha:storyContentSha,sourceSha:directorStorySourceSha(project),userMessageId:'adopting-turn',requestId:'adopting-request',adoptedAt:ts,planningJobId:null};
 const baseContent=structuredClone(f.look.content);baseContent.chosen='A';
 baseContent.pitches[0].cast=[{needs:'Kael: a light-being',why:'The source names him.'},{needs:'Vire: a human wanderer',why:'The source names him.'}];
 baseContent.pitches[0].keyFrames=baseContent.pitches[0].keyFrames.map(row=>({...row,presence:'anonymous',characterId:null}));
 const base={...f.look,id:'accepted-creative-direction',status:'accepted',content:baseContent,contentSha:planningSha(baseContent),stale:true,
  inputs:{...f.look.inputs,[FILM_CAST_POLICY_REF]:filmCastPolicySourceSha256(filmCastPolicySource(project))}};
 const content=structuredClone(baseContent);content.chosen=null;content.pitches[0].cast=[{characterId:'official-0',form:'a shifting light form',why:baseContent.pitches[0].cast[0].why},{characterId:'official-1',form:'a gaunt figure',why:baseContent.pitches[0].cast[1].why}];
 const current=artifact('film.look','identity-link-draft',content,'draft',2,{origin:'artist-edit',metrics:{editMode:'draft',editedFrom:base.id,editedFromContentSha:base.contentSha,editedFromVersion:base.version,assetPhaseId:'actual-selected-phase',
  castLinks:[{cardId:'card-0',officialId:'official-0',needIndex:0},{cardId:'card-1',officialId:'official-1',needIndex:1}]}});
 const chosenContent={...structuredClone(content),chosen:'A'},accepted=artifact('film.look','accepted-linked-direction',chosenContent,'accepted',3,{origin:'artist-edit',inputs:current.inputs,inputsSha:current.inputsSha,
  metrics:{...current.metrics,chosenFrom:current.id,choice:'A'}});
 const assets={...selectedAssetReading(),binding:{...selectedAssetReading().binding,storyMessageId:messageId,storyContentSha,sourceSha:directorStorySourceSha(project),
  lookArtifactId:base.id,lookContentSha:base.contentSha,lookInputsSha:base.inputsSha},carryForwardArtifactId:current.id,cards:selectedAssetReading().cards.map(row=>({...row,castLinked:true})),
  error:'Review and accept this exact Film direction and style before developing its assets.'};
 const input={...f,project,artifacts:[f.notes,{...base,status:'superseded'},{...current,status:'rejected'},accepted],stages:[f.stages[0],stage('film-look','film.look',[base,current])],assets};
 const handoff={artifactId:accepted.id,version:accepted.version};
 assert.deepEqual(projectDirectorConversation(input).state.assets.completedHandoff,handoff);
 for(const [label,changed] of [['length',{targetDurationSeconds:30}],['name',{name:'A renamed film'}]]){
  const moved={...project,...changed};
  assert.notEqual(directorStorySourceSha(moved),assets.binding.sourceSha,`${label} moves the whole story source`);
  assert.deepEqual(projectDirectorConversation({...input,project:moved}).state.assets.completedHandoff,handoff,`${label} keeps the handoff complete`);
 }
 for(const [label,changed] of [['story words',{treatment:'A different current source.'}],['cast policy',{castPolicy:'single'}]]){
  const refused=projectDirectorConversation({...input,project:{...project,...changed}});
  assert.equal(refused.state.assets.completedHandoff,undefined,`${label} reopens it`);assert.match(refused.state.assets.nextStep,/blocked/);
 }
});

test('a visual style is settled with the look: its draft is never the question, except a change asked for to one that stands', () => {
  const f = designFixture(), jobs = (id, status) => ({ id, stage: 'film-look', key: '', status, createdAt: ts, updatedAt: ts, artifactId: null, error: null, note: null });
  const asked = changes => projectDirectorConversation({ ...f, ...changes }).question?.binding.artifactId ?? null;
  assert.equal(asked({}), f.style.id, 'a change to the style that stands waits for the artist');
  const unsettled = f.artifacts.filter(row => row.id !== f.standing.id);
  assert.equal(asked({ artifacts: unsettled }), null, 'the first style, and a style of a new look, ask nothing');
  assert.equal(asked({ artifacts: [...unsettled, { ...f.standing, stale: true }] }), null, 'nor does one whose accepted version belonged to the look before');
  const writing = f.stages.map(row => row.stage === 'film-look' ? { ...row, keys: row.keys.map(key => ({ ...key, jobs: [jobs('looks', 'running')] })) } : row);
  assert.equal(asked({ stages: writing }), null, 'nothing about a style while looks are written');
  /* The pass a chosen look started by itself is not a change the artist asked for. */
  const own = f.artifacts.map(row => row.id === f.style.id ? { ...row, planningJobId: 'look-style-pass' } : row);
  const carried = { continuationId: 'c1', letter: 'C', title: 'Chosen', lookArtifactId: f.look.id, lookContentSha: f.look.contentSha, status: 'stopped', text: 'I stopped.', reason: { code: 'cast', text: 'I stopped.' },
    stylePlanningJobId: 'look-style-pass', styleArtifactId: f.style.id, styleAccepted: false, nextPlanningJobId: null, createdAt: ts, updatedAt: ts };
  assert.equal(asked({ artifacts: own, lookContinuations: [carried] }), null);
});
