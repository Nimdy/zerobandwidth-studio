import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkProject,mkShot,ref} from './helpers.mjs';
const {createDirectorQualityReviewEngine,DirectorQualityDeferredError,readDirectorQualityReviews}=await import('@/lib/qa/director-quality-review-server');
const hash='a'.repeat(64),imageHash='b'.repeat(64);
function fixture(){
  const clip=ref('synthetic-take.mp4'),opening=ref('synthetic-opening.png');
  const edit={version:1,source:{ref:clip,clipRunId:'synthetic-run',sha256:hash,byteLength:100,frameCount:217,fpsNumerator:24,fpsDenominator:1},inFrame:0,outFrame:108,holdFrames:0,outputFps:24};
  let project=mkProject([{...mkShot({id:'synthetic-shot',index:1,label:'Approved keeper',keyframe:opening}),clip,clipRunId:'synthetic-run',clipEdit:edit,motionPrompt:'The keeper remains by the gate.'}],{id:'synthetic-project',name:'Synthetic quality evidence',treatment:'The keeper lights the shore. The light reaches the water.',timelineEditMode:{version:1,fps:24}});
  const cv={instrument:{id:'pose-aware-face',version:'1'},name:'identity',value:{cosine:.12,yaw:62},visibilityLimits:{warning:'Head rotation confounds this value.'}};
  const receipt={status:'available',runId:'synthetic-run',run:{id:'synthetic-run',projectId:project.id,shotId:'synthetic-shot',status:'succeeded'},evidenceEpoch:'synthetic-epoch',links:{intent:{latestEvent:{payload:{runEvidence:{currentInputs:{bindings:{prompt:project.shots[0].motionPrompt}}}}}},'declared-bindings':{latestEvent:null}},artifacts:{inputs:[],outputs:[{identity:{sha256:hash}}]},history:[{link:'measurements',state:'present',payload:{measurements:[cv]}}]};
  const calls=[],events=[],reservations=[];
  const deps={getProject:async()=>structuredClone(project),planning:async()=>[],identify:async r=>({sha256:r.filename.endsWith('.mp4')?hash:imageHash,byteLength:100}),receipt:()=>structuredClone(receipt),now:()=> '2026-10-22T12:00:00.000Z',image:async source=>({id:source.id,bytes:new Uint8Array([1,2,3]),width:1,height:1}),sample:async(projectId,shot)=>[0,54,107].map((index,i)=>({id:`frame-${index}`,projectId,shotId:shot.shotId,runId:shot.runId,artifactSha256:shot.artifactSha256,sourceFrame:index,sourceSeconds:index/24,movieSeconds:index/24,ref:ref(`frame-${index}.png`),sha256:imageHash,byteLength:100,width:1920,height:1088,purpose:i===0?'start':i===2?'end':'sample'})),reserve:async(owner,action)=>{reservations.push(owner);return action();},ready:async()=>({ok:true}),append:input=>{events.push(structuredClone(input));receipt.history.push({...input,payload:structuredClone(input.payload)});return {inserted:true,event:input};},pass:async input=>{
    calls.push(input);
    let value={requirements:[],findings:[]};
    if(input.kind==='requirements')value.requirements=[{sourceId:input.sources[0].id,quote:'The light reaches the water.',feature:'Deliver the story ending.',category:'story-beat',shotIds:[]}];
    if(input.kind==='coverage')value.findings=[{requirementIds:[input.requirements[0].id],classification:'authored-coverage-gap',observed:'No authored Shot depicts the light reaching water.',confidence:'high',evidenceFrameIds:[],limitations:['Authored words were compared; this does not diagnose video pixels.'],correction:{kind:'board',proposalOnly:true,text:'Propose the missing closing coverage through the existing Board editor.'}}];
    return {value,rawResponse:JSON.stringify(value),durationMs:5,model:'synthetic-local-role',estimatedInputTokens:800};
  }};
  return {deps,calls,events,reservations,receipt,cv,get project(){return project},set project(p){project=p}};
}

test('coverage review reads actual story and authored sequence, proposes a missing beat, and cannot save or authorize anything',async()=>{
 const f=fixture(),e=createDirectorQualityReviewEngine(f.deps),before=structuredClone(f.project),packet=await e.prepare(f.project.id,'coverage');
 const review=await e.execute(packet,{requestId:'review-one'});
 assert.equal(review.findings[0].classification,'authored-coverage-gap');assert.equal(review.findings[0].correction.proposalOnly,true);
 assert.equal(review.artistAcceptance,'not-performed');assert.deepEqual(f.project,before);assert.equal(f.calls.some(c=>c.images.length),false);
 assert.match(f.calls.find(c=>c.kind==='coverage').text,/keeper remains by the gate/);
 assert.equal(f.events.length,1);assert.equal(f.events[0].runId,'synthetic-run');assert.deepEqual(f.events[0].payload.measurements[0],f.cv);
});

