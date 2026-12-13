import {test,after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {mkProject,mkShot,ref} from "./helpers.mjs";
import {artistDirection} from "./artist-direction-fixture.mjs";

const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),"director-motion-save-")),data=path.join(sandbox,"data"),output=path.join(sandbox,"output");
process.env.ZB_TEST_PROJECT_DATA_DIR=data;process.env.ZB_TEST_INGREDIENTS_DATA_DIR=data;process.env.COCKPIT_DB_PATH=path.join(data,"cockpit.db");process.env.COMFY_OUTPUT_DIR=output;
await fs.mkdir(data,{recursive:true});await fs.mkdir(output,{recursive:true});
const store=await import("@/lib/projects/store"),director=await import("@/lib/projects/director");
const {issueLtxI2vPromptCandidate}=await import("@/lib/projects/prompt-candidate-server");
const {createRenderStageJob,updateJob}=await import("@/lib/projects/gpu-job-store");
const {cockpitDb}=await import("@/lib/server/sqlite");
const commands=await import("@/lib/director/motion-commands");
const badDrafts=JSON.parse(await fs.readFile(new URL("./fixtures/director-motion-field-authoring-failures.json",import.meta.url),"utf8")).drafts;
after(()=>fs.rm(sandbox,{recursive:true,force:true}));
const fields={initialFraming:{mode:"source-owned"},action:{mode:"text",text:"The human lowers into a crouch while extending one hand toward the crystal, stopping with a visible gap before contact. The light form hovers separately to the crystal's right. The cracked crystal stays fixed in the fractured floor."},interaction:{mode:"not-applicable"},performance:{mode:"not-applicable"},camera:{mode:"text",text:"The framing preserves both subjects and the central crystal."},audio:{mode:"not-applicable"},atmosphere:{mode:"source-owned"}};

async function fixture(sourceFields=fields,kind="visual"){
  const projectId=randomUUID(),shotId=randomUUID(),keyframe=ref(`${shotId}.png`,"motion-save-sources"),file=path.join(output,keyframe.subfolder,keyframe.filename);
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,"Immutable synthetic opening bytes; no generation or visual approval.");
  const at="2026-10-20T12:00:00.000Z",shot={...mkShot({id:shotId,index:3,label:"Synthetic crouch",prompt:"The accepted opening instruction.",keyframe}),motionPrompt:"The human stands separately from the hovering light form.",stillDirection:artistDirection([],"The accepted human, light form and crystal arrangement."),updatedAt:at};
  const other={...mkShot({id:randomUUID(),index:4,label:"Synthetic following action",prompt:"Following source stays unchanged."}),motionPrompt:"The following physical action.",updatedAt:at};
  const project=mkProject([shot,other],{id:projectId,name:"Synthetic Director motion save test",kind,castPolicy:"none",updatedAt:at});
  await fs.writeFile(path.join(data,"db.json"),JSON.stringify({projects:[project],__itemsMigrated:true}));
  const issued=await issueLtxI2vPromptCandidate(projectId,shotId,{fields:sourceFields});assert.equal(issued.outcome,"issued");
  const message=await director.appendDirectorMessage(projectId,{role:"assistant",shotId,shotLabel:shot.label,text:"Review this exact motion proposal before saving.",conversation:{kind:"reply",source:"planner",motionCandidate:issued.candidate}});
  const binding={messageId:message.id,candidateId:issued.candidate.id,candidateSha256:issued.candidate.candidateSha256,shotId};
  const command={kind:"save-motion-candidate",...binding};
  async function request(text="Yes, save this exact motion proposal.",changes={}){
    const requestId=randomUUID(),body=JSON.parse(JSON.stringify({requestId,text,shotId,motionCandidate:binding,...changes}));
    const recorded=director.beginDirectorRequest(projectId,requestId,body);
    const user=await director.appendDirectorMessage(projectId,{role:"user",shotId,shotLabel:shot.label,text},undefined,{id:`${recorded.id}:user`});
    return {projectId,requestId,userMessageId:user.id,command};
  }
  return {project,projectId,shot,other,shotId,file,candidate:issued.candidate,message,binding,command,request};
}

