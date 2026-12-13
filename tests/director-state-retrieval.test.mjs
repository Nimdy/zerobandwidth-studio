import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkProject,mkShot} from './helpers.mjs';
import {readDirectorStateRetrieval} from '@/lib/director/project-conversation-server';
import {buildDirectorContextPack,directorFilmStateReading,directorRetrievedStateReading} from '@/lib/director/context-pack';
import {DIRECTOR_RECORDS_DATA_LEAD} from '@/lib/director/pack-labels';
import {readDirectorFacts,renderDirectorFacts,directorFactSources} from '@/lib/director/project-facts';
import {validateDirectorFactClaims} from '@/lib/director/fact-claims';
import {readDirectorCutReview} from '@/lib/director/cut-commands';
import {projectTimelineEditExpected} from '@/lib/projects/timeline-edit-authority';
import {projectDirectorConversation,projectDirectorCharacterReferenceHistory} from '@/lib/director/project-conversation-server';
import {directorFactRequest} from '@/lib/director/project-facts';
import {resolveRunLtxPackageId} from '@/lib/projects/ltx-run-package';
import {directorStorySourceSha} from '@/lib/projects/director-story-source';
import {planEditSequence} from '@/lib/projects/edit-sequence';
import {editSequenceDigest} from '@/lib/projects/edit-sequence-authority';

const HASH='a'.repeat(64),OLD='b'.repeat(64),EVENT='c'.repeat(64);
const ref={filename:'current.png',subfolder:'tests',type:'output'};
const hardware={profileId:'dgx-spark',profileSource:'env',arch:'aarch64',memoryModel:'unified',physicalCapacityBytes:128e9,
 observedAt:'2026-10-19T12:00:00Z',modelListingReadable:false,memoryPolicy:'studio',packages:[],admission:'not-requested',error:null};