test('movie review uses retained frames, exact image hashes, original CV limits and append-only replay without another completion',async()=>{
 const f=fixture(),e=createDirectorQualityReviewEngine(f.deps),packet=await e.prepare(f.project.id,'movie');
 const report=await e.execute(packet,{requestId:'review-two'});
 assert.deepEqual(report.frames.map(v=>v.sourceFrame),[0,54,107]);assert.equal(report.frames.at(-1).movieSeconds,107/24);assert.equal(report.shots[0].retainedSeconds,4.5);
 assert.match(f.calls.find(c=>c.kind==='shot').text,/Head rotation confounds/);assert.equal(f.calls.some(c=>c.images.some(i=>i.id==='frame-216')),false);
 assert.equal(f.reservations.every(id=>id===`quality-review:${packet.sourceSha}`),true);
 f.receipt.history.push({link:'measurements',state:'present',payload:{measurements:[{...f.cv,value:{cosine:.2,yaw:55}}]}});
 assert.equal((await e.prepare(f.project.id,'movie')).sourceSha,packet.sourceSha,'operational CV completion does not stale unchanged creative/media sources');
 const count=f.calls.length,events=f.events.length;
 const replay=await e.execute(await e.prepare(f.project.id,'movie'),{requestId:'replayed-request'});
 assert.deepEqual(replay,report);assert.equal(f.calls.length,count);assert.equal(f.events.length,events);
 f.receipt.history.push({link:'measurements',state:'present',payload:{measurements:[f.cv]}});
 assert.equal(readDirectorQualityReviews('synthetic-run',f.deps.receipt)[0].sourceSha,packet.sourceSha,'a later CV event cannot hide historical quality evidence');
});

test('wrong retained source/frame and creative drift refuse attachment; busy reservations defer without inference',async()=>{
 const f=fixture(),e=createDirectorQualityReviewEngine(f.deps),packet=await e.prepare(f.project.id,'movie');
 f.project={...f.project,treatment:'A different artist-approved story.'};
 await assert.rejects(e.execute(packet,{requestId:'stale'}),/changed before execution/);assert.equal(f.calls.length,0);assert.equal(f.events.length,0);
 const g=fixture(),busy=createDirectorQualityReviewEngine({...g.deps,reserve:async()=>{throw new DirectorQualityDeferredError('Rendering is active.');}});
 await assert.rejects(busy.execute(await busy.prepare(g.project.id,'movie'),{requestId:'busy'}),error=>error.code==='quality-review-busy');assert.equal(g.calls.length,0);assert.equal(g.events.length,0);
 const h=fixture(),bad=createDirectorQualityReviewEngine({...h.deps,sample:async(projectId,shot)=>[{id:'outside',projectId,shotId:shot.shotId,runId:shot.runId,artifactSha256:hash,sourceFrame:216,sourceSeconds:9,movieSeconds:9}]});
 const result=await bad.execute(await bad.prepare(h.project.id,'movie'),{requestId:'wrong-frame'});
 assert.equal(result.frames.length,0);assert.match(result.omissions.join(' '),/outside.*retained cut/);assert.equal(h.calls.some(c=>c.kind==='shot'),false);
});

test('a clean contrasting control yields no invented defect, while model fabrication remains preserved as failure evidence',async()=>{
 const f=fixture(),base=f.deps.pass;
 const clean=createDirectorQualityReviewEngine({...f.deps,pass:async input=>{const v=await base(input);if(input.kind==='coverage')return {...v,value:{requirements:[],findings:[]},rawResponse:'{"requirements":[],"findings":[]}'};return v;}});
 const report=await clean.execute(await clean.prepare(f.project.id,'movie'),{requestId:'clean-control'});assert.deepEqual(report.findings,[]);
 const g=fixture(),invalid=createDirectorQualityReviewEngine({...g.deps,pass:async input=>input.kind==='requirements'?base(input):{value:{},rawResponse:'{"requirements":[],"findings":[],"score":10}',model:'synthetic',durationMs:1,estimatedInputTokens:20}});
 const refused=await invalid.execute(await invalid.prepare(g.project.id,'movie'),{requestId:'invalid-output'});
 assert.equal(refused.status,'inconclusive');assert.equal(refused.findings.length,0);assert.equal(refused.passes.filter(p=>p.status==='failed').length,2);assert.match(refused.passes.find(p=>p.status==='failed').rawResponse,/score/);
});

test('cursor checkpoints reuse completed passes after a busy slot and never repeat an admitted completion with a missing response',async()=>{
 const f=fixture(),checkpoints=new Map();let reservations=0;
 const engine=createDirectorQualityReviewEngine({...f.deps,reserve:async(owner,action)=>{reservations++;if(reservations===2)throw new DirectorQualityDeferredError('A render now owns the slot.');return action();}});
 const packet=await engine.prepare(f.project.id,'movie'),save=checkpoint=>checkpoints.set(checkpoint.passId,structuredClone(checkpoint));
 await assert.rejects(engine.execute(packet,{requestId:'checkpointed',onCheckpoint:save}),error=>error.code==='quality-review-busy');
 assert.equal(f.calls.length,1);assert.equal(checkpoints.get('requirements-1').state,'complete');assert.equal(f.events.length,0);
 const resumed=await engine.execute(packet,{requestId:'checkpointed',checkpoints:[...checkpoints.values()],onCheckpoint:save});
 assert.equal(resumed.passes.length,3);assert.equal(f.calls.filter(v=>v.kind==='requirements').length,1);assert.equal(f.calls.length,3);
 const g=fixture(),other=createDirectorQualityReviewEngine(g.deps),p=await other.prepare(g.project.id,'movie');
 const started={...checkpoints.get('requirements-1'),sourceSha:p.sourceSha,state:'started'};delete started.pass;delete started.value;
 const incomplete=await other.execute(p,{requestId:'lost-response',checkpoints:[started]});
 assert.equal(g.calls.filter(v=>v.kind==='requirements').length,0,'an admitted completion without its response cannot silently be run again');
 assert.equal(incomplete.status,'inconclusive');assert.match(incomplete.omissions.join(' '),/not automatically repeated/);
});