test("natural Save is explicit, candidate-bound and distinct from approval, questions, declines and feedback",async()=>{
  const f=await fixture(),snapshot={messages:[f.message]};
  for(const text of ["Yes, save this exact motion proposal.","Save that.","Please save it.","I approve this motion instruction; save it."]){
    assert.equal(commands.directorMotionSaveRequested(text),true);
    assert.deepEqual(commands.typedDirectorMotionCommand(text,snapshot,f.shotId,f.binding),f.command);
  }
  for(const text of ["Approved.","Looks good.","Should I save that?","How do I save that?","Save that?","Save that if it is valid.","Maybe save that.","Save that later.","Save that only after I approve.","Yes, save that, maybe.","Do not save that.","Please don’t save that.","Please fix that.","Save this story.","Save this image.","Save Shot 4 still.","Save the project.","Save that location.","Save the character.","Save the new style.","Save this pitch.","Save the clip."]){
    assert.equal(commands.directorMotionSaveRequested(text),false,text);
    assert.equal(commands.typedDirectorMotionCommand(text,snapshot,f.shotId,f.binding),null,text);
  }
  assert.equal(commands.directorMotionSaveRequested("Yes."),false);
  assert.throws(()=>commands.typedDirectorMotionCommand("Yes.",snapshot,f.shotId,f.binding,"unrelated-film-question"),/could refer to either|name the decision/i);
  assert.equal(commands.typedDirectorMotionCommand("Yes.",snapshot,f.shotId),null,"Film assent retains its existing owner when no motion preview is being answered");
  assert.throws(()=>commands.typedDirectorMotionCommand("Save that.",snapshot,f.shotId),/exact identity|current motion proposal/i);
  assert.deepEqual(commands.typedDirectorMotionCommand("Save that.",snapshot,f.shotId,undefined,f.message.id),f.command);
  assert.throws(()=>commands.typedDirectorMotionCommand("Save that and render it.",snapshot,f.shotId,f.binding),/separately|generation/i);
  assert.throws(()=>commands.typedDirectorMotionCommand("Save that and revise it.",snapshot,f.shotId,f.binding),/separately|corrections/i);
  assert.deepEqual(commands.typedDirectorMotionCommand("Save that. Do not render.",snapshot,f.shotId,f.binding),f.command);
  assert.throws(()=>commands.parseDirectorMotionCommand({...f.command,prompt:"Smuggled replacement text."}),/exact displayed/i);
});

test("explicit conversational Save uses the real Guided owner, preserves the opening and returns the next review action",async()=>{
  const f=await fixture(),before=await store.getProjectReadOnly(f.projectId),input=await f.request();
  const saved=await commands.executeDirectorMotionCommand(input),current=await store.getProjectReadOnly(f.projectId),shot=current.shots.find(row=>row.id===f.shotId);
  assert.equal(saved.outcome,"accepted");assert.equal(shot.motionPrompt,f.candidate.motionPrompt);assert.equal(shot.prompt,before.shots[0].prompt);
  assert.deepEqual(shot.keyframe,before.shots[0].keyframe);assert.deepEqual(shot.stillDirection,before.shots[0].stillDirection);assert.equal(shot.seed,before.shots[0].seed);
  assert.deepEqual(current.shots.find(row=>row.id===f.other.id),before.shots[1]);
  assert.equal(shot.promptAuthorship.candidateId,f.candidate.id);assert.equal(saved.source.exactPromptSha256,f.candidate.exactPromptSha256);
  assert.match(saved.text,/exact motion instruction is saved/i);assert.match(saved.text,/no GPU authorization/i);
  assert.equal(saved.nextAction.kind,"review-bounded-motion-test");assert.equal(saved.nextAction.requiresGPUAuthorization,true);
  const replay=await commands.executeDirectorMotionCommand(input);
  assert.equal(replay.outcome,"already-accepted");assert.deepEqual(replay.shot,shot);
  const next=await commands.readDirectorSavedMotionNextStep(await store.getProjectReadOnly(f.projectId),f.shotId,f.binding);
  assert.equal(next.candidateId,f.candidate.id);assert.equal(next.nextAction.requiresGPUAuthorization,true);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.projectId).n,0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.projectId).n,0);
});