const snapshot=()=>({messages:[],question:null,summary:'Review current openings.',state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null}});
function fixture(){
 const project={...mkProject([mkShot({id:'shot-one',index:1,label:'First opening'})]),id:'retrieved-project',treatment:'Two travelers enter a glass hall.'};
 project.shots[0].keyframe=ref;project.shots[0].keyframeRunId='current-run';
 const receipt={status:'available',runId:'current-run',run:{id:'current-run',projectId:project.id,shotId:'shot-one',stage:'keyframe'},
  artifacts:{inputs:[],outputs:[{state:'present',identity:{sha256:HASH,byteLength:12,locator:ref}}]},
  links:{'human-verdict':{latestEvent:{eventId:EVENT,runId:'current-run',state:'present',recordedAt:'2026-10-19T12:00:00Z',
   payload:{contractVersion:1,artifactSha256:HASH,verdict:'approved',actor:'human',note:'Reviewed exact output.'}}}}};
 const deps={identify:async()=>({sha256:HASH,byteLength:12}),receipt:()=>receipt,jobs:()=>({jobs:[],error:null}),planningJobs:()=>({jobs:[],error:null}),hardware:async()=>hardware,productionAuthorizations:async()=>[]};
 return {project,receipt,deps};
}
test('retrieval binds a human verdict to actual current bytes, locator, Run, project and Shot',async()=>{
 const f=fixture(),read=await readDirectorStateRetrieval(f.project,snapshot(),f.deps);
 assert.equal(read.shots[0].still.sha256,HASH);assert.equal(read.shots[0].still.receiptBound,true);
 assert.equal(read.shots[0].still.verdict.eventId,EVENT);assert.equal(read.shots[0].still.verdict.verdict,'approved');
 assert.equal(read.jobsRead,true);assert.equal(read.hardware.modelListingReadable,false);assert.equal(read.hardware.admission,'not-requested');
 const production=snapshot();production.state.retrieval=read;production.state.production={shots:[{id:'shot-one',index:1,label:'First opening',still:ref,stillRunId:'current-run',clip:null,clipRunId:null}],stillCount:1,clipCount:0,nextStep:'Review this opening.'};
 const state=directorFilmStateReading({project:f.project,production,message:'Review the current opening.',hardwareProfileId:'dgx-spark'},false);
 assert.equal(state.productionReview.imageReviewVerdictsRead,true,'a read, current production verdict cannot be relabelled unread');
 assert.deepEqual(state.productionReview.imageReviewVerdictScope.readCurrentRunIds,['current-run']);
 const unreadProduction=structuredClone(production);unreadProduction.state.retrieval.shots[0].still.receiptBound=false;
 const unreadState=directorFilmStateReading({project:f.project,production:unreadProduction,message:'Review the current opening.',hardwareProfileId:'dgx-spark'},false);
 assert.equal(unreadState.productionReview.imageReviewVerdictsRead,false);assert.deepEqual(unreadState.productionReview.imageReviewVerdictScope.unreadCurrentShotIds,['shot-one']);
 for(const mutate of [r=>r.run.projectId='another-project',r=>r.run.shotId='another-shot',r=>r.run.id='another-run',r=>r.artifacts.outputs[0].identity.locator={...ref,filename:'old.png'}]){
  const bad=structuredClone(f.receipt);mutate(bad);
  const next=await readDirectorStateRetrieval(f.project,snapshot(),{...f.deps,receipt:()=>bad});
  assert.equal(next.shots[0].still.receiptBound,false);assert.equal(next.shots[0].still.verdict,null);
 }
});
test('an old image verdict cannot approve a replacement or unread current bytes',async()=>{
 const f=fixture();f.receipt.links['human-verdict'].latestEvent.payload.artifactSha256=OLD;
 const read=await readDirectorStateRetrieval(f.project,snapshot(),f.deps);
 assert.equal(read.shots[0].still.receiptBound,true);assert.equal(read.shots[0].still.verdict,null);
 const unread=await readDirectorStateRetrieval(f.project,snapshot(),{...f.deps,identify:async()=>{throw Error('unavailable bytes');}});
 assert.equal(unread.shots[0].still.sha256,null);assert.equal(unread.shots[0].still.verdict,null);assert.match(unread.shots[0].still.error,/unavailable bytes/);
});
test('material state identity survives observation time but changes with exact current output and authority',async()=>{
 const f=fixture(),first=await readDirectorStateRetrieval(f.project,snapshot(),f.deps);
 const again=await readDirectorStateRetrieval(f.project,snapshot(),{...f.deps,hardware:async()=>({...hardware,observedAt:'2026-10-19T13:00:00Z'})});
 assert.equal(first.sourceSha,again.sourceSha);
 const changed=structuredClone(f.project);changed.shots[0].keyframeRunId='replacement-run';
 assert.notEqual((await readDirectorStateRetrieval(changed,snapshot(),f.deps)).sourceSha,first.sourceSha);
 const budget={authorizationId:'bound-grant',authorizationSha:HASH,scope:'production-stills',status:'authorized',maxNewRuns:1,effectiveMaxNewRuns:2,usedRuns:1,remainingNewRuns:1,targets:['shot-one:exact-source:revision'],runIds:['current-run'],error:null};
 assert.notEqual((await readDirectorStateRetrieval(f.project,snapshot(),{...f.deps,productionAuthorizations:async()=>[budget]})).sourceSha,first.sourceSha);
});
async function savedCutFixture({audio=false}={}){
 const f=fixture(),clip={filename:'selected.mp4',subfolder:'tests',type:'output'};
 const edit={version:1,source:{ref:clip,clipRunId:'clip-run',sha256:HASH,byteLength:12,frameCount:97,fpsNumerator:24,fpsDenominator:1},inFrame:0,outFrame:49,holdFrames:0,outputFps:24};
 Object.assign(f.project,{kind:'visual',fps:24,timelineEditMode:{version:1,fps:24}});
 if(audio) f.project.song={ref:{filename:'song.wav',subfolder:'songs/tests',type:'output'},name:'Attached song',durationSeconds:10,source:'upload',attachedAt:'2026-10-22T11:00:00Z'};
 Object.assign(f.project.shots[0],{clip,clipRunId:'clip-run',clipEdit:edit});
 const review=await readDirectorCutReview(f.project,'exact-cut-review',{getProject:async()=>f.project,
  previewCut:async()=>Response.json({expected:projectTimelineEditExpected(f.project),mode:f.project.timelineEditMode,
   edits:[{shotId:f.project.shots[0].id,edit}],totalSeconds:49/24})});
 const master={filename:'saved.mp4',subfolder:'export/tests/saved-master',type:'output'};
 f.project.finalCut={ref:master,createdAt:'2026-10-22T12:00:00.000Z',enhanced:false,clipCount:1,
  timeline:[{shotId:f.project.shots[0].id,start:0,seconds:49/24,edit,fps:24,startFrame:0,frameCount:49}]};
 f.project.finalCutApproved=false;
 const state=snapshot();state.messages=[{id:review.messageId,role:'assistant',text:'Reviewed selected cut.',ts:'2026-10-22T11:59:00.000Z',conversation:{cutReview:review}},
  {id:'exported-movie',role:'assistant',text:'Provisional movie.',ts:'2026-10-22T12:00:00.000Z',conversation:{cutExport:{projectId:f.project.id,ref:master,clipCount:1,sourceSha256:review.sourceSha256,
   exportId:'11111111-1111-4111-8111-111111111111',actor:'agent',totalSeconds:49/24}}}];
 return {...f,state,master};
}
test('retrieval observes the saved cut and provisional master without manufacturing approval or rewriting source records',async()=>{
 const f=await savedCutFixture(),before=structuredClone({project:f.project,state:f.state});
 const read=await readDirectorStateRetrieval(f.project,f.state,f.deps);
 assert.equal(read.cut.edit.enabled,true);assert.equal(read.cut.edit.fps,24);assert.equal(read.cut.edit.seconds,49/24);
 assert.equal(read.cut.edit.sourceSha,projectTimelineEditExpected(f.project));assert.equal(read.cut.edit.error,null);
 assert.deepEqual(read.cut.master.ref,f.master);assert.equal(read.cut.master.seconds,49/24);assert.equal(read.cut.master.approved,false);
 assert.equal(read.cut.master.sha256,HASH);assert.equal(read.cut.master.byteLength,12);assert.equal(read.cut.master.sourceMatch,'current');
 assert.deepEqual({project:f.project,state:f.state},before);
 const approved=structuredClone(f.project);approved.finalCutApproved=true;
 const next=await readDirectorStateRetrieval(approved,f.state,f.deps);
 assert.equal(next.cut.master.approved,true);assert.notEqual(next.sourceSha,read.sourceSha);
 assert.equal(next.cut.master.sourceMatch,'current','a recorded approval changes neither export inputs nor their exact comparison');
 const observedAgain=await readDirectorStateRetrieval(f.project,f.state,{...f.deps,hardware:async()=>({...hardware,observedAt:'2026-10-22T14:00:00Z'})});
 assert.equal(observedAgain.sourceSha,read.sourceSha);
});
test('master freshness needs the exact recorded export plan and current bound source bytes',async()=>{
 const f=await savedCutFixture();
 const legacy=await readDirectorStateRetrieval(f.project,snapshot(),f.deps);
 assert.equal(legacy.cut.master.sourceMatch,'unknown','a matching current frame map alone is not a recorded full export source');
 const changed=structuredClone(f.project);changed.shots[0].clipEdit.outFrame=73;
 const stale=await readDirectorStateRetrieval(changed,f.state,f.deps);
 assert.equal(stale.cut.edit.seconds,73/24);assert.equal(stale.cut.master.seconds,49/24);assert.equal(stale.cut.master.sourceMatch,'stale');
 const bytes=await readDirectorStateRetrieval(f.project,f.state,{...f.deps,identify:async ref=>({sha256:ref.filename==='selected.mp4'?OLD:HASH,byteLength:12})});
 assert.equal(bytes.cut.master.sourceMatch,'stale','same path/Run cannot hide replaced source bytes');
 const unread=await readDirectorStateRetrieval(f.project,f.state,{...f.deps,identify:async ref=>{if(ref.filename==='selected.mp4')throw Error('source unavailable');return {sha256:HASH,byteLength:12};}});
 assert.equal(unread.cut.master.sourceMatch,'unknown');assert.equal(unread.cut.master.approved,false);
 const unavailable=await readDirectorStateRetrieval(f.project,f.state,{...f.deps,identify:async ref=>{if(ref.filename==='saved.mp4')throw Error('master unavailable');return {sha256:HASH,byteLength:12};}});
 assert.equal(unavailable.cut.master.sha256,null);assert.match(unavailable.cut.master.error,/master unavailable/);
 const forged=structuredClone(f.state);forged.messages[0].conversation.cutReview.totalSeconds=5;
 assert.equal((await readDirectorStateRetrieval(f.project,forged,f.deps)).cut.master.sourceMatch,'unknown','a changed review cannot borrow the old source digest');
 const audio=await savedCutFixture({audio:true});
 assert.equal((await readDirectorStateRetrieval(audio.project,audio.state,audio.deps)).cut.master.sourceMatch,'unknown','a song locator without a historical byte hash cannot establish exact audio-input parity');
});
test('saved movie state takes precedence over an old asset handoff in current summary and facts',async()=>{
 const f=await savedCutFixture(),before=structuredClone(f.project);
 const assets={projectId:f.project.id,phaseId:'old-phase',binding:{projectId:f.project.id,sourceSha:OLD},cards:[],authorizations:[],
  error:'The asset story/project changed.',nextStep:'Earlier onboarding cannot proceed.'};
 const projected=projectDirectorConversation({project:f.project,messages:f.state.messages,stages:[],artifacts:[],assets});
 assert.equal(projected.state.production.cut.master.approved,false);assert.equal(projected.state.production.cut.master.seconds,49/24);
 assert.match(projected.summary,/Saved master: 1 clips, 2\.042 seconds/);assert.match(projected.summary,/release approval pending/);
 assert.match(projected.summary,/Earlier asset-phase history/);assert.doesNotMatch(projected.summary,/asset handoff is blocked|before editing|not.*export readiness/);
 assert.match(projected.state.assets.nextStep,/Earlier asset-phase history/);assert.match(projected.state.assets.nextStep,/not a current editing blocker/);
 assert.equal(projected.state.assets.historicalSource,true);
 assert.equal(projected.state.assets.completedHandoff,undefined,'an earlier source is not proof of a completed identity handoff');
 const references={projectId:f.project.id,characters:[],error:assets.error};
 const originalReferences=structuredClone(references);
 assert.equal(projectDirectorCharacterReferenceHistory(projected.state.assets,references).historicalSource,true,
  'the exact inherited asset source error shares its canonical historical classification');
 const differentReferenceError={...references,error:'The current character image bytes are unavailable.'};
 assert.equal(projectDirectorCharacterReferenceHistory(projected.state.assets,differentReferenceError),differentReferenceError,
  'a different reference failure remains current even beside earlier asset history');
 assert.deepEqual(references,originalReferences,'history projection preserves the raw reference reading');
 assert.match(projected.state.production.nextStep,/saved provisional.*master/);assert.match(projected.state.production.nextStep,/release review.*pending/);
 projected.state.retrieval=await readDirectorStateRetrieval(f.project,projected,f.deps);
 const request=directorFactRequest('What cut and master are saved, and what remains before release?');
 assert.ok(request.topics.includes('cut'));
 const text=renderDirectorFacts(readDirectorFacts(f.project,projected),request);
 assert.match(text,/Saved master: 1 clips, 2\.042 seconds/);assert.match(text,/owner release review pending/);assert.match(text,/Compared with its recorded export inputs: they match/);
 assert.deepEqual(f.project,before);assert.equal(projected.state.assets.error,assets.error,'the original asset history remains available');
 const sources=directorFactSources(readDirectorFacts(f.project,projected));
 assert.ok(sources.some(row=>row.kind==='saved-cut'&&row.id===projectTimelineEditExpected(f.project)));
 assert.ok(sources.some(row=>row.kind==='recorded-master'&&row.id.includes(f.master.filename)));
 const currentAssets={...assets,binding:{...assets.binding,sourceSha:directorStorySourceSha(f.project)},error:'The current candidate image bytes are unavailable.'};
 const current=projectDirectorConversation({project:f.project,messages:f.state.messages,stages:[],artifacts:[],assets:currentAssets});
 assert.match(current.state.assets.nextStep,/asset handoff is blocked/);assert.doesNotMatch(current.state.assets.nextStep,/Earlier asset-phase history/);
 assert.equal(current.state.assets.error,currentAssets.error,'a genuine current asset failure remains visible');
 assert.equal(current.state.assets.historicalSource,undefined);
 assert.equal(projectDirectorCharacterReferenceHistory(current.state.assets,{...references,error:currentAssets.error}).historicalSource,undefined,
  'an exact inherited current-source error keeps its current alert');
 assert.deepEqual(projected.state.assets.cards,assets.cards);assert.deepEqual(projected.state.assets.authorizations,assets.authorizations);
});
/*
 * A LENGTH OR NAME CHANGE DOES NOT MAKE A CURRENT ASSET FAILURE HISTORY (story-identity U2, 2026-11-23). The phase binds
 * the story identity it was prepared from; while the project holds that adoption and its look's cast policy, a later
 * length change keeps the failure current. Changed story words still file it as earlier history.
 */