test('a source edit during inference preserves old bound evidence as historical and inconclusive',async()=>{
 const f=fixture(),base=f.deps.pass;
 const engine=createDirectorQualityReviewEngine({...f.deps,pass:async input=>{const result=await base(input);f.project={...f.project,treatment:'A later approved ending.'};return result;}});
 const packet=await engine.prepare(f.project.id,'movie'),review=await engine.execute(packet,{requestId:'historical'});
 assert.equal(review.sourceSha,packet.sourceSha);assert.equal(review.status,'inconclusive');assert.match(review.omissions.join(' '),/historical evidence/);
 assert.equal(f.events[0].runId,'synthetic-run');assert.equal(f.project.treatment,'A later approved ending.');
});

test('an eight-image pass keeps every Shot endpoint and evidence identity within the actual context estimate',async()=>{
 const f=fixture();
 const shot={...f.project.shots[0],stillDirection:{version:1,exactInstruction:'The keeper stands by the gate. '+ 'Approved setting words. '.repeat(80),inputs:[0,1,2].map(i=>({role:i===0?'composition':'identity',origin:i===0?{kind:'location',locationId:'synthetic-place'}:{kind:'character',characterId:`synthetic-actor-${i}`,view:'source'},ref:ref(`reference-${i}.png`),sha256:String(i+3).repeat(64),byteLength:100}))}};
 f.project={...f.project,shots:[shot],castDescriptors:{}};
 const identify=async r=>({sha256:r.filename==='synthetic-take.mp4'?hash:r.filename.startsWith('reference-')?String(Number(r.filename.match(/\d+/)[0])+3).repeat(64):imageHash,byteLength:100});
 const sample=async(projectId,s)=>[0,12,24,54,107].map((index,i)=>({id:`f-${index}`,projectId,shotId:s.shotId,runId:s.runId,artifactSha256:hash,sourceFrame:index,sourceSeconds:index/24,movieSeconds:index/24,ref:ref(`frame-${index}.png`),sha256:imageHash,byteLength:100,width:1920,height:1088,purpose:i===0?'start':i===4?'end':'sample'}));
 const e=createDirectorQualityReviewEngine({...f.deps,identify,sample,image:async source=>({id:source.id,bytes:new Uint8Array([1,2,3]),width:448,height:448})});
 await e.execute(await e.prepare(f.project.id,'movie'),{requestId:'eight-images'});
 const call=f.calls.find(v=>v.kind==='shot'),context=JSON.parse(call.text);
 assert.equal(call.images.length,8);assert.deepEqual(context.frames.map(v=>v.sourceFrame),[0,12,24,54,107]);assert.equal(context.references.length,3);assert.equal(context.shot.id,shot.id);
 const {directorQualityVlmTextBudget}=await import('@/lib/qa/vlm-critic');assert.ok(Buffer.byteLength(call.text)<=directorQualityVlmTextBudget('shot',call.images));
});

test('the public receipt retains semantic completion/failure metadata and CV rows after quality evidence is appended',async()=>{
 const {createRenderStageJob,updateJob}=await import('@/lib/projects/gpu-job-store');
 const ledger=await import('@/lib/receipts/ledger'),reader=await import('@/lib/receipts/read');
 const route=await import('@/app/api/receipts/[runId]/route');
 for(const state of ['complete','failed']){
  const f=fixture(),job=createRenderStageJob({projectId:f.project.id,shotId:f.project.shots[0].id,stage:'clip'}),epoch='synthetic-quality-preservation';
  const semanticMeasurements={state,reason:state==='failed'?'Synthetic identity instrument unavailable.':null,instruments:['motion','identity','composition'],requestEventId:'synthetic-semantic-request'};
  ledger.initializeGenerationReceipt({runId:job.id,evidenceEpoch:epoch,evidence:{intent:{state:'present',payload:{contractVersion:1,prompt:'Synthetic keeper remains by the gate.'}},'output-artifact':{state:'present',payload:{contractVersion:1,artifactId:`sha256:${hash}`,sha256:hash,byteLength:100,mediaKind:'video',locator:f.project.shots[0].clip}},measurements:{state:'present',payload:{contractVersion:1,artifactSha256:hash,measurements:[f.cv],semanticMeasurements}}}});
  updateJob(job.id,{status:'succeeded'});
  const prior=reader.readGenerationReceipt(job.id).history;
  f.project={...f.project,shots:f.project.shots.map(shot=>({...shot,clipRunId:job.id,clipEdit:{...shot.clipEdit,source:{...shot.clipEdit.source,clipRunId:job.id}}}))};
  const engine=createDirectorQualityReviewEngine({...f.deps,receipt:reader.readGenerationReceipt,append:ledger.appendGenerationReceiptEvidence});
  await engine.execute(await engine.prepare(f.project.id,'movie'),{requestId:`semantic-${state}`});
  const response=await route.GET(new Request('http://sandbox/api'),{params:Promise.resolve({runId:job.id})}),body=await response.json();
  assert.equal(response.status,200,JSON.stringify(body));
  assert.deepEqual(body.links.measurements.latestEvent.payload.semanticMeasurements,semanticMeasurements);
  assert.deepEqual(body.links.measurements.latestEvent.payload.measurements.find(v=>v.name==='identity'),f.cv);
  assert.equal(body.links.measurements.latestEvent.payload.measurements.some(v=>v.name==='directorQualityReview'),true);
  assert.deepEqual(body.history.slice(0,prior.length),prior,'all original immutable receipt events survive byte-for-byte');
 }
});