test("simulated filmmaker Save retains the exact candidate and never grants visual or GPU approval",async()=>{
  const f=await fixture(),text="As the simulated filmmaker, save this exact motion instruction.";
  assert.equal(commands.directorMotionSaveRequested(text),true);
  assert.deepEqual(commands.typedDirectorMotionCommand(text,{messages:[f.message]},f.shotId,f.binding),f.command);
  const saved=await commands.executeDirectorMotionCommand(await f.request(text));
  assert.equal(saved.outcome,"accepted");
  assert.equal(saved.shot.motionPrompt,f.candidate.motionPrompt);
  assert.equal(saved.nextAction.requiresGPUAuthorization,true);
  assert.equal(commands.directorMotionSaveRequested("As the simulated filmmaker, should I save this motion instruction?"),false);
  assert.equal(commands.directorMotionSaveRequested("As the simulated filmmaker, do not save this motion instruction."),false);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.projectId).n,0);
});

test("contextual identity alone cannot save, and an explicitly named other Shot is refused",async()=>{
  const f=await fixture(),before=await store.getProjectReadOnly(f.projectId);
  await assert.rejects(commands.executeDirectorMotionCommand(await f.request("Looks good.")),/explicitly request saving/i);
  await assert.rejects(commands.executeDirectorMotionCommand(await f.request("Save Shot 4 motion.")),/another Shot/i);
  await assert.rejects(commands.executeDirectorMotionCommand(await f.request("Save that.",{motionCandidate:undefined})),/does not freeze/i);
  await assert.rejects(commands.executeDirectorMotionCommand({...await f.request(),command:{...f.command,candidateSha256:"f".repeat(64)}}),/exact motion proposal|freeze/i);
  assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
});

test("both historical duplicate-camera proposals remain intact and are refused rather than rewritten or saved",async()=>{
  for(const observed of badDrafts){
    const f=await fixture(observed.fields),before=await store.getProjectReadOnly(f.projectId);
    await assert.rejects(commands.executeDirectorMotionCommand(await f.request()),/repeated.*camera sentence/i);
    assert.deepEqual((await store.readStoredLtxI2vPromptCandidate(f.candidate.id)).candidate,f.candidate);
    assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
  }
});

test("source-prompt edits, image byte drift and stored-candidate tampering reach and fail the existing acceptance checks",async()=>{
  for(const change of [async f=>store.updateShot(f.projectId,f.shotId,{motionPrompt:"A later producer edit."}),async f=>fs.writeFile(f.file,"Different bytes at the same selected image locator."),async f=>{
    const db=JSON.parse(await fs.readFile(path.join(data,"db.json"),"utf8"));db.promptCandidates[0].sourceFields.action.text="Unhashed replacement action.";await fs.writeFile(path.join(data,"db.json"),JSON.stringify(db));
  }]){
    const f=await fixture(),input=await f.request();await change(f);const before=await store.getProjectReadOnly(f.projectId);
    await assert.rejects(commands.executeDirectorMotionCommand(input),/changed|disagrees|missing|malformed/i);
    assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
  }
});

