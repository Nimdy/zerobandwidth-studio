import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {register} from 'node:module';
import {mkProject,mkShot,ref} from './helpers.mjs';
const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),'director-cut-owner-')),data=path.join(sandbox,'data'),output=path.join(sandbox,'output');
process.env.ZB_TEST_PROJECT_DATA_DIR=data;process.env.ZB_TEST_INGREDIENTS_DATA_DIR=data;process.env.COCKPIT_DB_PATH=path.join(data,'cockpit.db');process.env.COMFY_OUTPUT_DIR=output;
await fs.mkdir(data,{recursive:true});await fs.mkdir(output,{recursive:true});
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const store=await import('@/lib/projects/store'),director=await import('@/lib/projects/director'),commands=await import('@/lib/director/cut-commands');
const timeline=await import('@/lib/projects/timeline-edit-server'),authority=await import('@/lib/projects/timeline-edit-authority');
const {resolveFfmpeg}=await import('@/lib/comfy/ffmpeg');
const {cockpitDb}=await import('@/lib/server/sqlite');
const {createRenderStageJob,updateJob}=await import('@/lib/projects/gpu-job-store');
const exec=promisify(execFile);
after(()=>fs.rm(sandbox,{recursive:true,force:true}));
let sample;
async function sampleBytes(){
  if(!sample)sample=(async()=>{const file=path.join(sandbox,'synthetic-cfr.mp4');
    await exec(await resolveFfmpeg(),['-hide_banner','-loglevel','error','-nostdin','-n','-f','lavfi','-i','testsrc2=size=64x64:rate=24','-frames:v','217','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-movflags','+faststart',file],{timeout:30000});
    return fs.readFile(file);})();
  return sample;
}
async function fixture(){
  const projectId=randomUUID(),bytes=await sampleBytes(),shots=[];
  for(let index=1;index<=4;index++){
    const id=randomUUID(),clip=ref(`${id}.mp4`,'synthetic-cut-takes');await fs.mkdir(path.join(output,clip.subfolder),{recursive:true});await fs.writeFile(path.join(output,clip.subfolder,clip.filename),bytes);
    shots.push({...mkShot({id,index,label:`Synthetic take ${index}`,prompt:`Accepted instruction ${index}.`,clip}),clipRunId:randomUUID(),durationSeconds:9,fps:24,motionPrompt:`Existing motion ${index}.`,updatedAt:'2026-10-21T12:00:00.000Z'});
  }
  const project=mkProject(shots,{id:projectId,kind:'visual',castPolicy:'none',fps:24,targetDurationSeconds:36,finalCutApproved:false});
  await fs.writeFile(path.join(data,'db.json'),JSON.stringify({projects:[project],__itemsMigrated:true}));
  return {projectId,shots,async current(){return store.getProjectReadOnly(projectId);}};
}
async function review(f){
  const messageId=randomUUID(),value=await commands.readDirectorCutReview(await f.current(),messageId);
  await director.appendDirectorMessage(f.projectId,{role:'assistant',shotId:null,shotLabel:null,text:'Review these exact decoded takes.',conversation:{kind:'reply',source:'system',cutReview:value}},undefined,{id:messageId});
  return value;
}
async function request(f,shown,text,changes={}){
  const requestId=randomUUID(),body={requestId,text,...(shown?{cutReview:{messageId:shown.messageId,sourceSha256:shown.sourceSha256}}:{}),...changes};
  const recorded=director.beginDirectorRequest(f.projectId,requestId,body),artist=await director.appendDirectorMessage(f.projectId,{role:'user',shotId:null,shotLabel:null,text,conversation:{kind:'reply',source:'agent'}},undefined,{id:`${recorded.id}:user`});
  return {projectId:f.projectId,requestId,userMessageId:artist.id,assistantMessageId:`${recorded.id}:assistant`,command:commands.typedDirectorCutCommand(text,shown)};
}
const keep='As the simulated filmmaker, Keep only the first 4.5 seconds of Shot 1 at 1×.';
const stripEdit=project=>project.shots.map(({clipEdit,updatedAt,...shot})=>shot);

test('ordinary cut requests share one intent predicate, exact displayed source, and native-frame duration arithmetic',async()=>{
  const f=await fixture(),shown=await review(f);
  assert.deepEqual(commands.typedDirectorCutCommand('As the simulated filmmaker, Show me the current cut.'),{kind:'review-cut'});
  for(const text of ['Show me the current cut.','Use this exact cut.',keep,'Trim Shot 1 to the first 4.5 seconds at 1x.','Export this exact provisional cut.']){
    assert.equal(commands.directorCutCommandRequested(text),true);
  }
  for(const text of ['Should I export this exact cut?','Do not use this exact cut.','Maybe keep only the first 4.5 seconds of Shot 1.','Export this exact cut and render another clip.']){
    assert.equal(commands.directorCutCommandRequested(text),false);assert.equal(commands.typedDirectorCutCommand(text,shown),null);
  }
  assert.throws(()=>commands.typedDirectorCutCommand(keep),/show.*current cut/i);
  assert.throws(()=>commands.typedDirectorCutCommand(keep,shown),/use.*exact cut first/i);
  assert.equal(shown.edits.length,4);assert.equal(shown.totalSeconds,868/24);assert.equal(shown.edits[0].number,1);
  assert.equal(shown.edits[0].edit.source.frameCount,217);assert.equal(shown.edits[0].edit.source.fpsNumerator,24);assert.equal(shown.edits[0].edit.source.fpsDenominator,1);
});