test('32 global story requirements cannot crowd an eight-image footage pass out of its bounded context',async()=>{
 const f=fixture(),base=f.deps.pass;
 const shot={...f.project.shots[0],stillDirection:{version:1,exactInstruction:'The keeper stands at the approved gate.',inputs:[0,1,2].map(i=>({role:i===0?'composition':'identity',origin:i===0?{kind:'location',locationId:'synthetic-place'}:{kind:'character',characterId:`synthetic-actor-${i}`,view:'source'},ref:ref(`reference-${i}.png`),sha256:String(i+3).repeat(64),byteLength:100}))}};
 f.project={...f.project,treatment:'The keeper lights the shore. '+ 'Preserve these approved story words. '.repeat(250),brief:'A separate short approved brief.',shots:[shot]};
 let extraction=0;
 const pass=async input=>{const result=await base(input);if(input.kind!=='requirements')return result;extraction++;const value={requirements:Array.from({length:8},(_,index)=>({sourceId:input.sources[0].id,quote:input.sources[0].text.slice(0,35),feature:`Global requirement ${extraction}-${index}`,category:'story-beat',shotIds:[]})),findings:[]};return {...result,value,rawResponse:JSON.stringify(value)};};
 const identify=async r=>({sha256:r.filename==='synthetic-take.mp4'?hash:r.filename.startsWith('reference-')?String(Number(r.filename.match(/\d+/)[0])+3).repeat(64):imageHash,byteLength:100});
 const sample=async(projectId,s)=>[0,12,24,54,107].map((index,i)=>({id:`f-${index}`,projectId,shotId:s.shotId,runId:s.runId,artifactSha256:hash,sourceFrame:index,sourceSeconds:index/24,movieSeconds:index/24,ref:ref(`frame-${index}.png`),sha256:imageHash,byteLength:100,width:1920,height:1088,purpose:i===0?'start':i===4?'end':'sample'}));
 const engine=createDirectorQualityReviewEngine({...f.deps,pass,identify,sample,image:async source=>({id:source.id,bytes:new Uint8Array([1,2,3]),width:448,height:448})});
 const result=await engine.execute(await engine.prepare(f.project.id,'movie'),{requestId:'global-context'});
 assert.equal(extraction,4);assert.equal(result.requirements.filter(r=>r.feature.startsWith('Global requirement')).length,32);
 assert.equal(f.calls.filter(input=>input.kind==='coverage').length,6,'every global requirement is covered in finite six-item groups');
 const actual=f.calls.find(input=>input.kind==='shot');assert.ok(actual,'footage inspection must actually be invoked');assert.equal(actual.images.length,8);
 const context=JSON.parse(actual.text);assert.equal(context.frames.length,5);assert.equal(context.references.length,3);assert.ok(context.requirements.length<=5);assert.equal(context.requirements.some(r=>r.feature.startsWith('Global requirement')),false);
 assert.match(context.cv.scope,/WHOLE original Run/);assert.match(context.cv.scope,/outside retainedFrames cannot prove/);
 assert.match(result.limitations.join(' '),/Composited export finishing/);
});

test('movie evidence distinguishes the exact executed Run action from a later current Shot edit',async()=>{
 const f=fixture(),executed='The keeper pauses with both hands relaxed at the gate.',current='The keeper wipes salt from the gate with one hand.';
 f.receipt.links.intent.latestEvent.payload={runEvidence:{currentInputs:{bindings:{prompt:executed}}}};
 f.project={...f.project,shots:f.project.shots.map(shot=>({...shot,motionPrompt:current}))};
 const engine=createDirectorQualityReviewEngine(f.deps),result=await engine.execute(await engine.prepare(f.project.id,'movie'),{requestId:'executed-versus-edited'});
 const context=JSON.parse(f.calls.find(input=>input.kind==='shot').text);
 assert.equal(context.sourceText.find(row=>row.authority==='EXECUTED RUN PROMPT').text,executed);
 assert.equal(context.sourceText.find(row=>row.authority.startsWith('CURRENT SHOT MOTION')).text,current);
 const requirement=result.requirements.find(row=>row.quote===executed);assert.ok(requirement);assert.equal(requirement.category,'action');
 assert.equal(result.sources.find(source=>source.id===requirement.sourceId).sourcePath,'runs.synthetic-run.executed-prompt');
 assert.match(requirement.feature,/actually bound to this Run/);
 assert.equal(context.requirements.some(row=>row.quote===current),false,'later edited action cannot be represented as an executed requirement');
});