test("a newer displayed proposal supersedes the approval target without rebinding it",async()=>{
  const f=await fixture(),input=await f.request(),next=await issueLtxI2vPromptCandidate(f.projectId,f.shotId,{fields:{...fields,action:{mode:"text",text:"The human pauses beside the fixed crystal."}}});
  assert.equal(next.outcome,"issued");
  await director.appendDirectorMessage(f.projectId,{role:"assistant",shotId:f.shotId,shotLabel:f.shot.label,text:"A newer unsaved proposal.",conversation:{kind:"reply",source:"planner",motionCandidate:next.candidate}});
  await assert.rejects(commands.executeDirectorMotionCommand(input),/candidate changed/i);
  assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].motionPrompt,f.shot.motionPrompt);
});

test("active Run admission is refused through the existing scoped source-mutation guard",async()=>{
  const f=await fixture(),input=await f.request(),job=createRenderStageJob({projectId:f.projectId,shotId:f.shotId,stage:"clip"});
  try{await assert.rejects(commands.executeDirectorMotionCommand(input),error=>error.status===409&&/Active generation work/i.test(error.message));
    assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].motionPrompt,f.shot.motionPrompt);
  }finally{updateJob(job.id,{status:"failed",error:"Synthetic CPU guard fixture only; no worker execution."});}
});

test("concurrent approvals converge on one accepted pointer and cannot restore an older motion after a later edit",async()=>{
  const f=await fixture(),a=await f.request(),b=await f.request();
  const results=await Promise.all([commands.executeDirectorMotionCommand(a),commands.executeDirectorMotionCommand(b)]);
  assert.deepEqual(results.map(row=>row.outcome).sort(),["accepted","already-accepted"]);
  assert.deepEqual(results[0].shot.promptAuthorship,results[1].shot.promptAuthorship);
  await store.updateShot(f.projectId,f.shotId,{motionPrompt:"A later exact manual motion edit."});
  const before=await store.getProjectReadOnly(f.projectId);
  await assert.rejects(commands.executeDirectorMotionCommand(await f.request()),/revision|source prompt.*changed/i);
  assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
  assert.equal(await commands.readDirectorSavedMotionNextStep(before,f.shotId,f.binding),null);
});


test("a lost chat acknowledgement reconciles the exact already-saved candidate without another save or model call",async context=>{
  context.mock.method(globalThis,"fetch",async()=>new Response("No external services in this isolated replay test",{status:503}));
  const f=await fixture(),input=await f.request();
  // Simulate the shared Save committing before the Director response is recorded.
  await commands.executeDirectorMotionCommand(input);
  const committed=await store.getProjectReadOnly(f.projectId);
  const {POST}=await import("@/app/api/projects/[projectId]/director/route");
  const body={requestId:input.requestId,text:"Yes, save this exact motion proposal.",shotId:f.shotId,motionCandidate:f.binding};
  const post=()=>POST(new Request("http://sandbox/api",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),{params:Promise.resolve({projectId:f.projectId})});
  const recovered=await post(),value=await recovered.json();
  assert.equal(recovered.status,200,JSON.stringify(value));assert.equal(value.operation.outcome,"already-accepted");
  assert.equal(value.operation.candidateId,f.candidate.id);assert.deepEqual(await store.getProjectReadOnly(f.projectId),committed);
  const replay=await(await post()).json();assert.equal(replay.replayed,true);assert.equal(replay.assistantMessage.id,value.assistantMessage.id);
  const messages=await director.readDirectorMessages(f.projectId,1000);
  assert.equal(messages.filter(row=>row.role==="user").length,1);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.projectId).n,0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.projectId).n,0);
});


test("ambiguous yes with an exact motion preview cannot escape to another approval owner in a non-Film project",async context=>{
  context.mock.method(globalThis,"fetch",async()=>new Response("No external services in this isolated assent test",{status:503}));
  const f=await fixture(fields,"music-video"),before=await store.getProjectReadOnly(f.projectId);
  const {POST}=await import("@/app/api/projects/[projectId]/director/route");
  const response=await POST(new Request("http://sandbox/api",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({requestId:randomUUID(),text:"Yes.",shotId:f.shotId,motionCandidate:f.binding,replyToMessageId:"unrelated-film-question"})}),{params:Promise.resolve({projectId:f.projectId})});
  const result=await response.json();assert.equal(response.status,409);assert.match(result.assistantMessage.text,/name the decision|could refer to either/i);
  assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.projectId).n,0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.projectId).n,0);
});