test('actual shared timeline owners save first108frames at1x and preserve all takes, instructions, seeds and Run history',async()=>{
  const f=await fixture(),before=await f.current();let shown=await review(f);
  const input=await request(f,shown,'As the simulated filmmaker, Use this exact cut.');
  const enabled=await commands.executeDirectorCutCommand(input);assert.equal(enabled.project.timelineEditMode.fps,24);
  shown=await review(f);const trim=commands.typedDirectorCutCommand(keep,shown);
  assert.equal(trim.inFrame,0);assert.equal(trim.outFrame,108);assert.equal(trim.holdFrames,0);
  await commands.executeDirectorCutCommand(await request(f,shown,keep));
  const current=await f.current();assert.deepEqual(stripEdit(current),stripEdit(before));
  assert.equal(current.shots[0].clipEdit.outFrame,108);assert.equal(current.shots[0].clipEdit.holdFrames,0);
  for(const shot of current.shots.slice(1)){assert.equal(shot.clipEdit.inFrame,0);assert.equal(shot.clipEdit.outFrame,217);assert.equal(shot.clipEdit.holdFrames,0);}
  const final=await review(f);assert.equal(final.totalSeconds,31.625);assert.equal(final.source.shots.length,4);
  const entries=await director.readDirectorMessages(f.projectId,1000);assert.ok(entries.filter(row=>row.role==='user').every(row=>row.conversation.source==='agent'));
  assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM cockpit_jobs WHERE project_id=?').get(f.projectId).n,0);
  assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM room_passes WHERE project_id=?').get(f.projectId).n,0);
});

test('enable and trim lost-ack recovery observe exact committed results without another write or overwriting a later edit',async()=>{
  const f=await fixture();let shown=await review(f),enables=0,trims=0;
  const deps={enableCut:async(...args)=>{enables++;return timeline.enableProjectTimelineEdit(...args);},saveTrim:async(...args)=>{trims++;return timeline.saveShotTimelineEdit(...args);}};
  const enable=await request(f,shown,'Use this exact cut.');await commands.executeDirectorCutCommand(enable,deps);const enabled=await f.current();
  assert.equal((await commands.executeDirectorCutCommand({...enable,recovering:true},deps)).replayed,true);assert.equal(enables,1);assert.deepEqual(await f.current(),enabled);
  shown=await review(f);const trim=await request(f,shown,keep);await commands.executeDirectorCutCommand(trim,deps);const committed=await f.current();
  assert.equal((await commands.executeDirectorCutCommand({...trim,recovering:true},deps)).replayed,true);assert.equal(trims,1);assert.deepEqual(await f.current(),committed);
  const shot=committed.shots[0],later={...shot.clipEdit,outFrame:96};
  const response=await timeline.saveShotTimelineEdit(f.projectId,shot.id,{expected:authority.shotTimelineEditExpected(shot,committed.timelineEditMode),edit:later});assert.equal(response.status,200);
  const after=await f.current();await assert.rejects(commands.executeDirectorCutCommand({...trim,recovering:true},deps),/cannot reapply|later decision/i);assert.deepEqual(await f.current(),after);assert.equal(trims,1);
});

test('changed Run at the same filename, changed bytes, forged wording and wrong review fail before any canonical edit',async()=>{
  for(const change of ['run','bytes','wording','binding']){
    const f=await fixture(),shown=await review(f),input=await request(f,shown,'Use this exact cut.');
    if(change==='run')await store.updateShot(f.projectId,f.shots[0].id,{clipRunId:randomUUID()});
    if(change==='bytes')await fs.appendFile(path.join(output,f.shots[0].clip.subfolder,f.shots[0].clip.filename),'Changed after verified review.');
    if(change==='wording')input.command={kind:'export-exact-cut',reviewMessageId:shown.messageId,sourceSha256:shown.sourceSha256};
    if(change==='binding'){const requestId=randomUUID(),body={requestId,text:'Use this exact cut.',cutReview:{messageId:shown.messageId,sourceSha256:'f'.repeat(64)}};const recorded=director.beginDirectorRequest(f.projectId,requestId,body),artist=await director.appendDirectorMessage(f.projectId,{role:'user',shotId:null,shotLabel:null,text:body.text},undefined,{id:`${recorded.id}:user`});input.requestId=requestId;input.userMessageId=artist.id;}
    const before=await f.current();await assert.rejects(commands.executeDirectorCutCommand(input),/changed|matches|match|differs|freeze|first/i,change);assert.deepEqual(await f.current(),before);
  }
});

