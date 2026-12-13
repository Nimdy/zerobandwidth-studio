import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/projects/store";
import * as artifacts from "@/lib/projects/planning/artifact-store";
import { filmWordsSource } from "@/lib/projects/planning/film-sources";
import { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages } from "@/lib/projects/planning/film-notes";
import { readDirectorConversation, typedDirectorPlanningCommand, parseDirectorConversationCommand, executeDirectorPlanningCommand } from "@/lib/director/project-conversation-server";
import { cockpitDb } from "@/lib/server/sqlite";

const development = "Develop three Film directions from these accepted Notes. Do not generate concept proof images.";
const failedLiveTurn = "As the simulated filmmaker, develop the three Film directions from these accepted Film Notes so we can choose the look and generate Elira first. Do not generate concept-proof images.";
const agent = text => `As the simulated filmmaker, ${text}`;

async function fixture(context) {
  const network=[];
  context.mock.method(globalThis,"fetch",async(url,init={})=>{
    if(["http://127.0.0.1:8188/models","http://127.0.0.1:8188/system_stats"].includes(String(url))) {
      assert.equal(init.method??"GET","GET");return new Response("No fixture inventory",{status:503});
    }
    network.push(String(url));throw Error("No model, image or video service may run in this CPU fixture.");
  });
  const created=await store.createProject({name:`Accepted Notes continuation ${randomUUID()}`,kind:"visual",castPolicy:"ensemble",directorCastsLibrary:false});
  await store.updateProject(created.id,{treatment:"A human keeper and a solid mechanical companion carry a lamp along a coastal stone passage.",brief:""});
  const project=await store.getProjectReadOnly(created.id),source=filmWordsSource(project);
  const reading=mergeFilmNotesPages(filmNotesPages(source).map(page=>parseFilmNotesPage({version:3,pageId:page.pageId,headings:[],narratives:["L1"],dialogue:[],durations:[],ambiguities:[]},page,source)),source);
  const notes=artifacts.createPlanningDraft({projectId:project.id,kind:"film.notes",key:"",schemaVersion:1,passVersion:"test-accepted-notes",origin:"brain",inputs:{"source.film-words:":reading.notes.sourceSha256},content:reading});
  const snapshot=async()=>readDirectorConversation(await store.getProjectReadOnly(project.id));
  const draft=await snapshot();
  await executeDirectorPlanningCommand(project.id,draft,{kind:"accept-notes",binding:draft.question.binding});
  return {project,notes,snapshot,network};
}

test("ordinary accepted-Notes development becomes one exact text-only planning command instead of advisory prose",async context=>{
  const f=await fixture(context),snapshot=await f.snapshot(),binding=snapshot.question.binding;
  assert.equal(snapshot.question.status,"accepted");
  assert.ok(snapshot.question.allowedCommands.includes("continue-text-planning"));
  for(const text of [development,agent(development),failedLiveTurn]) {
    assert.deepEqual(typedDirectorPlanningCommand(text,snapshot,binding.messageId),{kind:"continue-text-planning",binding});
  }
  const before=await store.getProjectReadOnly(f.project.id),accepted=artifacts.getPlanningArtifact(f.notes.id),calls=[];
  const command=typedDirectorPlanningCommand(agent(development),snapshot,binding.messageId);
  const result=await executeDirectorPlanningCommand(f.project.id,snapshot,command,{accept:async()=>assert.fail("Continuing accepted Notes must not reaccept or rewrite them"),
    correct:async(...args)=>{calls.push(args);return {body:{planningJobId:"one-governed-look-job"}};}});
  assert.deepEqual(calls,[[f.project.id,"film-look",{key:"",note:null}]]);
  assert.equal(result.continuation.status,"queued");assert.equal(result.continuation.planningJobId,"one-governed-look-job");
  assert.deepEqual(artifacts.getPlanningArtifact(f.notes.id),accepted);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id),before);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id,"film.look",""),null);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.project.id).n,0);
  assert.deepEqual(f.network,[]);
});