const literalAction="The woman remains beside the mechanical body.  Her hands rest at her sides.\nThe attached spindle stays fixed.";
const literalFraming="The view pulls slowly back from the glass globe, keeping both complete subjects visible.";
const literalRequest=(action=literalAction,framing=literalFraming,shot=3)=>`As the simulated filmmaker, preview motion for Shot ${shot} using these exact action words: “${action}” and these exact framing words: “${framing}”. Do not save or render.`;
async function literalInput(f,text=literalRequest()){
  const requestId=randomUUID(),body={requestId,text,shotId:f.shotId};
  const recorded=director.beginDirectorRequest(f.projectId,requestId,body);
  const artist=await director.appendDirectorMessage(f.projectId,{role:"user",shotId:f.shotId,shotLabel:f.shot.label,text,conversation:{kind:"reply",source:"agent"}},undefined,{id:`${recorded.id}:user`});
  const command=commands.typedDirectorMotionCommand(text,{messages:[f.message]},f.shotId);
  assert.ok(command,"an ordinary two-quote request must resolve before any specialist/model path");
  return {projectId:f.projectId,requestId,userMessageId:artist.id,command,body};
}
const postDirector=async(route,projectId,body)=>route.POST(new Request("http://sandbox/api",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),{params:Promise.resolve({projectId})});
const candidateCount=async()=>JSON.parse(await fs.readFile(path.join(data,"db.json"),"utf8")).promptCandidates.length;

test("ordinary separate action and framing quotations resolve to one closed preview without rewriting the artist's bytes",async()=>{
  const f=await fixture(),command=commands.typedDirectorMotionCommand(literalRequest(),{messages:[f.message]},f.shotId);
  assert.deepEqual(command,{kind:"preview-literal-motion",shotNumber:3,actionText:literalAction,cameraText:literalFraming});
  const {parseDirectorConversationCommand}=await import("@/lib/director/project-conversation-server");
  assert.deepEqual(parseDirectorConversationCommand(command),command);
  for(const text of [literalRequest().replace("As the simulated filmmaker, ",""),literalRequest().replaceAll("“",'"').replaceAll("”",'"')]){
    assert.deepEqual(commands.typedDirectorMotionCommand(text,{messages:[f.message]},f.shotId),command);
  }
  for(const prefix of ["Should I ","Do not "]){
    assert.equal(commands.typedDirectorMotionCommand(prefix+literalRequest().replace("As the simulated filmmaker, ",""),{messages:[f.message]},f.shotId),null);
  }
});