test('failed critic completions retain exact raw response, model, estimated input and actual token usage',async()=>{
 const f=fixture(),base=f.deps.pass,raw='{"requirements":[],"findings":[{"observed":"An interrupted response';
 const engine=createDirectorQualityReviewEngine({...f.deps,pass:async input=>{
  if(input.kind!=='shot')return base(input);
  throw Object.assign(new Error('Quality critic output was truncated; no repair was made.'),{rawResponse:raw,model:'synthetic-existing-critic',estimatedInputTokens:6050,tokenUsage:{promptTokens:6100,completionTokens:1800,totalTokens:7900},durationMs:290000});
 }});
 const report=await engine.execute(await engine.prepare(f.project.id,'movie'),{requestId:'truncated-evidence'}),failed=report.passes.find(p=>p.kind==='shot');
 assert.ok(failed.imageInputs.length>0);assert.equal(report.omissions.some(row=>row.includes('.opening:')&&row.includes('not shown')),false,'a truncated response cannot claim its submitted opening image was never shown');
 assert.equal(failed.status,'failed');assert.equal(failed.rawResponse,raw);assert.equal(failed.model,'synthetic-existing-critic');assert.equal(failed.estimatedInputTokens,6050);assert.deepEqual(failed.tokenUsage,{promptTokens:6100,completionTokens:1800,totalTokens:7900});assert.equal(failed.durationMs,290000);assert.equal(report.findings.some(row=>row.classification==='rendering-defect'),false);
});


test('reference requirements keep location, character, selected opening and unknown authority separate',async()=>{
 const f=fixture(),inputs=[{kind:'location',locationId:'synthetic-place'},{kind:'character',characterId:'synthetic-keeper',view:'source'},{kind:'drawing',panelId:'synthetic-panel',runId:'synthetic-sketch'}].map((origin,index)=>({role:origin.kind==='character'?'identity':'composition',origin,ref:ref(`role-${index}.png`),sha256:imageHash,byteLength:100}));
 f.project={...f.project,shots:f.project.shots.map(shot=>({...shot,stillDirection:{version:1,exactInstruction:'The keeper beside the gate.',inputs}}))};
 const engine=createDirectorQualityReviewEngine(f.deps),report=await engine.execute(await engine.prepare(f.project.id,'movie'),{requestId:'reference-role-ownership'});
 const req=part=>report.requirements.find(row=>row.quote===null&&report.sources.find(source=>source.id===row.sourceId)?.sourcePath.endsWith(part));
 assert.equal(req('.inputs.0').category,'environment');assert.match(req('.inputs.0').feature,/neither character identity nor action/);
 assert.equal(req('.inputs.1').category,'identity');assert.match(req('.inputs.1').feature,/static pose does not establish action/);
 assert.equal(req('.opening').category,'framing');assert.match(req('.opening').feature,/approval status is separate/);
 assert.match(req('.inputs.2').feature,/role is unknown/);assert.match(report.omissions.join(' '),/reference role is not established/);
});


test('an eight-image pass retains the complete executed action before duplicate current words or static state',async()=>{
 const f=fixture(),executed='The keeper turns the mechanism with both hands. '+'The fixed body remains beside its low mounting. '.repeat(4)+'As the mechanism engages, the bulb gradually lights amber. '+'The view widens to include the complete body and mounting. '.repeat(4);
 const inputs=[{kind:'location',locationId:'synthetic-place'},{kind:'character',characterId:'synthetic-keeper',view:'source'},{kind:'character',characterId:'synthetic-mechanism',view:'source'}].map((origin,index)=>({role:origin.kind==='location'?'composition':'identity',origin,ref:ref(`priority-${index}.png`),sha256:String(index+3).repeat(64),byteLength:100}));
 f.project={...f.project,shots:f.project.shots.map(shot=>({...shot,motionPrompt:executed,stillDirection:{version:1,exactInstruction:'The bulb starts dark and unlit. '+'The complete stationary fixture is visible beside the keeper. '.repeat(12),inputs}}))};
 f.receipt.links.intent.latestEvent.payload.runEvidence.currentInputs.bindings.prompt=executed;
 const identify=async r=>({sha256:r.filename==='synthetic-take.mp4'?hash:r.filename.startsWith('priority-')?String(Number(r.filename.match(/\d+/)[0])+3).repeat(64):imageHash,byteLength:100});
 const sample=async(projectId,shot)=>[0,12,24,54,107].map((index,i)=>({id:`priority-frame-${index}`,projectId,shotId:shot.shotId,runId:shot.runId,artifactSha256:hash,sourceFrame:index,sourceSeconds:index/24,movieSeconds:index/24,ref:ref(`priority-frame-${index}.png`),sha256:imageHash,byteLength:100,width:1920,height:1088,purpose:i===0?'start':i===4?'end':'sample'}));
 const engine=createDirectorQualityReviewEngine({...f.deps,identify,sample,image:async source=>({id:source.id,bytes:new Uint8Array([1]),width:448,height:254})});
 await engine.execute(await engine.prepare(f.project.id,'movie'),{requestId:'complete-executed-action'});
 const input=f.calls.find(row=>row.kind==='shot');assert.ok(input);assert.equal(input.images.length,8);const context=JSON.parse(input.text);
 assert.equal(context.sourceText.find(row=>row.authority==='EXECUTED RUN PROMPT').text,executed,'the exact state-changing middle clause cannot be discarded while judging pixels');
 assert.equal(context.sourceText.some(row=>row.authority.startsWith('CURRENT SHOT MOTION')),false,'identical current motion is not repeated at the expense of the executed action');
 assert.match(context.task,/state change explicitly authorized by the executed prompt/);
 const {directorQualityVlmTextBudget}=await import('@/lib/qa/vlm-critic');assert.ok(Buffer.byteLength(input.text)<=directorQualityVlmTextBudget('shot',input.images));
});