test('lost-ack cut read returns the exact already-recorded review even after later media changes',async()=>{
  const f=await fixture(),input=await request(f,null,'As the simulated filmmaker, Show me the current cut.'),first=await commands.executeDirectorCutCommand(input);
  await director.appendDirectorMessage(f.projectId,{role:'assistant',shotId:null,shotLabel:null,text:first.text,conversation:{kind:'reply',source:'system',cutReview:first.cutReview}},undefined,{id:input.assistantMessageId});
  await store.updateShot(f.projectId,f.shots[0].id,{clipRunId:randomUUID()});const current=await f.current();
  const recovered=await commands.executeDirectorCutCommand({...input,recovering:true},{previewCut:()=>assert.fail('An issued read must not silently refresh its immutable packet after lost ack.')});
  assert.equal(recovered.replayed,true);assert.deepEqual(recovered.cutReview,first.cutReview);assert.equal(recovered.text,first.text);assert.deepEqual(await f.current(),current);
  assert.notEqual(current.shots[0].clipRunId,recovered.cutReview.edits[0].edit.source.clipRunId,'the historical preview remains distinct from the route latest-state DTO');
});

test('same-result recovery still verifies media bytes, and an uncommitted pending request cannot perform a new cut edit',async()=>{
  const f=await fixture(),shown=await review(f),input=await request(f,shown,'Use this exact cut.');
  await assert.rejects(commands.executeDirectorCutCommand({...input,recovering:true}),/no exact matching committed/i);
  await commands.executeDirectorCutCommand(input);const before=await f.current();
  await fs.appendFile(path.join(output,f.shots[0].clip.subfolder,f.shots[0].clip.filename),'Different same-path bytes after commit.');
  await assert.rejects(commands.executeDirectorCutCommand({...input,recovering:true}),/no longer matches|changed/i);assert.deepEqual(await f.current(),before);
});

test('seconds trims refuse fractional native frames, wrong Shot and out-of-range requests without clamping',async()=>{
  const f=await fixture(),initial=await review(f);await commands.executeDirectorCutCommand(await request(f,initial,'Use this exact cut.'));const shown=await review(f),before=await f.current();
  for(const [text,error]of [['Keep only the first 4.51 seconds of Shot 1.',/between source frames/],['Keep only the first 10 seconds of Shot 1.',/outside/],['Keep only the first 4.5 seconds of Shot 5.',/absent/]])assert.throws(()=>commands.typedDirectorCutCommand(text,shown),error);
  assert.deepEqual(await f.current(),before);
});

test('real shared maintenance refuses a cut conversion during active work without making a second job',async()=>{
  const f=await fixture(),shown=await review(f),input=await request(f,shown,'Use this exact cut.'),job=createRenderStageJob({projectId:f.projectId,shotId:f.shots[0].id,stage:'clip'}),before=await f.current();
  try{await assert.rejects(commands.executeDirectorCutCommand(input),/active|work|wait/i);assert.deepEqual(await f.current(),before);}
  finally{updateJob(job.id,{status:'failed',error:'Synthetic maintenance guard fixture; no worker or GPU execution.'});}
});

test('export uses frozen exact cut and stable request identity, reports simulated actor and never claims owner acceptance',async()=>{
  const f=await fixture(),initial=await review(f);await commands.executeDirectorCutCommand(await request(f,initial,'Use this exact cut.'));const shown=await review(f),input=await request(f,shown,'As the simulated filmmaker, Export this exact provisional cut.'),calls=[];
  const deps={exportCut:async(...args)=>{calls.push(args);return {ref:ref('provisional.mp4',`export/synthetic/${args[2].exportId}`),clipCount:4};}};
  const result=await commands.executeDirectorCutCommand(input,deps);assert.equal(result.export.actor,'agent');assert.equal(result.export.clipCount,4);assert.equal(result.export.sourceSha256,shown.sourceSha256);assert.equal(result.export.exportId,commands.directorCutExportId(f.projectId,input.requestId));
  assert.deepEqual(calls[0][2].expectedSource,shown.exportSource);assert.equal(calls[0][2].observeOnly,false);assert.match(result.text,/No owner's visual KEEP or release approval/i);
  const replay=await commands.executeDirectorCutCommand({...input,recovering:true},deps);assert.equal(replay.export.exportId,result.export.exportId);assert.equal(calls[1][2].observeOnly,true);
  assert.equal((await f.current()).finalCutApproved,false);
});