test("real Director POST previews exact artist words, refreshes and saves through the unchanged Guided authority with no inference or GPU Run",async context=>{
  let completions=0;
  context.mock.method(globalThis,"fetch",async(url)=>{if(/(?:chat\/completions|\/completion(?:\?|$)|\/prompt(?:\?|$))/.test(String(url)))completions++;return new Response("No external service in isolated literal-preview test",{status:503});});
  const f=await fixture(),before=await store.getProjectReadOnly(f.projectId),oldCandidate=f.candidate,n=await candidateCount();
  const route=await import("@/app/api/projects/[projectId]/director/route"),body={requestId:randomUUID(),text:literalRequest(),shotId:f.shotId};
  const response=await postDirector(route,f.projectId,body),value=await response.json();
  assert.equal(response.status,200,JSON.stringify(value));
  const candidate=value.assistantMessage.conversation.motionCandidate;
  assert.ok(candidate,"the existing review card must receive an actual stored Guided candidate");
  assert.equal(value.assistantMessage.conversation.source,"agent");assert.equal(value.assistantMessage.roomPassId??null,null);
  assert.equal(candidate.sourceFields.action.text,literalAction);assert.equal(candidate.sourceFields.camera.text,literalFraming);
  assert.equal(candidate.motionPrompt,`${literalAction} ${literalFraming}`);assert.equal(candidate.sourceFields.initialFraming.mode,"source-owned");assert.equal(candidate.sourceFields.atmosphere.mode,"source-owned");
  for(const name of ["interaction","performance","audio"])assert.equal(candidate.sourceFields[name].mode,"not-applicable");
  assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);assert.equal(await candidateCount(),n+1);
  assert.deepEqual((await store.readStoredLtxI2vPromptCandidate(oldCandidate.id)).candidate,oldCandidate);
  const frozen=director.readDirectorMotionDraftRequest(f.projectId,body.requestId).motionDraft;
  assert.equal(frozen.shotId,f.shotId);assert.match(frozen.sourceSha,/^[a-f0-9]{64}$/);assert.equal(frozen.inference,undefined);
  const refreshed=await(await route.GET(new Request("http://sandbox/api"),{params:Promise.resolve({projectId:f.projectId})})).json();
  assert.equal(refreshed.messages.find(row=>row.id===value.assistantMessage.id).conversation.motionCandidate.id,candidate.id);
  const replay=await(await postDirector(route,f.projectId,body)).json();assert.equal(replay.replayed,true);assert.equal(replay.assistantMessage.id,value.assistantMessage.id);assert.equal(await candidateCount(),n+1);
  const binding={messageId:value.assistantMessage.id,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,shotId:f.shotId};
  const savedResponse=await postDirector(route,f.projectId,{requestId:randomUUID(),text:"As the simulated filmmaker, save this exact motion instruction.",shotId:f.shotId,motionCandidate:binding}),saved=await savedResponse.json();
  assert.equal(savedResponse.status,200,JSON.stringify(saved));assert.equal(saved.operation.outcome,"accepted");assert.equal(saved.operation.nextAction.kind,"review-bounded-motion-test");
  const current=await store.getProjectReadOnly(f.projectId);assert.equal(current.shots[0].motionPrompt,candidate.motionPrompt);assert.deepEqual(current.shots[0].keyframe,before.shots[0].keyframe);assert.deepEqual(current.shots[1],before.shots[1]);
  assert.equal(completions,0);assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.projectId).n,0);assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.projectId).n,0);
});

test("literal issue-before-ack recovery returns the one immutable preview after later edits, and stale preview cannot save or call a specialist on retry",async context=>{
  let completions=0;context.mock.method(globalThis,"fetch",async(url)=>{if(/(?:chat\/completions|\/completion(?:\?|$))/.test(String(url)))completions++;return new Response("No external service",{status:503});});
  const f=await fixture(),input=await literalInput(f),n=await candidateCount(),issued=await commands.executeDirectorMotionCommand(input);
  assert.equal(issued.outcome,"issued");assert.ok(issued.motionCandidate);assert.equal(await candidateCount(),n+1);
  await store.updateShot(f.projectId,f.shotId,{motionPrompt:"A later independent manual edit."});
  const changed=await store.getProjectReadOnly(f.projectId),route=await import("@/app/api/projects/[projectId]/director/route");
  const response=await postDirector(route,f.projectId,input.body),recovered=await response.json();
  assert.equal(response.status,200,JSON.stringify(recovered));assert.equal(recovered.assistantMessage.conversation.motionCandidate.id,issued.motionCandidate.id);assert.equal(await candidateCount(),n+1);assert.deepEqual(await store.getProjectReadOnly(f.projectId),changed);
  const candidate=issued.motionCandidate,binding={messageId:recovered.assistantMessage.id,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,shotId:f.shotId};
  const failed=await postDirector(route,f.projectId,{requestId:randomUUID(),text:"Save this exact motion instruction.",shotId:f.shotId,motionCandidate:binding});
  assert.equal(failed.status,409);assert.deepEqual(await store.getProjectReadOnly(f.projectId),changed);
  const retry=await postDirector(route,f.projectId,{...input.body,retry:true});assert.equal(retry.status,409);assert.equal(await candidateCount(),n+1);assert.equal(completions,0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.projectId).n,0);
});