test('a current asset failure stays current through a length change of its adopted story, and becomes history when the story words change',async()=>{
 const f=await savedCutFixture();
 const {appendDirectorMessage}=await import('@/lib/projects/director');
 const {planningSha,planningJsonValue}=await import('@/lib/projects/planning/staleness');
 const {FILM_CAST_POLICY_REF,filmCastPolicySource,filmCastPolicySourceSha256}=await import('@/lib/projects/planning/film-visual');
 const content={title:'Glass Hall',outline:f.project.treatment,characters:[],locations:[{name:'Glass Hall',description:'A hall of glass panes.'}]};
 const messageId=globalThis.crypto.randomUUID(),contentSha=planningSha(planningJsonValue(content));
 await appendDirectorMessage(f.project.id,{role:'assistant',shotId:null,shotLabel:null,text:content.outline,conversation:{kind:'reply',source:'advisor',
  story:{binding:{projectId:f.project.id,messageId,revision:1,contentSha,sourceSha:directorStorySourceSha(f.project)},content,roomPassId:null}}},undefined,{id:messageId});
 f.project.directorStoryAdoption={version:1,proposalMessageId:messageId,contentSha,sourceSha:directorStorySourceSha(f.project),userMessageId:'adopting-turn',requestId:'adopting-request',adoptedAt:'2026-10-22T10:00:00.000Z',planningJobId:null};
 const look={id:'phase-look',projectId:f.project.id,kind:'film.look',key:'',schemaVersion:1,version:1,status:'accepted',stale:false,passVersion:'test',origin:'brain',
  inputs:{[FILM_CAST_POLICY_REF]:filmCastPolicySourceSha256(filmCastPolicySource(f.project))},inputsSha:'e'.repeat(64),content:{},contentSha:'f'.repeat(64),findings:[],metrics:{}};
 const assets={projectId:f.project.id,phaseId:'current-phase',binding:{projectId:f.project.id,storyMessageId:messageId,storyContentSha:contentSha,sourceSha:directorStorySourceSha(f.project),lookArtifactId:look.id},
  cards:[],authorizations:[],error:'The current candidate image bytes are unavailable.',nextStep:'Earlier onboarding cannot proceed.'};
 const lengthChanged={...f.project,targetDurationSeconds:30};
 assert.notEqual(directorStorySourceSha(lengthChanged),assets.binding.sourceSha,'the length moves the whole story source');
 const current=projectDirectorConversation({project:lengthChanged,messages:f.state.messages,stages:[],artifacts:[look],assets});
 assert.equal(current.state.assets.historicalSource,undefined,'a length change is not an earlier source');
 assert.match(current.state.assets.nextStep,/asset handoff is blocked/);assert.doesNotMatch(current.state.assets.nextStep,/Earlier asset-phase history/);
 const edited=projectDirectorConversation({project:{...f.project,treatment:'A different story the artist typed.'},messages:f.state.messages,stages:[],artifacts:[look],assets});
 assert.equal(edited.state.assets.historicalSource,true,'changed story words still file the failure as earlier history');
});
test('read-only Engines switch facts preserve failure hold and policy ownership without granting admission',async()=>{
 const f=fixture(),memorySwitch={available:false,setBy:'guardian',hold:{since:'2026-10-22T11:59:00Z',detail:'Rollback preserved studio policy.'}};
 const read=await readDirectorStateRetrieval(f.project,snapshot(),{...f.deps,hardware:async()=>({...hardware,memorySwitch})});
 assert.deepEqual(read.hardware.memorySwitch,memorySwitch);assert.equal(read.hardware.admission,'not-requested');
 const production=snapshot();production.state.retrieval=read;
 const text=renderDirectorFacts(readDirectorFacts(f.project,production),{topics:['hardware'],letter:null,latest:false,historical:false});
 assert.match(text,/Rollback preserved studio policy/);assert.match(text,/2026-10-22T11:59:00Z/);assert.match(text,/an observation, not permission to render/);assert.doesNotMatch(text,/dgx-spark|\(env\)/);
});
test('motion package retrieval follows the existing host resolver for defaults and project or Shot pins',async()=>{
 const f=fixture(),before=structuredClone(f.project);
 const defaultRead=await readDirectorStateRetrieval(f.project,snapshot(),f.deps);
 assert.equal(defaultRead.shots[0].motionPackageId,resolveRunLtxPackageId({}));
 for(const [projectPackageId,shotPackageId] of [['ltx25-a2v',null],['ltx25-a2v','ltx25-i2v-speed']]){
  const project=structuredClone(f.project);project.ltxPackageId=projectPackageId;project.shots[0].ltxPackageId=shotPackageId;
  const read=await readDirectorStateRetrieval(project,snapshot(),f.deps);
  assert.equal(read.shots[0].motionPackageId,resolveRunLtxPackageId({projectPackageId,shotPackageId}));
 }
 const nonLtx=structuredClone(f.project);nonLtx.shots[0].motionEngine='wan';
 assert.equal((await readDirectorStateRetrieval(nonLtx,snapshot(),f.deps)).shots[0].motionPackageId,null,'a retained refused engine pin must not be silently read as an LTX offer');
 const otherMethod=structuredClone(f.project);otherMethod.shots[0].method='lipsync';
 assert.equal((await readDirectorStateRetrieval(otherMethod,snapshot(),f.deps)).shots[0].motionPackageId,null);
 assert.deepEqual(f.project,before,'reading a resolved package does not pin or rewrite a Shot');
});
test('current Editor sequence and provisional exports stay separate from the earlier Shot master and its approval',async()=>{
 const f=await savedCutFixture();f.project.finalCutApproved=true;
 const source={...f.project.shots[0].clipEdit.source,id:'frozen-source',label:'Selected take',kind:'video',shotId:f.project.shots[0].id,hasAudio:true};
 const current={version:1,id:'independent-sequence',name:'Alternate assembly',fps:24,width:1920,height:1080,sources:[source],
  tracks:[{id:'v1',kind:'video',label:'Picture',order:0,muted:false,solo:false,locked:false,gain:1}],
  instances:[{id:'instance',sourceId:source.id,trackId:'v1',startFrame:0,inFrame:0,outFrame:24,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1}]};
 const older=structuredClone(current);older.instances[0].outFrame=48;
 const createdAt='2026-10-22T14:00:00Z';
 const exported=(id,entryId,sequence)=>({id,entryId,sequenceSha256:editSequenceDigest(sequence),ref:{filename:`${id}.mp4`,subfolder:'export/sequence',type:'output'},
  sha256:HASH,byteLength:12,createdAt,plan:planEditSequence(sequence)});
 f.project.editor={version:1,revision:3,cursor:'entry-current',history:[{id:'entry-old',parentId:null,label:'Old',createdAt,sequence:older},
  {id:'entry-current',parentId:'entry-old',label:'New',createdAt,sequence:current}],redoIds:[],versions:[],requests:[],
  exports:[exported('old-export','entry-old',older),exported('current-export','entry-current',current)]};
 const before=structuredClone(f.project),projected=projectDirectorConversation({project:f.project,messages:f.state.messages,stages:[],artifacts:[]});
 assert.match(projected.summary,/Current Editor sequence: Alternate assembly, 1\.000 seconds; revision 3/);
 assert.match(projected.state.production.nextStep,/current Editor sequence/);
 assert.match(projected.state.production.nextStep,/provisional export.*(?:ready|available)/i);
 assert.match(projected.state.production.nextStep,/artist.*approval.*pending/i);
 assert.doesNotMatch(projected.state.production.nextStep,/review.*quality|asset.*blocked/i);
 const read=await readDirectorStateRetrieval(f.project,projected,f.deps);
 assert.equal(read.cut.sequence.historyEntryId,'entry-current');assert.equal(read.cut.sequence.frames,24);assert.equal(read.cut.sequence.seconds,1);
 assert.deepEqual(read.cut.sequence.sources,[{id:source.id,ref:source.ref,runId:source.clipRunId,sha256:source.sha256}]);
 assert.equal(read.cut.sequence.releaseApproval,'not-recorded');assert.equal(read.cut.master.approved,true);
 assert.deepEqual(read.cut.sequence.exports.map(row=>row.sourceMatch),['older-entry','current']);
 assert.equal(read.cut.master.seconds,49/24,'legacy master timing is not overwritten by the selected sequence');
 projected.state.retrieval=read;
 const facts=renderDirectorFacts(readDirectorFacts(f.project,projected),{topics:['cut','next'],letter:null,latest:false,historical:false});
 assert.match(facts,/Current Editor sequence: Alternate assembly/);assert.match(facts,/Legacy Shot cut: 2\.042/);assert.match(facts,/Earlier saved master/);
 assert.match(facts,/No owner release approval is recorded for this sequence/);assert.match(facts,/1 from this exact current entry/);
 const compact=directorRetrievedStateReading({project:f.project,production:projected,message:'What is the current editor state?',hardwareProfileId:'dgx-spark'});
 assert.equal(compact.cut.sequence.sourceCount,1);assert.equal(compact.cut.sequence.currentEntryExports,1);assert.equal(compact.cut.sequence.olderEntryExports,1);
 assert.equal(Object.hasOwn(compact.cut.sequence,'sources'),false,'generic model context does not repeat full source bindings/history');
 const changed=structuredClone(f.project);changed.editor.revision=4;changed.editor.history[1].sequence.instances[0].outFrame=36;
 const newer=await readDirectorStateRetrieval(changed,projected,f.deps);
 assert.notEqual(newer.sourceSha,read.sourceSha);assert.equal(newer.cut.sequence.exports[1].sourceMatch,'unknown','an altered retained entry cannot borrow the old export identity');
 assert.deepEqual(f.project,before);
});
test('compact state is mandatory under the DGX cap and history cannot evict it',async()=>{
 const f=fixture(),production=snapshot();production.state.retrieval=await readDirectorStateRetrieval(f.project,production,f.deps);
 const input={project:f.project,focusShot:f.project.shots[0],program:null,production,productionSummary:production.summary,
  turns:[{role:'assistant',text:'Old mistaken advice. '.repeat(3000)}],message:'Recommend how to review the current opening before animation.',hardwareProfileId:'dgx-spark'};
 const countTokens=messages=>Math.ceil(messages.map(row=>row.content).join('\n').length/4)+messages.length*8;
 const pack=await buildDirectorContextPack(input,{countTokens,budgetTokens:4096});
 assert.ok(pack.promptTokens<=4096);assert.match(pack.messages[0].content,/current-run/);assert.match(pack.messages[0].content,new RegExp(HASH));
 assert.match(pack.messages[0].content,/approved/);assert.match(pack.messages[0].content,/not-requested/);
 assert.notEqual(pack.sections.find(row=>row.id==='production').status,'omitted');
 await assert.rejects(buildDirectorContextPack({...input,message:'x'.repeat(18000)},{countTokens,budgetTokens:4096}),/context needs|could not fit/);
});
test('optional repeated production instructions yield before any current identity or scoped authority',async()=>{
 const f=fixture(),production=snapshot(),read=await readDirectorStateRetrieval(f.project,production,f.deps);
 f.project.shots=Array.from({length:7},(_,i)=>({...structuredClone(f.project.shots[0]),id:`current-shot-${i+1}`,index:i+1,label:`Opening ${i+1}`,
  keyframe:{...ref,filename:`current-${i+1}.png`},keyframeRunId:`current-run-${i+1}`,motionPrompt:'Optional motion details. '.repeat(30)}));
 production.state.retrieval={...read,shots:f.project.shots.map(shot=>({...structuredClone(read.shots[0]),shotId:shot.id,index:shot.index,label:shot.label,
  still:{...structuredClone(read.shots[0].still),ref:shot.keyframe,runId:shot.keyframeRunId,sha256:String(shot.index).repeat(64),verdict:null}}))};
 production.state.production={shots:f.project.shots.map(shot=>({id:shot.id,index:shot.index,label:shot.label,still:shot.keyframe,stillRunId:shot.keyframeRunId,clip:null,clipRunId:null})),stillCount:7,clipCount:0,nextStep:'Review the current openings before any new generation.'};
 const input={project:f.project,production,productionSummary:production.summary,focusShot:f.project.shots[2],program:null,turns:[],hardwareProfileId:'dgx-spark',
  message:'Recommend the next operational step using the current Shot 3 review, Run and generation-authorization records. Do not generate, accept, or change any creative work.'};
 // Force the optional instruction table over budget. The actual DGX tokenizer
 // replay separately qualifies the real project; this fixture verifies which
 // state yields under pressure, without a model/tokenizer service in tests.
 const countTokens=messages=>Math.ceil(messages.map(row=>row.content).join('\n').length/4)+messages.length*8
  +(messages.some(row=>row.content.includes('"savedStillInstruction"')) ? 8192 : 0);
 const pack=await buildDirectorContextPack(input,{countTokens,budgetTokens:4096});
 const marker=DIRECTOR_RECORDS_DATA_LEAD,system=pack.messages[0].content;
 const state=JSON.parse(system.slice(system.indexOf(marker)+marker.length).split('\n')[0]);
 assert.deepEqual(state.retrieval,directorRetrievedStateReading(input),'every mandatory identity, review, job and budget remains exact');
 assert.equal(state.productionReview.shots,undefined,'the duplicate optional Shot/instruction table yields first');
 assert.deepEqual([state.productionReview.shotCount,state.productionReview.stillCount,state.productionReview.clipCount],[7,7,0]);
 assert.ok(state.omittedGroups.includes('savedInstructionExcerpts'));assert.equal(pack.messages.at(-1).content,input.message);assert.ok(pack.promptTokens<=4096);
});
test('facts and bounded claim checks distinguish current image verdicts, counts and scoped allowance',async()=>{
 const f=fixture(),production=snapshot();production.state.retrieval=await readDirectorStateRetrieval(f.project,production,f.deps);
 const facts=readDirectorFacts(f.project,production),text=renderDirectorFacts(facts,{topics:['production','review','jobs','hardware','authorization'],letter:null,latest:false,historical:false});
 assert.ok(directorFactSources(facts).some(row=>row.kind==='receipt' && row.id==='current-run'),'exact Run identities remain in technical reading');
 assert.match(text,/opening image kept by the artist/);assert.match(text,/Nothing was asked to start/);
 const records={artistAccepted:false,currentChoice:null,pitchTitles:{},validPitchLetters:[],currentProofs:{},historicalProofs:{},currentGrantReusedImages:null,
  findings:[],storyText:f.project.treatment,reviewVerdictsRead:false,retrieval:production.state.retrieval};
 assert.equal(validateDirectorFactClaims('Shot 1 opening image is approved.',records).length,0);
 assert.ok(validateDirectorFactClaims('The film is finished.',records).some(row=>row.kind==='production-finished'));
 assert.ok(validateDirectorFactClaims('We have seven current opening stills.',records).some(row=>row.kind==='production-count'));
 assert.ok(validateDirectorFactClaims('The GPU queue is empty.',records).some(row=>row.kind==='job-state'));
 assert.ok(validateDirectorFactClaims('Replacement stills are authorized.',records).some(row=>row.kind==='generation-authority'));
 const scoped=structuredClone(records);scoped.retrieval.shots[0].sourceSha=HASH;scoped.retrieval.shots[0].directionRevision=OLD;
 scoped.retrieval.budgets=[{authorizationId:'proof-grant',authorizationSha:HASH,scope:'proofs',status:'completed',maxNewRuns:1,effectiveMaxNewRuns:1,usedRuns:1,remainingNewRuns:0,targets:[],runIds:[],error:null},
  {authorizationId:'other-still-grant',authorizationSha:OLD,scope:'production-stills',status:'authorized',maxNewRuns:1,effectiveMaxNewRuns:1,usedRuns:0,remainingNewRuns:1,targets:[`another-shot:${HASH}:${OLD}`],runIds:[],error:null}];
 assert.ok(validateDirectorFactClaims('Shot 1 replacement stills are authorized.',scoped).some(row=>row.kind==='generation-authority'));
 assert.ok(validateDirectorFactClaims('The project budget is exhausted.',scoped).some(row=>row.kind==='generation-authority'));
 assert.equal(validateDirectorFactClaims('The proof-grant budget is exhausted.',scoped).length,0);
 scoped.retrieval.budgets[1].targets=[`shot-one:${HASH}:${OLD}`];
 assert.equal(validateDirectorFactClaims('Shot 1 replacement stills are authorized.',scoped).length,0);
 const historicalOnly=structuredClone(records);historicalOnly.retrieval.budgets=[{authorizationId:'old-assets',authorizationSha:HASH,scope:'assets',status:'completed',maxNewRuns:4,effectiveMaxNewRuns:4,usedRuns:4,remainingNewRuns:0,targets:[],runIds:[],error:null}];
 assert.ok(validateDirectorFactClaims('The project budget is exhausted.',historicalOnly).some(row=>row.kind==='generation-authority'),'a spent asset grant cannot create a project-wide cap');
 assert.equal(validateDirectorFactClaims('The asset budget is exhausted.',historicalOnly).length,0);
 assert.equal(validateDirectorFactClaims('The old-assets authorization is exhausted.',historicalOnly).length,0);
 const unreviewed=structuredClone(records);unreviewed.retrieval.shots[0].still.verdict=null;
 assert.ok(validateDirectorFactClaims('Shot 1 opening image is approved.',unreviewed).some(row=>row.kind==='production-review'));
});