test('coverage preserves every authored word and refuses absence inference when the complete sequence cannot fit',async()=>{
 const f=fixture(),still='The fixture begins dark. '+'The complete room and both subjects remain visible. '.repeat(14),motion='The keeper adjusts the mechanism. '+'The mounted light warms gradually and reaches the water. '.repeat(14);
 f.project={...f.project,shots:Array.from({length:4},(_,index)=>({...f.project.shots[0],id:`coverage-shot-${index}`,index:index+1,keyframe:null,clip:null,clipRunId:null,clipEdit:null,prompt:still,stillDirection:{version:1,exactInstruction:still,inputs:[]},motionPrompt:motion}))};
 const base=f.deps.pass,engine=createDirectorQualityReviewEngine({...f.deps,pass:async input=>{const result=await base(input);if(input.kind!=='requirements')return result;const value={requirements:Array.from({length:6},(_,index)=>({sourceId:input.sources[0].id,quote:'The light reaches the water.',feature:`Required ending ${index}`,category:'story-beat',shotIds:[]})),findings:[]};return {...result,value,rawResponse:JSON.stringify(value)};}});
 await engine.execute(await engine.prepare(f.project.id,'coverage'),{requestId:'complete-authored-coverage'});const input=f.calls.find(row=>row.kind==='coverage');assert.ok(input);assert.ok(Buffer.byteLength(input.text)>6000);const context=JSON.parse(input.text);assert.equal(context.authored.length,4);
 for(const shot of context.authored){assert.equal(shot.sources[0].text,still);assert.equal(shot.sources[1].text,motion);}assert.equal(input.text.includes('[middle omitted]'),false);
 const g=fixture();g.project={...g.project,shots:g.project.shots.map(shot=>({...shot,stillDirection:{version:1,exactInstruction:'Unabridged authorized words. '.repeat(1000),inputs:[]}}))};const blocked=createDirectorQualityReviewEngine(g.deps),review=await blocked.execute(await blocked.prepare(g.project.id,'coverage'),{requestId:'impossible-authored-context'});assert.equal(g.calls.some(row=>row.kind==='coverage'),false);assert.match(review.omissions.join(' '),/context.*not invoked/);assert.equal(review.findings.some(row=>row.classification==='authored-coverage-gap'),false);
});