test("literal preview rejects rewritten commands, wrong focused Shots, name leaks and repeated complete camera sentences without changing history",async()=>{
  for(const variation of ["command","wrong-shot","name","duplicate"]){
    const f=await fixture();
    if(variation==="name"){
      const db=JSON.parse(await fs.readFile(path.join(data,"db.json"),"utf8"));db.projects[0].castDescriptors={keeper:{name:"Keeper"}};await fs.writeFile(path.join(data,"db.json"),JSON.stringify(db));
    }
    const text=variation==="wrong-shot"?literalRequest(literalAction,literalFraming,4):variation==="name"?literalRequest("Keeper turns toward the fixed crystal."):variation==="duplicate"?literalRequest(`The woman pauses. ${literalFraming}`):literalRequest();
    const input=await literalInput(f,text),n=await candidateCount(),before=await store.getProjectReadOnly(f.projectId);
    if(variation==="command")input.command={...input.command,actionText:"An unquoted replacement action."};
    await assert.rejects(commands.executeDirectorMotionCommand(input),/recorded|another|focused|name|repeated.*camera sentence/i,variation);
    assert.equal(await candidateCount(),n);assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);assert.deepEqual((await store.readStoredLtxI2vPromptCandidate(f.candidate.id)).candidate,f.candidate);
  }
});

test("source changes before preview issuance fail the existing source-bound issuer rather than silently rebinding",async()=>{
  for(const change of [async f=>store.updateShot(f.projectId,f.shotId,{motionPrompt:"A concurrent later motion edit."}),async f=>fs.writeFile(f.file,"Changed opening bytes at the same file locator.")]){
    const f=await fixture(),input=await literalInput(f),n=await candidateCount();
    await assert.rejects(commands.executeDirectorMotionCommand(input,{issue:async(...args)=>{await change(f);return issueLtxI2vPromptCandidate(...args);}}),/changed|stale/i);
    assert.equal(await candidateCount(),n);assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].promptAuthorship??null,null);
  }
  const f=await fixture(),input=await literalInput(f),{directorMotionDraftSource}=await import("@/lib/director/motion-planning-server"),source=await directorMotionDraftSource(await store.getProjectReadOnly(f.projectId),f.shotId),n=await candidateCount();
  director.bindDirectorMotionDraftRequest(f.projectId,input.requestId,{shotId:f.shotId,sourceSha:source.sourceSha,userMessageId:input.userMessageId});
  await store.updateShot(f.projectId,f.shotId,{motionPrompt:"Changed after request binding but before any candidate."});
  await assert.rejects(commands.executeDirectorMotionCommand(input),/changed|stale|rebound/i);assert.equal(await candidateCount(),n);
});

test("malformed literal requests refuse through actual Chat without falling through to another model completion",async context=>{
  let completions=0;context.mock.method(globalThis,"fetch",async(url)=>{if(/(?:chat\/completions|\/completion(?:\?|$))/.test(String(url)))completions++;return new Response("No external service",{status:503});});
  const f=await fixture(),route=await import("@/app/api/projects/[projectId]/director/route"),before=await store.getProjectReadOnly(f.projectId),n=await candidateCount();
  for(const text of [literalRequest().replace(`“${literalFraming}”`,literalFraming),literalRequest().replace("Do not save or render.","Save and render it."),literalRequest(literalAction,literalFraming,99)]){
    const response=await postDirector(route,f.projectId,{requestId:randomUUID(),text,shotId:f.shotId}),value=await response.json();
    assert.equal(response.status,409,JSON.stringify(value));assert.equal(value.assistantMessage.conversation.motionCandidate,undefined);
  }
  assert.equal(await candidateCount(),n);assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);assert.equal(completions,0);
});