test('the observed live Shot 3 identity collision is rejected even though Shot 4 belongs to the same project',async()=>{
 const f=fixture(),read=await readDirectorStateRetrieval(f.project,snapshot(),f.deps);
 const shot3='0ee4dbfd-beaf-4561-84a2-821984d777cd',shot4='ce3bbfff-b580-43cc-8f0c-887421d95ba1';
 const run3='e1a46ca8-95f9-4111-a877-db4db16e0ddd',run4='a18a46c8-dec8-45ee-82d3-181c78388f0b';
 const image3='b6a15a8ec2944918e0e7752f189977b3670bf7fdfb72b0ec73587e62440dc487';
 read.shots=[{...read.shots[0],shotId:shot3,index:3,label:'Instability Sensed',still:{...read.shots[0].still,sha256:image3,runId:run3,verdict:null}},
  {...read.shots[0],shotId:shot4,index:4,label:'Guided Alignment',still:{...read.shots[0].still,sha256:OLD,runId:run4,verdict:null}}];
 const records={artistAccepted:false,currentChoice:null,pitchTitles:{},validPitchLetters:[],currentProofs:{},historicalProofs:{},currentGrantReusedImages:null,
  findings:[],storyText:f.project.treatment,reviewVerdictsRead:false,retrieval:read};
 const observed=`Shot 3: "Instability Sensed" (ID: ${shot4}) currently has a generated still (SHA: ${image3}) and no human verdict.`;
 assert.ok(validateDirectorFactClaims(observed,records).some(row=>row.kind==='record-identity'));
 const correct=observed.replace(shot4,shot3);
 assert.deepEqual(validateDirectorFactClaims(correct,records),[]);
 assert.deepEqual(validateDirectorFactClaims(`${correct}\nShot 4 (ID: ${shot4}, Run ID: ${run4}, SHA: ${OLD}) needs visual review.`,records),[]);
 assert.deepEqual(validateDirectorFactClaims('Shot 3 has a generated still and no human verdict.',records),[]);
 for(const [field,wrong,right] of [['Run ID',run4,run3],['SHA',OLD,image3]]) {
  assert.ok(validateDirectorFactClaims(`Shot 3:\n${field}: ${wrong}`,records).some(row=>row.kind==='record-identity'));
  assert.deepEqual(validateDirectorFactClaims(`Shot 3:\n${field}: ${right}`,records),[]);
 }
 assert.ok(validateDirectorFactClaims(`Shot 3 (ID: ${'f'.repeat(8)}-ffff-ffff-ffff-${'f'.repeat(12)})`,records).some(row=>row.kind==='record-identity'));
});