test('cut review keeps exact endpoint frames and executed actions while accounting for omitted still-opening copies',async()=>{
 const f=fixture(),motion='The keeper guides the mechanism beside the fixed mounting. '+'Both hands remain attached to its top as the body rolls across the floor. '.repeat(6)+'The mounted bulb warms gradually and the view widens to include both subjects.',still='The unlit fixture and complete subject stand in the accepted room. '+'The floor and walls establish the opening composition. '.repeat(11),identities=new Map();
 const shared=[{kind:'character',characterId:'keeper-source',view:'source'},{kind:'character',characterId:'mechanism-source',view:'source'}];
 const shots=Array.from({length:2},(_,i)=>{const clip=ref(`context-take-${i}.mp4`),opening=ref(`context-opening-${i}.png`),inputs=[{kind:'location',locationId:`place-${i}`},...shared].map((origin,j)=>{const image=ref(j===0?`context-place-${i}.png`:`context-actor-${j}.png`),sha256=(j===0?String(i+3):String(j+5)).repeat(64);identities.set(image.filename,sha256);return {role:j===0?'composition':'identity',origin,ref:image,sha256,byteLength:100};});identities.set(clip.filename,hash);identities.set(opening.filename,String(i+8).repeat(64));return {...f.project.shots[0],id:`context-shot-${i}`,index:i+1,clip,clipRunId:`context-run-${i}`,keyframe:opening,keyframeRunId:null,stillDirection:{version:1,exactInstruction:still,inputs},motionPrompt:motion,clipEdit:{...f.project.shots[0].clipEdit,source:{...f.project.shots[0].clipEdit.source,ref:clip,clipRunId:`context-run-${i}`},outFrame:217}};});
 f.project={...f.project,shots};const calls=[];
 const engine=createDirectorQualityReviewEngine({...f.deps,identify:async r=>({sha256:identities.get(r.filename),byteLength:100}),receipt:runId=>{const shot=shots.find(row=>row.clipRunId===runId),r=structuredClone(f.receipt);r.run={...r.run,id:runId,shotId:shot.id};r.links.intent.latestEvent.payload.runEvidence.currentInputs.bindings.prompt=shot.motionPrompt;return r;},sample:async(projectId,shot)=>[0,12,24,108,216].map((index,i)=>({id:`context-frame-${shot.shotId}-${index}`,projectId,shotId:shot.shotId,runId:shot.runId,artifactSha256:hash,sourceFrame:index,sourceSeconds:index/24,movieSeconds:shot.movieStartSeconds+index/24,ref:ref(`context-${index}.png`),sha256:imageHash,byteLength:100,width:1920,height:1088,purpose:i===0?'start':i===4?'end':'sample'})),image:async source=>({id:source.id,bytes:new Uint8Array([1]),width:448,height:254}),pass:async input=>{calls.push(input);return {rawResponse:'{"requirements":[],"findings":[]}',value:{requirements:[],findings:[]},durationMs:0,model:'synthetic-context-control',estimatedInputTokens:0};}});
 const packet=await engine.prepare(f.project.id,'movie'),report=await engine.execute(packet,{requestId:'cut-context-bound'}),input=calls.find(row=>row.kind==='cut');assert.ok(input,'complete cut evidence must reach the existing pass');assert.equal(input.images.length,6);assert.equal(input.frames.length,2);const context=JSON.parse(input.text);assert.equal(context.references.length,4);assert.equal(context.sourceText.length,2);assert.ok(context.sourceText.every(row=>row.text===motion));
 for(const opening of packet.sources.filter(source=>source.sourcePath.endsWith('.opening'))){assert.ok(report.sources.some(source=>source.id===opening.id));assert.equal(context.references.some(row=>row.id===opening.id),false);assert.ok(report.omissions.some(row=>row.includes(opening.id)&&row.includes('selected opening')));}
 const {directorQualityVlmTextBudget}=await import('@/lib/qa/vlm-critic');assert.ok(Buffer.byteLength(input.text)<=directorQualityVlmTextBudget('cut',input.images));
});


test('coverage packs every exact requirement by actual byte allowance without truncating authored words',async()=>{
 const f=fixture(),quotes=Array.from({length:6},(_,index)=>(`Beat ${index+1}: The keeper turns the fixed mechanism and the warm light reaches the open water while both subjects remain visible.`).padEnd(147,'.')),still='The complete room and both subjects remain visible. '.repeat(16),motion='The keeper turns the mechanism and the lamp lights amber. '.repeat(14);
 f.project={...f.project,treatment:quotes.join(' '),shots:Array.from({length:4},(_,index)=>({...f.project.shots[0],id:`packing-shot-${index}`,index:index+1,keyframe:null,clip:null,clipRunId:null,clipEdit:null,prompt:still,stillDirection:{version:1,exactInstruction:still,inputs:[]},motionPrompt:motion}))};
 const calls=[],engine=createDirectorQualityReviewEngine({...f.deps,pass:async input=>{calls.push(input);const value={requirements:input.kind==='requirements'?quotes.map((quote,index)=>({sourceId:input.sources[0].id,quote,feature:('Required beat '+index+': '+quote).slice(0,120),category:'story-beat',shotIds:[]})):[],findings:[]};return {rawResponse:JSON.stringify(value),value,durationMs:0,model:'synthetic-full-source-packing',estimatedInputTokens:0};}});
 const review=await engine.execute(await engine.prepare(f.project.id,'coverage'),{requestId:'coverage-source-packing'}),coverage=calls.filter(row=>row.kind==='coverage');assert.ok(coverage.length>1,'oversized six-requirement context must split before inference');const contexts=coverage.map(row=>JSON.parse(row.text)),ids=contexts.flatMap(row=>row.requirements.map(requirement=>requirement.id));assert.equal(ids.length,6);assert.equal(new Set(ids).size,6);assert.deepEqual(new Set(ids),new Set(review.requirements.filter(row=>row.category==='story-beat').map(row=>row.id)));const {directorQualityVlmTextBudget}=await import('@/lib/qa/vlm-critic');
 for(const [index,context] of contexts.entries()){assert.ok(context.requirements.length<=6);assert.ok(Buffer.byteLength(coverage[index].text)<=directorQualityVlmTextBudget('coverage',[]));assert.equal(context.authored.length,4);for(const shot of context.authored){assert.equal(shot.sources[0].text,still);assert.equal(shot.sources[1].text,motion);}for(const requirement of context.requirements)assert.ok(quotes.includes(requirement.quote));}assert.equal(review.passes.some(row=>row.kind==='coverage'&&row.status==='failed'),false);
});