test("normal Notes and planning acceptance include the same bounded text continuation as Chat's manual alternative",async context=>{
  const f=await fixture(context),accepted=await f.snapshot();
  for(const [stage,text,kind] of [["film-notes","Accept Film Notes.","accept-notes"],["film-design-style","Accept Film style lock.","accept-planning"]]) {
    const question={...accepted.question,binding:{...accepted.question.binding,stage}};
    assert.equal(typedDirectorPlanningCommand(agent(text),{...accepted,question},question.binding.messageId).continueTextPlanning,true,kind);
  }
  const structured=parseDirectorConversationCommand({kind:"accept-notes",binding:accepted.question.binding});
  assert.equal(structured.continueTextPlanning,undefined,"legacy explicit command callers keep their existing opt-in behavior");
});

test("the exact failed live turn remains a text-only directions request despite its future asset purpose and image prohibition",async context=>{
  const f=await fixture(context),snapshot=await f.snapshot();
  assert.deepEqual(typedDirectorPlanningCommand(failedLiveTurn,snapshot,snapshot.question.binding.messageId),{kind:"continue-text-planning",binding:snapshot.question.binding});
});

test("text-only continuation refuses stale, changed, cross-project and unaccepted Notes without another planning or media job",async context=>{
  const f=await fixture(context),snapshot=await f.snapshot(),binding=snapshot.question.binding;
  const command={kind:"continue-text-planning",binding};
  const noQueue={correct:async()=>assert.fail("Invalid source must not reach queuePlanningRun"),accept:async()=>assert.fail("No acceptance is requested")};
  for(const altered of [
    {...command,binding:{...binding,projectId:"another-project"}},
    {...command,binding:{...binding,artifactVersion:binding.artifactVersion+1}},
    {...command,binding:{...binding,contentSha:"f".repeat(64)}},
  ]) await assert.rejects(executeDirectorPlanningCommand(f.project.id,snapshot,altered,noQueue),error=>error.status===409);
  for(const status of ["draft","superseded"]) await assert.rejects(executeDirectorPlanningCommand(f.project.id,{...snapshot,state:{...snapshot.state,artifacts:snapshot.state.artifacts.map(row=>row.id===f.notes.id?{...row,status}:row)}},command,noQueue),error=>error.status===409);
  await assert.rejects(executeDirectorPlanningCommand(f.project.id,{...snapshot,state:{...snapshot.state,artifacts:snapshot.state.artifacts.map(row=>row.id===f.notes.id?{...row,stale:true}:row)}},command,noQueue),error=>error.status===409);
  for(const text of ["Do not develop three Film directions from these accepted Notes.","Should I develop three Film directions from these accepted Notes?","Develop three Film directions from these accepted Notes and generate six images."]) assert.equal(typedDirectorPlanningCommand(text,snapshot,binding.messageId),null,text);
  assert.throws(()=>typedDirectorPlanningCommand(development,snapshot,"old-review"),error=>error.status===409);
});

test("a live authoritative stage table blocks duplicate planning and rejects changed accepted source",async context=>{
  const f=await fixture(context),snapshot=await f.snapshot(),binding=snapshot.question.binding,command={kind:"continue-text-planning",binding};
  const base=snapshot.state.planningStages;
  const waiting=await executeDirectorPlanningCommand(f.project.id,snapshot,command,{table:async()=>({body:{stages:base.map(row=>row.stage==="film-look"?{...row,keys:row.keys.map(key=>({...key,jobs:[{status:"running"}]}))}:row)}}),correct:async()=>assert.fail("Existing planning pass must be observed, not duplicated")});
  assert.equal(waiting.continuation.status,"waiting");assert.match(waiting.continuation.reason,/existing planning pass/i);
  const changed=await executeDirectorPlanningCommand(f.project.id,snapshot,command,{table:async()=>({body:{stages:base.map(row=>row.stage==="film-notes"?{...row,keys:row.keys.map(key=>({...key,acceptedId:"different-notes"}))}:row)}}),correct:async()=>assert.fail("Changed current Notes must not queue")});
  assert.equal(changed.continuation.status,"waiting");assert.match(changed.continuation.reason,/accepted Film Notes.*changed/i);
  assert.deepEqual(f.network,[]);
});