test('active internal motion planning jobs are retrieved once even when hidden from Film stage review',async()=>{
 const jobs=await import('@/lib/projects/planning/job-store');
 const f=fixture(),project={...f.project,id:'internal-motion-retrieval-project'},state=snapshot();
 const deps={...f.deps,planningJobs:jobs.readActivePlanningJobsForProjectReadOnly};
 const job=jobs.createPlanningJob({projectId:project.id,stage:'director-motion-draft',key:'one-recorded-request',inputsSha:HASH,passVersion:'fixture-motion@1'});
 const other=jobs.createPlanningJob({projectId:'different-internal-project',stage:'director-motion-draft',key:'other-recorded-request',inputsSha:HASH,passVersion:'fixture-motion@1'});
 try {
  const before=jobs.getPlanningJob(job.id);
  const read=await readDirectorStateRetrieval(project,state,deps);
  assert.equal(read.jobsRead,true);
  assert.deepEqual(read.jobs.map(row=>row.runId),[job.id],'the authoritative job table is read even though the Film-visible stage table is empty');
  assert.equal(read.jobs[0].kind,'planning');assert.equal(read.jobs[0].stage,'director-motion-draft');assert.equal(read.jobs[0].status,'queued');
  assert.deepEqual(jobs.getPlanningJob(job.id),before,'GET-style retrieval changes no job state');
  state.state.planningStages=[{stage:'director-motion-draft',kind:'director.motion-draft',keys:[{key:job.key,jobs:[job]}]}];
  assert.equal((await readDirectorStateRetrieval(project,state,deps)).jobs.filter(row=>row.runId===job.id).length,1,'a visible stage projection cannot duplicate the same durable job');
  const unread=await readDirectorStateRetrieval(project,snapshot(),{...f.deps,planningJobs:()=>({jobs:[],error:'Planning ledger unavailable.'})});
  assert.equal(unread.jobsRead,false);assert.ok(unread.errors.includes('Planning ledger unavailable.'));
 } finally {jobs.cancelPlanningJob(job.id);jobs.cancelPlanningJob(other.id);}
});