// DECODING AHEAD (2026-11-19). A whole-take Shot (no retained cut) is decoded for its duration; the preparation now
// starts those decodes three at a time in Shot order while its in-order loop reads everything else, and each decode is
// remembered by the clip's content hash. The packet must be exactly the packet the one-at-a-time loop produced.
function wholeTakes(count,{failAt=null,unbound=null,laterFirst=true,slowAt=null}={}){
 const sha=index=>index.toString(16).padStart(64,'c');
 const shots=Array.from({length:count},(_,index)=>({...mkShot({id:`take-${index}`,index:index+1,label:`Take ${index+1}`}),clip:ref(`take-${index}.mp4`),clipRunId:`run-${index}`,fps:24,motionPrompt:`Take ${index+1} moves.`}));
 const project=mkProject(shots,{id:'whole-take-project',name:'Whole takes',treatment:'Seven takes.'});
 const receipt=runId=>{const index=Number(runId.split('-')[1]);return index===unbound?null:{status:'available',runId,run:{id:runId,projectId:project.id,shotId:`take-${index}`,status:'succeeded'},evidenceEpoch:'e',links:{intent:{latestEvent:null},'declared-bindings':{latestEvent:null}},artifacts:{inputs:[],outputs:[{identity:{sha256:sha(index)}}]},history:[]};};
 const log={calls:[],active:0,peak:0};
 const clipInfo=async(clipRef,identity)=>{
  const index=Number(clipRef.filename.match(/take-(\d+)/)[1]);
  assert.equal(identity.sha256,sha(index),'each decode is handed the hash this preparation took of those bytes');
  log.calls.push(index);log.active++;log.peak=Math.max(log.peak,log.active);
  // Later Shots answer first: the packet must still be built in Shot order.
  await new Promise(resolve=>setTimeout(resolve,index===slowAt?80:(laterFirst?count-index:index+1)*3));
  log.active--;
  if(index===failAt)throw new Error(`clip has no decodable video: take-${index}.mp4`);
  return {seconds:4+index/8,width:960,height:544};
 };
 const deps={getProject:async()=>structuredClone(project),planning:async()=>[],now:()=> '2026-11-19T12:00:00.000Z',receipt,clipInfo,
  identify:async r=>({sha256:sha(Number(r.filename.match(/take-(\d+)/)[1])),byteLength:100})};
 return {deps,log,project};
}
test('whole takes are decoded ahead three at a time and the packet is the one-at-a-time packet',async()=>{
 const f=wholeTakes(7),packet=await createDirectorQualityReviewEngine(f.deps).prepare(f.project.id,'movie');
 assert.equal(f.log.peak,3,'no more than three decodes at once, and more than one');
 assert.deepEqual(f.log.calls,[0,1,2,3,4,5,6],'started in Shot order, each once');
 assert.equal(f.log.active,0,'nothing is still decoding when the packet is returned');
 let start=0;
 for(const [index,shot] of packet.shots.entries()){
  const seconds=4+index/8;
  assert.equal(shot.retainedSeconds,seconds);assert.equal(shot.totalFrames,Math.round(seconds*24));assert.equal(shot.outFrame,shot.totalFrames);
  assert.equal(shot.movieStartSeconds,start,'the running movie time follows Shot order');start+=seconds;
 }
 assert.deepEqual(packet.omissions.filter(text=>/no explicit retained frame cut/.test(text)).map(text=>text.match(/^Shot (\d+)/)[1]),['1','2','3','4','5','6','7']);
 // Whichever decode answers first, the packet is the same bytes.
 const earlier=wholeTakes(7,{laterFirst:false}),other=await createDirectorQualityReviewEngine(earlier.deps).prepare(earlier.project.id,'movie');
 assert.equal(other.sourceSha,packet.sourceSha);assert.deepEqual(other,packet);
});
test('a decode that fails is that Shot\'s omission in its place, and an unbound take still finishes before the packet returns',async()=>{
 // The last take has no matching receipt, so the loop refuses it without waiting for its (slow) decode.
 const f=wholeTakes(5,{failAt:2,unbound:4,slowAt:4}),packet=await createDirectorQualityReviewEngine(f.deps).prepare(f.project.id,'movie');
 assert.deepEqual(f.log.calls,[0,1,2,3,4]);
 assert.equal(f.log.active,0,'a decode started for a take the loop then refused is finished, not left running');
 const shot=n=>packet.shots[n];
 assert.equal(shot(2).artifactSha256,null);assert.equal(shot(2).retainedSeconds,null);
 assert.ok(packet.omissions.includes('Shot 3: clip has no decodable video: take-2.mp4'));
 assert.equal(shot(4).artifactSha256,null);assert.ok(packet.omissions.includes('Shot 5: Selected clip has no matching completed project/Shot Run receipt.'));
 const order=packet.omissions.map(text=>Number(text.match(/^Shot (\d+)/)?.[1])).filter(Boolean);
 assert.deepEqual(order,[...order].sort((a,b)=>a-b),'omissions stay in Shot order');
 assert.equal(shot(3).movieStartSeconds,(4+0/8)+(4+1/8),'a failed take adds no movie time');
 assert.equal(shot(4).movieStartSeconds,(4+0/8)+(4+1/8)+(4+3/8));
});