/* Owner decision C (2026-11-23): the Director says which accepted places are inside and how they connect, as their designs state it. */
test('the places fact names each accepted place inside or outdoors and the doors between them, keeping every field it said before',async()=>{
 const {planningSha}=await import('@/lib/projects/planning/staleness');
 const project={...mkProject([]),id:'places-fact-project'};
 const base={kind:'built',practicalLights:[],timeOfDay:'dawn',paletteGroupId:'spring',surfaces:['dry'],allowedSceneIds:['scene-one'],facets:[]};
 const yard={...base,id:'stone-farmhouse',name:'Stone Farmhouse',setting:'exterior',paragraph:'A stone path runs to a heavy wooden door in the farmhouse wall.',furniture:['stone path','heavy wooden door'],
  locationId:'loc-farm',passages:[{placeId:'farmhouse-room',through:'heavy wooden door'}]};
 const room={...base,id:'farmhouse-room',name:'Farmhouse Room',setting:'interior',paragraph:'A low room with a heavy wooden door and a stone fireplace.',furniture:['heavy wooden door','stone fireplace']};
 const older={...base,id:'old-mill',name:'Old Mill',paragraph:'A mill with a wheel.',furniture:['wheel']};
 const art=(id,content)=>({id,projectId:project.id,kind:'film.design.place',key:content.id,status:'accepted',stale:false,version:1,content,contentSha:planningSha(content),findings:[]});
 const state={messages:[],question:null,summary:'',state:{planningStages:[{stage:'film-design-place',applicable:true,keys:[yard,room,older].map(place=>({key:place.id,acceptedId:`a-${place.id}`,stale:false,orphaned:false,jobs:[]}))}],
  artifacts:[art('a-stone-farmhouse',yard),art('a-farmhouse-room',room),art('a-old-mill',older)],proofs:[],proofAuthorizations:[],preference:null,error:null}};
 const text=renderDirectorFacts(readDirectorFacts(project,state),{topics:['places'],letter:null,latest:false,historical:false});
 assert.match(text,/Accepted current Film places: Stone Farmhouse v1, outdoors, through the heavy wooden door into Farmhouse Room, Canvas source a library place this film's records do not name; Farmhouse Room v1, inside, from Stone Farmhouse through its heavy wooden door, no Canvas source selected; Old Mill v1, no Canvas source selected\./);
});
