/**
 * THE SIDEBAR DIRECTOR ANSWERS (#154), through the actual project Director
 * route on a sandbox project and ledger, with the brain replaced by a fake at
 * its HTTP boundary. A question is answered from the context pack, both turns
 * are persisted by the one writer, and the call is a room pass the artist can
 * read back. The header chat's invention guard withholds a bad reply, an
 * offline or failing brain degrades to the program's scripted guidance, the
 * deterministic paths never reach the brain, and no creative field moves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const { POST: propose } = await import("@/app/api/projects/[projectId]/director/proposals/route");
const { stillDirectionExpected } = await import("@/lib/projects/artist-still-direction-authority");
const { parseStoryboardStyleContract } = await import("@/lib/projects/storyboard-style-contract");
const { directorProgram } = await import("@/lib/director/program");
const { DIRECTOR_ADVISOR_ONLY_MESSAGE } = await import("@/lib/director/authority");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { artistDirection } = await import("./artist-direction-fixture.mjs");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { planningSha, planningJsonValue, planningInputsSha, planningInputsWithGuidance } = await import("@/lib/projects/planning/staleness");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");
const { parseFilmLookV1 } = await import("@/lib/projects/planning/film-look-types");
const { parseFilmPlaceV1 } = await import("@/lib/projects/planning/film-design");
const { filmPitchProofBlocks } = await import("@/lib/projects/planning/film-look-proofs");
const { storyboardConceptSourceSha256, storyboardConceptSourceSnapshot } = await import("@/lib/projects/storyboard-concept-contract");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { directorArtifactBinding } = await import("@/lib/director/project-conversation-server");
const { writeLedger } = await import("@/lib/director/service");
const characters = await import("@/lib/projects/character-store");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const { filmLookFixture, filmPlaceFixture, filmStyleFixture } = await import("./film-design-fixture.mjs");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { DIRECTOR_PACK_HEADINGS, DIRECTOR_PROJECT_COUNT_LABELS: COUNT, DIRECTOR_RECORDS_DATA_LEAD } = await import("@/lib/director/pack-labels");
const { planningStageName } = await import("@/lib/projects/planning/planning-card-model");
const { directorFactRequest, readDirectorFacts, renderDirectorFacts } = await import("@/lib/director/project-facts");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");

const BRIEF = "One being of light, one place, one long held breath. Nothing hurries.";
const TREATMENT = "Zero waits at the Ocean of Rings. The rings rise one by one out of black water while she keeps still at the rail.";
const WORLD = "a flat night sea under floating rings";
const INSTRUCTION = "Zero stands at the far rail, lit from below by the rings.\n\nThe water holds still.";
const MOTION = "The rings turn slowly behind her; the camera holds its framing throughout.";

const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function fixture() {
  const created = await store.createProject({ name: "Ocean of Rings", kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: BRIEF, treatment: TREATMENT });
  await store.createStoryboardBoard(created.id, "Rings");
  const look = await store.updateStoryboardBoardStyleContract(created.id, parseStoryboardStyleContract({ world: WORLD, staging: "one figure alone, wide" }));
  assert.equal(look.outcome, "saved");
  const rail = await store.addShot(created.id, { label: "The rail", prompt: "legacy words", motionPrompt: MOTION });
  const pier = await store.addShot(created.id, { label: "The pier", prompt: "the pier" });
  const project = await store.getProject(created.id);
  const saved = await store.commitStillDirection(created.id, rail.id, stillDirectionExpected(project, project.shots.find((shot) => shot.id === rail.id)), artistDirection([], INSTRUCTION));
  assert.equal(saved.outcome, "saved");
  return { id: created.id, rail: saved.project.shots.find((shot) => shot.id === rail.id), pier, context: { params: Promise.resolve({ projectId: created.id }) } };
}

/** Real isolated owners; images and completed ledger records are synthetic fixtures, never GPU work. */
async function filmAwarenessFixture({ findings = [] } = {}) {
  const story = "Mira and Rune enter a deserted observatory. Mira operates the console while Rune watches the latch. The latch releases and the hatch opens. Both enter the dome and discover that the instruments are already turning.";
  const created = await store.createProject({ name: `Observatory continuity ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 40 });
  await store.updateProject(created.id, { brief: story });
  const cast = [];
  for (const [name, form, pronoun] of [["Mira", "a woman", "she"], ["Rune", "a man", "he"]]) {
    const character = await characters.createCharacter({ name, description: "" });
    await characters.updateCharacter(character.id, { castForm: { embodiment: "human", form, pronoun } });
    const ref = await saveOutputFile(`awareness-fixture/${character.id}`, "source.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64"));
    await characters.replaceManagedCharacterReference(character.id, { view: "headshot", ref, expectedCurrent: null });
    await characters.selectCharacterSourceArtifact(character.id, { view: "headshot", expectedRef: ref, expectedSourceSha256: null });
    cast.push(await characters.getCharacter(character.id));
  }
  await store.createStoryboardBoard(created.id, "Observatory board");
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const common = { projectId: project.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner-35b" };
  const notesInput = { ...common, kind: "film.notes", passVersion: "film-notes@4", inputs: { "source.film-words:": reading.notes.sourceSha256 }, content: reading };
  artifacts.createPlanningDraft(notesInput);
  const notes = artifacts.acceptPlanningArtifact(project.id, "film.notes", artifacts.createPlanningDraft(notesInput).id, { decidedBy: "fixture-artist" }).artifact;
  const sceneId = reading.notes.scenes[0].id, versions = [];
  const frameWords = ["the woman and the man approach the observatory hatch", "the woman operates the console while the man watches the latch",
    "the latch retracts into its metal housing", "the heavy hatch opens into the dome", "the woman and the man enter the dome", "the woman and the man observe the instruments already turning"];
  for (let version = 1; version <= 5; version++) {
    const raw = filmLookFixture(sceneId);
    for (const pitch of raw.pitches) {
      pitch.title = pitch.letter === "C" ? "Latch Suspense" : `Observatory ${pitch.letter}`;
      pitch.cast = cast.map(character => ({ characterId: character.id, form: character.castForm.form, why: character.name }));
      pitch.story[0].intention = "The console operation releases the hatch, and both discover instruments already running.";
      pitch.keyFrames = Array.from({ length: pitch.letter === "B" ? 1 : 6 }, (_, at) => {
        const none = at === 2 || at === 3;
        return { ...pitch.keyFrames[0], title: `${pitch.letter} fixture frame ${at + 1}`, presence: none ? "none" : "ensemble", characterId: null,
          ...(none ? {} : { characterIds: cast.map(character => character.id) }), words: pitch.letter === "C" ? frameWords[at] : `A metal hatch viewed from ${pitch.letter === "A" && version === 1 ? "the older" : "the current"} angle ${at + 1}.` };
      });
    }
    const parsed = parseFilmLookV1(raw);assert.equal(parsed.ok, true, parsed.error);
    const note = version === 1 ? "My preference is C — Latch Suspense; this is not acceptance." : "Correct the latch-only insert in Latch Suspense while preserving the source events.";
    const inputs = planningInputsWithGuidance(await filmLookStageDefinition.inputs(await store.getProject(project.id), ""), "film-look", "", note);
    const job = planningJobs.createPlanningJob({ projectId: project.id, stage: "film-look", key: "", inputsSha: planningInputsSha(inputs), passVersion: "film-look@4", note, fresh: true });
    const runnerId = `fixture-runner-${job.id}`;
    const claim = planningJobs.claimNextPlanningJob(runnerId, { stages: ["film-look"], foreignFreshAfter: new Date(0).toISOString() });assert.equal(claim.job.id, job.id);
    const artifact = artifacts.planningTransaction(() => {
      const result = artifacts.insertPlanningArtifactInTransaction({ ...common, kind: "film.look", passVersion: "film-look@4", inputs,
        content: parsed.value, planningJobId: job.id, roomPassId: `fixture-room-${version}`, ...(version === 5 ? { findings } : {}) }, "draft");
      assert.equal(planningJobs.settlePlanningJobInTransaction(job.id, runnerId, { status: "done", artifactId: result.id }), true);
      return result;
    });
    versions.push(artifact);
  }
  const current = versions.at(-1), live = versions.flatMap(artifact => artifact.content.pitches.flatMap(pitch => pitch.keyFrames.map((_, frameIndex) => ({ letter: pitch.letter, frameIndex, blocks: filmPitchProofBlocks(pitch, frameIndex) }))));
  const completedC = [];
  for (const [artifact, letter] of [[versions[0], "A"], [current, "C"]]) {
    const pitch = artifact.content.pitches.find(row => row.letter === letter), prepared = await store.ensureStoryboardPitchProofs(project.id, {
      letter, filmLookArtifactId: artifact.id, frames: pitch.keyFrames.map((_, at) => filmPitchProofBlocks(pitch, at)), words: pitch.logline,
      engine: "z-image-turbo", redraw: false, admitted: () => false, live,
    });
    for (const id of prepared.conceptIds) {
      const concept = (await store.getProject(project.id)).storyboardBoard.concepts.find(row => row.id === id);
      const sourceSha = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(project.id, concept)), runId = randomUUID();
      assert.equal((await store.claimStoryboardConceptRender(project.id, id, runId, sourceSha)).outcome, "claimed");
      const adopted = await store.adoptStoryboardConceptRender(project.id, id, runId, sourceSha, { ref: { filename: `${runId}.png`, subfolder: "synthetic-proof-fixture", type: "output" }, width: 64, height: 64 });
      assert.equal(adopted.outcome, "adopted");
      if (letter === "C") completedC.push({ conceptId: id, letter, frameIndex: concept.pitchFrameIndex, sourceSha, runId, charged: true, admissionStartedAt: null, completed: true });
    }
  }
  const binding = directorArtifactBinding(project.id, "film-look", current);
  const user = await appendDirectorMessage(project.id, { role: "user", shotId: null, shotLabel: null, text: "Authorize only C concept proofs with at most six new images, without accepting a pitch." });
  const authorization = { schema: "director-proof-authorization-v1", authorizationId: `fixture-authorization-${randomUUID()}`, projectId: project.id,
    requestId: "fixture-only-c-six", userMessageId: user.id, binding, letters: ["C"], maxNewRuns: 6, engine: "z-image-turbo", authorizationSha: "",
    status: "completed", usedRuns: 6, members: completedC, artifactId: current.id, plannerJobId: null, error: null, createdAt: user.ts, updatedAt: user.ts };
  authorization.authorizationSha = planningSha(planningJsonValue({ projectId: authorization.projectId, requestId: authorization.requestId,
    userMessageId: authorization.userMessageId, binding, letters: authorization.letters, maxNewRuns: 6, engine: authorization.engine }));
  writeLedger({ id: authorization.authorizationId, kind: "project-proof-authorization", projectId: project.id, title: "Fixture completed C grant", action: authorization, status: "executed", where: "design" });
  await new Promise(resolve => setTimeout(resolve, 2));
  for (let at = 0; at < 12; at++) await appendDirectorMessage(project.id, { role: at % 2 ? "assistant" : "user", shotId: null, shotLabel: null, text: `Discuss the observatory light detail ${at}.` });
  return { id: project.id, story, cast, notes, versions, current, frameWords, binding, authorization, context: { params: Promise.resolve({ projectId: project.id }) } };
}

function filmFacts(completion) {
  const line = completion.messages[0].content.split("\n").find(row => row.startsWith(DIRECTOR_RECORDS_DATA_LEAD));
  assert.ok(line, "the actual 4B system prompt contains the existing owner's grounded Film state, beyond recent turns");
  return JSON.parse(line.slice(DIRECTOR_RECORDS_DATA_LEAD.length));
}

/** Model calls stay separate from the declared, read-only hardware inventory. */
function fakeBrain(context, { online = true, answer = "", completionStatus = 200, countTokens = content => Math.ceil(content.length / 4) } = {}) {
  const seen = { urls: [], completions: [], hardwareReads: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (["http://127.0.0.1:8188/models","http://127.0.0.1:8188/system_stats"].includes(href)) {
      assert.equal(init.method ?? "GET","GET","retrieval cannot submit hardware work");
      seen.hardwareReads.push(href);
      return new Response("Fixture inventory unavailable",{status:503});
    }
    seen.urls.push(href);
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (!online) throw new TypeError("fetch failed");
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(countTokens(JSON.parse(init.body).content)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      seen.completions.push(JSON.parse(init.body));
      if (completionStatus !== 200) return new Response("the brain fell over", { status: completionStatus });
      return Response.json({ choices: [{ message: { content: answer } }] });
    }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}

async function readPass(id, passId) {
  const response = await readPasses(new Request(`http://sandbox/api?passId=${encodeURIComponent(passId)}`), { params: Promise.resolve({ projectId: id }) });
  assert.equal(response.status, 200);
  return (await response.json()).passes;
}

/* The Room Pass record itself, the audit record (S1 delivery): a withheld answer is kept whole here and read back by no surface. */
const auditAnswers = (passId) => cockpitDb().prepare("SELECT answer_text FROM room_passes WHERE pass_id = ? ORDER BY call_index").all(passId).map((row) => row.answer_text);

const ledgerEvidence = (messageId) => JSON.parse(cockpitDb().prepare("SELECT evidence_json FROM director_ledger WHERE id = ?").get(messageId).evidence_json);

test("an explicit motion draft with incomplete selected sources is never answered or repaired by the 4B", async context => {
  const f = await fixture(), before = await store.getProject(f.id);
  const seen = fakeBrain(context, { answer: "A proposed motion instruction." });
  const response = await POST(post({ requestId: `explicit-motion-${randomUUID()}`, shotId: f.rail.id,
    text: "Please prepare a corrected motion instruction for this shot, without rendering or changing its opening image." }), f.context);
  const result = await response.json();
  assert.equal(seen.completions.length, 0, "explicit renderer drafting belongs to the governed specialist owner, never conversational fallback");
  assert.equal(result.assistantMessage.conversation.motionCandidate, undefined);
  assert.match(result.assistantMessage.text, /opening|selected|specialist|DGX/i);
  assert.deepEqual(await store.getProject(f.id), before);
  const snapshot = await (await GET(new Request("http://sandbox/api"), f.context)).json();
  assert.equal(snapshot.state.execution.retryable, false);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n, 0);
});

test("a failed conversational model attempt retries the exact request once, retaining one artist turn and every failed Room",async context=>{
  const f=await fixture(),before=await store.getProject(f.id),input={requestId:`chat-retry-${randomUUID()}`,text:"Recommend one visual framing correction without changing the source story.",shotId:null};
  const bad=fakeBrain(context,{completionStatus:500});
  const first=await(await POST(post(input),f.context)).json();
  assert.equal(first.assistantMessage.conversation.reading.status,"failed");assert.equal(bad.completions.length,1);
  const failed=await(await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(failed.state.execution.phase,"failed");assert.equal(failed.state.execution.retryable,true);
  assert.deepEqual(failed.state.execution.input,input);assert.equal(failed.state.execution.requestId,input.requestId);
  assert.equal(failed.state.execution.userMessageId,first.userMessage.id);
  const replay=await(await POST(post(input),f.context)).json();
  assert.equal(replay.assistantMessage.id,first.assistantMessage.id);assert.equal(bad.completions.length,1,"transport replay never invokes the model again");
  const answer="An unaccepted framing suggestion: keep the light form visibly separated from the floor reflections.";
  const good=fakeBrain(context,{answer});
  const second=await(await POST(post({...input,retry:true}),f.context)).json();
  assert.equal(second.assistantMessage.text,answer);assert.equal(second.userMessage.id,first.userMessage.id);
  assert.notEqual(second.assistantMessage.id,first.assistantMessage.id);assert.notEqual(second.assistantMessage.roomPassId,first.assistantMessage.roomPassId);
  assert.equal(good.completions.length,1);assert.equal(good.completions[0].messages.map(row=>row.content).join("\n").split(input.text).length-1,1,"the original artist turn is not duplicated in the retry context");
  const owner=await import("@/lib/projects/director"),rows=await owner.readDirectorMessages(f.id);
  assert.equal(rows.filter(row=>row.role==="user"&&row.text===input.text).length,1);
  assert.ok(rows.some(row=>row.id===first.assistantMessage.id));assert.ok(rows.some(row=>row.id===second.assistantMessage.id));
  assert.equal((await readPass(f.id,first.assistantMessage.roomPassId))[0].status,"failed");
  assert.equal((await readPass(f.id,second.assistantMessage.roomPassId))[0].status,"ok");
  const final=await(await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(final.state.execution.attempt,2);assert.equal(final.state.execution.phase,"complete");assert.equal(final.state.execution.retryable,false);
  assert.equal((await POST(post({...input,retry:true}),f.context)).status,409,"successful model work cannot be reattempted as failure recovery");
  assert.equal((await POST(post({...input,text:"Different creative words",retry:true}),f.context)).status,409);
  assert.equal(good.completions.length,1);assert.deepEqual(await store.getProject(f.id),before);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n,0);
});

test("a proven legacy failed chat reuses its original random artist ID and becomes the latest execution by retry time",async context=>{
  const f=await fixture(),owner=await import("@/lib/projects/director"),room=await import("@/lib/brain/room-pass"),client=await import("@/lib/brain/client");
  const input={requestId:`legacy-retry-${randomUUID()}`,text:"Recommend a quiet visual contrast for the existing two characters.",shotId:null};
  const claim=owner.beginDirectorRequest(f.id,input.requestId,input),user=await owner.appendDirectorMessage(f.id,{role:"user",shotId:null,shotLabel:null,text:input.text});
  fakeBrain(context,{completionStatus:500});
  const pass=room.startRoomPass({pass:"director",projectId:f.id},{brain:client.brainChat});
  await assert.rejects(pass.chat([{role:"user",content:input.text}]),/Brain error 500/);pass.finish({status:"failed",summary:"preserved legacy failure"});
  const failed=await owner.appendDirectorMessage(f.id,{role:"assistant",shotId:null,shotLabel:null,text:"The original model request failed.",action:"reply",roomPassId:pass.id});
  owner.finishDirectorRequest(claim.id,f.id,claim.record,{userMessage:user,assistantMessage:failed,plan:{action:"reply"}},200);
  const newer=owner.beginDirectorRequest(f.id,"newer-request",{requestId:"newer-request",text:"Status?"});owner.finishDirectorRequest(newer.id,f.id,newer.record,{plan:{action:"reply"}},200);
  cockpitDb().prepare("UPDATE director_ledger SET created_at = ?, updated_at = ? WHERE id = ?").run("2999-01-01T00:00:00.000Z","2000-01-01T00:00:00.000Z",newer.id);
  const brain=fakeBrain(context,{answer:"A proposed visual contrast: place the light form against a dark gap while the human remains beside the crystal."});
  const result=await(await POST(post({...input,retry:true}),f.context)).json();
  assert.equal(result.userMessage.id,user.id);assert.equal(brain.completions.length,1);
  assert.equal(brain.completions[0].messages.map(row=>row.content).join("\n").split(input.text).length-1,1);
  const read=await(await GET(new Request("http://sandbox/api"),f.context)).json();assert.equal(read.state.execution.requestId,input.requestId);assert.equal(read.state.execution.attempt,2);
  const messages=await owner.readDirectorMessages(f.id);assert.equal(messages.filter(row=>row.role==="user"&&row.text===input.text).length,1);assert.ok(messages.some(row=>row.id===failed.id));
  const actionInput={requestId:"action-refusal",text:"accept",command:{kind:"accept-planning"}},action=owner.beginDirectorRequest(f.id,actionInput.requestId,actionInput);
  owner.finishDirectorRequest(action.id,f.id,action.record,{userMessage:user,assistantMessage:failed,plan:{action:"reply"},operation:{accepted:true}},200);
  assert.throws(()=>owner.beginDirectorRequest(f.id,actionInput.requestId,actionInput,true),/Only a failed read-only/);
  const typedInput={requestId:"typed-action-refusal",text:"Accept the current proposal and continue."},typedAction=owner.beginDirectorRequest(f.id,typedInput.requestId,typedInput);
  owner.finishDirectorRequest(typedAction.id,f.id,typedAction.record,{userMessage:user,assistantMessage:failed,plan:{action:"reply"},operation:{accepted:true}},200);
  assert.throws(()=>owner.beginDirectorRequest(f.id,typedInput.requestId,typedInput,true),/Only a failed read-only/,"a typed action without command metadata is still excluded by its actual operation, even beside a failed Director Room");
  assert.equal((await POST(post({...input,requestId:"missing-original",retry:true}),f.context)).status,409,"retry cannot create a new request identity");
});

test("authoritative Film record questions work offline without health, tokenization or inference, preserving source and authority", async context => {
  const f = await filmAwarenessFixture({ findings: [{code:"W1",severity:"report",path:"pitches[2].idea",message:"Review an environmental word; this is nonblocking."}] });
  const before = await store.getProject(f.id), beforeArtifacts = artifacts.listPlanningArtifactVersions(f.id,"film.look","");
  const brain = fakeBrain(context,{online:false});
  const cases = [
    ["What project are we currently making?", text => assert.ok(text.includes(before.name))],
    ["What is the story about?", text => assert.ok(text.includes(f.story))],
    ["What exactly do Mira and Rune do at the hatch?", text => assert.ok(text.includes(f.story))],
    ["What happened during our latest proof generation?", text => {assert.match(text,/6 completed images and 0 reused images/);assert.match(text,/6 used, 0 remaining/);}],
    ["How many C proofs did we generate?", text => assert.match(text,/C: 6 completed current concept proofs of 6 planned/)],
    ["Why are there also A images?", text => {assert.match(text,/A: 0 completed current concept proofs of 6 planned; 6 completed historical/);assert.doesNotMatch(text,/never (?:reviewed|authorized)/i);}],
    ["Have I accepted C yet?", text => {assert.match(text,/not formally accepted/);assert.match(text,/chosen direction: none/);}],
    ["What did I authorize, and what did I NOT authorize?", text => {assert.match(text,/authorization for C/);assert.match(text,/0 remaining/);assert.match(text,/does not accept/);}],
    /* Plain names (2026-11-24): a finding by its weight and version, its code only when ids are asked for; a step by its name. */
    ["What problems remain?", text => {assert.match(text,/0 block, 0 gate, 1 report/);assert.match(text,/Report, version \d+: /);assert.doesNotMatch(text,/W1/);assert.match(text,/nonblocking/);}],
    ["What should we do next?", text => {assert.match(text,/Review the 6 existing C concept proofs/);assert.ok(text.includes(planningStageName("film-design-style")));assert.match(text,/preference, not an accepted choice/);}],
    ["Which direction did I previously prefer, and is that the same as formal acceptance?", text => {assert.match(text,/C — Latch Suspense/);assert.match(text,/not formal acceptance/);}],
  ];
  for (const [text,check] of cases) {
    const response=await POST(post({text,shotId:null}),f.context);assert.equal(response.status,200);
    const body=await response.json();check(body.assistantMessage.text);
    assert.equal(body.assistantMessage.roomPassId,null,"a factual answer never fabricates a Room/model invocation");
    assert.equal(body.assistantMessage.conversation.source,"system");
    assert.equal(body.assistantMessage.conversation.reading.mode,"records");
    assert.equal(body.assistantMessage.conversation.reading.modelInvoked,false);
    assert.ok(body.assistantMessage.conversation.reading.sources.some(row=>row.kind==='project' && row.id===f.id),"exact project identity remains in technical reading");
    assert.ok(body.assistantMessage.conversation.reading.sources.some(row=>row.id===f.current.id));
    assert.equal(brain.urls.length,0,"not even health or tokenizer access is needed to read known project facts");
  }
  assert.deepEqual(await store.getProject(f.id),before);assert.deepEqual(artifacts.listPlanningArtifactVersions(f.id,"film.look",""),beforeArtifacts);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.id).n,0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n,0);
  const reconnected=await (await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(reconnected.question.binding.artifactId,f.current.id);
  assert.ok(reconnected.messages.filter(row=>row.conversation?.reading).every(row=>row.conversation.reading.mode==="records"));
});

test("creative replies validate claims against actual records and preserve rejected raw Rooms without inventing decisions", async context => {
  const f=await filmAwarenessFixture({findings:[{code:"W1",severity:"report",path:"pitches[2].idea",message:"A nonblocking word report."}]}), before=await store.getProject(f.id);
  for (const raw of [
    "C is an approved direction. The concept proofs were generated and accepted.",
    "The proof owner reused images from prior runs.",
    "W1 is a mandatory review blocker. Every report must be fixed before progress.",
    "The story specifies no sound. Mira operates the console's buttons and levers.",
    "artistAccepted: true",
  ]) {
    const brain=fakeBrain(context,{answer:raw});
    const body=await (await POST(post({text:"Suggest a way to heighten suspense without changing the story.",shotId:null}),f.context)).json();
    assert.equal(brain.completions.length,1);assert.notEqual(body.assistantMessage.text,raw,"incorrect explanation is not delivered as fact");
    const [room]=await readPass(f.id,body.assistantMessage.roomPassId);
    /* Round-2 review MEDIUM-5: a detail falsely credited to the story is now removed as its sentence, and the rest delivered;
       the raw answer is held either way and the false words never shown. */
    const trimmed = room.answerHeld === "trimmed";
    assert.deepEqual([room.answer,room.answerHeld],[null,trimmed ? "trimmed" : "withheld"]);assert.deepEqual(auditAnswers(body.assistantMessage.roomPassId),[raw]);assert.ok(room.dropped.length);
    if (trimmed) { assert.ok(raw.startsWith("The story specifies no sound.")); assert.ok(!body.assistantMessage.text.includes("The story specifies no sound")); continue; }
    assert.equal(room.status,"thin");
    assert.ok(body.assistantMessage.conversation.reading.validation.length);
  }
  const raw="artistAccepted: false. A new creative suggestion: hold attention on the latch before it releases.";
  const brain=fakeBrain(context,{answer:raw});
  const body=await (await POST(post({text:"Suggest a suspense beat while keeping the recorded acceptance state.",shotId:null}),f.context)).json();
  /* The real supplied false value is permitted; the pack's key is read in plain words (plain names), and that is recorded. */
  assert.equal(brain.completions.length,1);assert.equal(body.assistantMessage.text,raw.replace("artistAccepted","Artist accepted"),"the real supplied false value is permitted");
  assert.deepEqual(body.assistantMessage.conversation.reading.provenance.delivery.renamed,[{name:"artistAccepted",label:"artist accepted",count:1}]);
  assert.equal(body.assistantMessage.conversation.reading.mode,"creative");
  assert.deepEqual(body.assistantMessage.conversation.reading.validation,[]);
  const [room]=await readPass(f.id,body.assistantMessage.roomPassId);assert.equal(room.status,"ok");assert.equal(room.answer,raw,"the model's own words stay in its Room Pass");
  const framing='Framing: Mid-shot on the panel. Mira stands at the left, face turned toward camera. Rune watches the lock. No sound design metaphors.';
  const creative=fakeBrain(context,{answer:framing});
  const proposed=await (await POST(post({text:"Suggest one unaccepted framing idea without changing the story.",shotId:null}),f.context)).json();
  assert.equal(creative.completions.length,1);assert.equal(proposed.assistantMessage.text,framing,"a requested framing proposal is not an assertion about original source text");
  assert.deepEqual(proposed.assistantMessage.conversation.reading.validation,[]);assert.equal(proposed.assistantMessage.conversation.reading.mode,"creative");
  assert.deepEqual(await store.getProject(f.id),before);
});

test("a question is answered by the Director from its context pack, both turns persisted, the call recorded as a room pass", async (context) => {
  const f = await fixture();
  const answer = "The brief asks for one long held breath, so the rail should stay still; the look's flat night sea already carries that.";
  const brain = fakeBrain(context, { answer });
  const before = await store.getProject(f.id);

  const response = await POST(post({ text: "@Shot 1 suggest how the rail could fit the brief?", shotId: f.rail.id }), f.context);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.assistantMessage.text, answer, "the Director's answer, as it came back");
  assert.equal(body.plan.action, "reply");
  assert.equal(body.shot, null);
  assert.deepEqual(body.shots, []);
  assert.ok(body.assistantMessage.roomPassId, "the turn points at its recorded reading");

  assert.equal(brain.completions.length, 1, "one brain call");
  const sent = brain.completions[0].messages;
  const system = sent[0].content;
  for (const words of [BRIEF, TREATMENT, WORLD, `"""\n${INSTRUCTION}\n"""`, `"""\n${MOTION}\n"""`]) {
    assert.ok(system.includes(words), `the pack carries ${JSON.stringify(words.slice(0, 40))}`);
  }
  assert.ok(system.includes(`## ${DIRECTOR_PACK_HEADINGS.capabilities.heading}`));
  assert.deepEqual(sent.at(-1), { role: "user", content: "@Shot 1 suggest how the rail could fit the brief?" });

  const passes = await readPass(f.id, body.assistantMessage.roomPassId);
  assert.equal(passes.length, 1);
  assert.equal(passes[0].pass, "director");
  assert.equal(passes[0].status, "ok");
  assert.deepEqual(passes[0].messages, sent, "the room pass holds the exact prompt the brain was given");
  assert.equal(passes[0].answer, answer);
  assert.ok(passes[0].result.promptTokens <= passes[0].result.budgetTokens, "within the budget");
  assert.equal(passes[0].result.budgetTokens, 8192 - 600 - 64, "half the context the brain reported, less the answer and margin");
  assert.ok(passes[0].result.sections.some((section) => section.id === "brief" && section.status === "whole"));

  const transcript = (await (await GET(new Request("http://sandbox/api"), f.context)).json()).messages;
  assert.deepEqual(transcript.map((message) => [message.role, message.text]), [["user", "@Shot 1 suggest how the rail could fit the brief?"], ["assistant", answer]]);
  assert.equal(transcript[1].roomPassId, body.assistantMessage.roomPassId, "the persisted turn keeps its pass");
  assert.ok(ledgerEvidence(body.assistantMessage.id).includes(`room pass ${body.assistantMessage.roomPassId}`));

  assert.deepEqual(await store.getProject(f.id), before, "talking to the Director writes no project field");

  /* The next turn reads this one back as conversation. */
  await POST(post({ text: "And the pier?", shotId: null }), f.context);
  const next = brain.completions[1].messages;
  assert.deepEqual(next.slice(1, 3).map((message) => [message.role, message.content]), [["user", "@Shot 1 suggest how the rail could fit the brief?"], ["assistant", answer]]);
});

test("ordinary Film chat carries durable current facts after milestones age out, without treating proof authority as pitch acceptance", async context => {
  const f = await filmAwarenessFixture(), brain = fakeBrain(context, { answer: "I can inspect the recorded proposal without accepting it." });
  const before = await store.getProject(f.id), beforeArtifacts = artifacts.listPlanningArtifactVersions(f.id, "film.look", ""), beforeJobs = planningJobs.listPlanningJobs(f.id);
  const beforeAuthorization = cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(f.authorization.authorizationId).action_json;
  const response = await POST(post({ text: "Suggest a creative adjustment after reading the full current source notes, direction C frames, identity references, proof authorization budgets and metadata records. Keep acceptance unchanged.", shotId: null }), f.context);
  assert.equal(response.status, 200);const body = await response.json();assert.equal(brain.completions.length, 1);
  const completion = brain.completions[0], facts = filmFacts(completion);
  assert.equal(facts.project.id, f.id);assert.equal(facts.project.name, before.name);assert.equal(facts.project.kind, "visual");
  assert.equal(facts.project.songAttached, false);assert.equal(facts.project[COUNT.shotCount], 0);assert.equal(facts.project[COUNT.generatedStills], 0);assert.equal(facts.project[COUNT.generatedVideoClips], 0);
  assert.equal(facts.project.audioDesignDecisionRead, false);
  assert.ok(completion.messages[0].content.includes(f.story), "the exact isolated artist story reaches the ordinary chat model");
  assert.equal(facts.notes.artifactId, f.notes.id);assert.equal(facts.notes.version, 2);assert.equal(facts.notes.status, "accepted");assert.equal(facts.notes.contentSha, f.notes.contentSha);
  assert.ok(JSON.stringify(facts.notes.sourceEvidence).includes(f.story), "the accepted reading's actual source evidence is present");
  assert.equal(facts.pitches.artifactId, f.current.id);assert.equal(facts.pitches.version, 5);assert.equal(facts.pitches.status, "draft");
  assert.equal(facts.pitches.chosen, null);assert.equal(facts.pitches.acceptedDirection, null);
  assert.equal(facts.pitches.artistAccepted, false);
  assert.deepEqual(facts.pitches.proposals.map(row => [row.letter, row.reviewBlockers]), [["A", []], ["B", []], ["C", []]]);
  assert.equal(facts.preference.letter, "C");assert.equal(facts.preference.jobId, f.versions[0].planningJobId, "neutral later correction never erases the older recorded preference");
  const pitch = facts.pitches.proposals.find(row => row.letter === "C");
  assert.deepEqual(pitch.keyFrames.map(row => row.words), f.frameWords, "the actual latest C pictures, not an earlier or inferred proposal");
  assert.deepEqual(pitch.cast.map(row => row.characterId), f.cast.map(row => row.id));
  assert.equal(facts.proofs.A.currentCompleted, 0);assert.equal(facts.proofs.A.historicalCompleted, 6);
  assert.equal(facts.proofs.C.planned, 6);assert.equal(facts.proofs.C.currentCompleted, 6);assert.equal(facts.proofs.C.historicalCompleted, 0);
  assert.equal(facts.proofs.identityPhotosBound, false);assert.equal(facts.proofs.visualReview, "not-read-by-chat");
  assert.equal(facts.proofs.artistReviewVerdictsRead, false);
  const authorization = facts.authorizations.find(row => row.authorizationId === f.authorization.authorizationId);
  assert.deepEqual(authorization.letters, ["C"]);assert.equal(authorization.status, "completed");
  assert.equal(authorization.maxNewRuns, 6);assert.equal(authorization.usedRuns, 6);assert.equal(authorization.completedImages, 6);assert.equal(authorization.reusedImages, 0);
  assert.deepEqual(facts.currentQuestion.binding, f.binding);assert.deepEqual(facts.currentQuestion.options.map(row => row.value), ["A", "B", "C"]);
  assert.equal(facts.jobs.active.length, 0);
  assert.ok(completion.messages.slice(1, -1).length <= 8);
  assert.ok(completion.messages.slice(1, -1).every(row => row.content.startsWith("Discuss the observatory light detail")), "proof/approval facts really aged out of the recent turn window");
  const [pass] = await readPass(f.id, body.assistantMessage.roomPassId);
  assert.deepEqual(pass.messages, completion.messages, "the persisted Room Pass proves exactly what the model received");
  assert.equal(pass.role, "chat");assert.equal(pass.answer, body.assistantMessage.text);
  assert.ok(pass.result.promptTokens <= pass.result.budgetTokens);
  assert.deepEqual(await store.getProject(f.id), before);assert.deepEqual(artifacts.listPlanningArtifactVersions(f.id, "film.look", ""), beforeArtifacts);
  assert.deepEqual(planningJobs.listPlanningJobs(f.id), beforeJobs);
  assert.equal(cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(f.authorization.authorizationId).action_json, beforeAuthorization);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n, 0, "ordinary discussion never admits a GPU job");
});

test("record answers and reconnect stay isolated when another Film is opened", async context => {
  const f=await filmAwarenessFixture(), second=await store.createProject({name:`Empty lighthouse ${randomUUID()}`,kind:"visual",castPolicy:"none",targetDurationSeconds:12});
  const secondStory="An empty lighthouse illuminates the storm while its keeper is away.";
  await store.updateProject(second.id,{brief:secondStory});
  const brain=fakeBrain(context,{online:false});
  const other=await (await POST(post({text:"What project are we currently making? What is its story?",shotId:null}),{params:Promise.resolve({projectId:second.id})})).json();
  assert.ok(other.assistantMessage.text.includes(second.name)&&other.assistantMessage.text.includes(secondStory));
  for(const id of [f.id,f.current.id,f.notes.id,f.authorization.authorizationId,...f.cast.map(row=>row.id)]) assert.ok(!JSON.stringify(other).includes(id));
  const firstRead=await (await GET(new Request("http://sandbox/api"),f.context)).json();
  const reconnect=await (await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(reconnect.state.retrieval.sourceSha,firstRead.state.retrieval.sourceSha,"fresh observation time must not change material project identity");
  assert.ok(Date.parse(reconnect.state.retrieval.observedAt)>=Date.parse(firstRead.state.retrieval.observedAt));
  assert.ok(Date.parse(reconnect.state.retrieval.hardware.observedAt)>=Date.parse(firstRead.state.retrieval.hardware.observedAt),"hardware observation time may advance after its cache expires");
  const material = value => { const copy=structuredClone(value);delete copy.state.retrieval.observedAt;delete copy.state.retrieval.hardware.observedAt;return copy; };
  assert.deepEqual(material(reconnect),material(firstRead));
  assert.equal(reconnect.question.binding.artifactId,f.current.id);
  assert.equal(reconnect.state.proofs.filter(row=>row.letter==="C"&&row.current).length,6);
  const restored=await (await POST(post({text:"What did I authorize for this project?",shotId:null}),f.context)).json();
  assert.match(restored.assistantMessage.text,/authorization for C/);assert.match(restored.assistantMessage.text,/6 used, 0 remaining/);
  assert.ok(!restored.assistantMessage.text.includes(second.name));assert.equal(brain.urls.length,0);
});

test("completed request replay preserves its original answer but returns current authoritative project records", async () => {
  const f=await fixture(),requestId=randomUUID();
  const input={requestId,text:"What project are we currently making?",shotId:null};
  const original=await (await POST(post(input),f.context)).json();
  const requestRow=cockpitDb().prepare("SELECT id,action_json FROM director_ledger WHERE project_id = ? AND kind = 'project-conversation-request'").get(f.id);
  const recorded=requestRow.action_json;
  await store.updateProject(f.id,{name:`Current project ${randomUUID()}`});
  const current=await store.getProjectReadOnly(f.id);
  const replay=await (await POST(post(input),f.context)).json();
  assert.equal(replay.replayed,true);
  assert.deepEqual(replay.assistantMessage,original.assistantMessage,"replay cannot rewrite the historical answer");
  assert.equal(replay.project.name,current.name);
  assert.equal(replay.conversation.state.retrieval.projectId,f.id);
  assert.notEqual(replay.currentState.sourceSha,original.currentState.sourceSha);
  assert.equal(cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(requestRow.id).action_json,recorded,"fresh DTO must not overwrite stored request outcome");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n,0);
});

test("a project change during inference refreshes state and withholds stale current-state claims without rewriting the Room answer", async context => {
  const f=await fixture(),raw="A proposed creative adjustment: keep a restrained contrast.";
  const brain=fakeBrain(context,{answer:raw}),fetchBefore=globalThis.fetch;
  context.mock.method(globalThis,"fetch",async (url,init) => {
    if(String(url).endsWith("/v1/chat/completions")) await store.updateProject(f.id,{name:`Changed during inference ${randomUUID()}`});
    return fetchBefore(url,init);
  });
  const input={requestId:randomUUID(),text:"Suggest a creative adjustment for this project.",shotId:null};
  const value=await (await POST(post(input),f.context)).json();
  assert.equal(brain.completions.length,1);
  assert.equal(value.answerState.sourceChanged,true);
  assert.equal(value.answerState.settled,"withheld");
  assert.notEqual(value.answerState.sourceSha,value.answerState.currentSourceSha);
  /* R′ (2026-11-26), a behaviour change: a creative request's withheld text never speaks of the records (206: "the project
     records changed … an answer from the current records"). */
  assert.match(value.assistantMessage.text,/project changed while I was answering/i);
  assert.match(value.assistantMessage.text,/Ask again for a fresh answer\./);
  assert.doesNotMatch(value.assistantMessage.text,/records/i);
  assert.ok(!value.assistantMessage.text.includes(raw));
  assert.equal(value.currentState.sourceSha,value.answerState.currentSourceSha);
  const [pass]=await readPass(f.id,value.assistantMessage.roomPassId);
  assert.deepEqual([pass.answer,pass.answerHeld],[null,"withheld"],"withheld at settling, it is not read back");
  assert.ok(auditAnswers(value.assistantMessage.roomPassId).includes(raw),"raw model answer must stay in its original Room evidence");
  /* WITHHELD, AND RETRYABLE (wave 2 step 3, PT1): K5b's completed answer could not be asked again; the artist retyped it. */
  const read=await(await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(read.state.execution.phase,"failed");assert.equal(read.state.execution.retryable,true);assert.equal(read.state.execution.withheld,"source-changed");
  context.mock.restoreAll();
  const again=fakeBrain(context,{answer:raw});
  const retried=await(await POST(post({...input,retry:true}),f.context)).json();
  assert.equal(again.completions.length,1,"the retry asks the model once more");
  assert.match(retried.assistantMessage.id,/:assistant:2$/);
  assert.equal(retried.assistantMessage.text,raw,"from unchanged records the retried answer is shown as written");
  assert.equal(retried.userMessage.id,value.userMessage.id);
  const owner=await import("@/lib/projects/director");
  assert.equal((await owner.readDirectorMessages(f.id)).filter(row=>row.role==="user"&&row.text===input.text).length,1,"the artist's turn is not repeated");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n,0);
});

test("a model failure across a project change keeps its own words and shows the current records after them", async context => {
  const f=await fixture(),renamed=`Renamed while failing ${randomUUID()}`;
  fakeBrain(context,{completionStatus:500});const fetchBefore=globalThis.fetch;
  context.mock.method(globalThis,"fetch",async (url,init) => {
    if(String(url).endsWith("/v1/chat/completions")) await store.updateProject(f.id,{name:renamed});
    return fetchBefore(url,init);
  });
  /* R′ (2026-11-26): a creative request is the Director's reasoning and never gets a records fallback; an abstaining question keeps deploy 206's. */
  const value=await (await POST(post({requestId:randomUUID(),text:"Tell me about the pier.",shotId:null}),f.context)).json();
  assert.equal(value.answerState.sourceChanged,true);assert.equal(value.answerState.settled,"lead-kept");
  assert.match(value.assistantMessage.text,/^Model request failed: /,"the failure says it failed");
  assert.doesNotMatch(value.assistantMessage.text,/changed while I was answering/);
  assert.match(value.assistantMessage.text,/The project records changed while I was waiting\. The current records:/);
  assert.ok(value.assistantMessage.text.includes(renamed),"the guidance after it is read from the current records");
  assert.doesNotMatch(value.assistantMessage.text,/From the current project records:/,"the records' lead opens a records answer only");
  const read=await(await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(read.state.execution.phase,"failed");assert.equal(read.state.execution.retryable,true);assert.equal(read.state.execution.withheld,undefined);
});
test("a model failure across a project change keeps its own words; deploy 206's own creative request now shows no records after them (R′: a creative request is the Director's)", async context => {
  const f=await fixture(),renamed=`Renamed while failing ${randomUUID()}`;
  fakeBrain(context,{completionStatus:500});const fetchBefore=globalThis.fetch;
  context.mock.method(globalThis,"fetch",async (url,init) => {
    if(String(url).endsWith("/v1/chat/completions")) await store.updateProject(f.id,{name:renamed});
    return fetchBefore(url,init);
  });
  const value=await (await POST(post({requestId:randomUUID(),text:"Suggest a creative adjustment for this project.",shotId:null}),f.context)).json();
  assert.equal(value.answerState.sourceChanged,true);assert.equal(value.answerState.settled,"lead-kept");
  assert.match(value.assistantMessage.text,/^Model request failed: /,"the failure says it failed");
  assert.doesNotMatch(value.assistantMessage.text,/changed while I was answering/);
  /* R′ (2026-11-26), a behaviour change: deploy 206 put "The current records:" after a creative request's failure; a creative
     request (disposition story) never gets a records status, by any path. The abstaining question above keeps 206's. */
  assert.doesNotMatch(value.assistantMessage.text,/records/i,"no records status after a creative request's failure");
  assert.ok(!value.assistantMessage.text.includes(renamed),"nothing read from the current records");
  assert.doesNotMatch(value.assistantMessage.text,/From the current project records:/,"the records' lead opens a records answer only");
  const read=await(await GET(new Request("http://sandbox/api"),f.context)).json();
  assert.equal(read.state.execution.phase,"failed");assert.equal(read.state.execution.retryable,true);assert.equal(read.state.execution.withheld,undefined);
});

test("ordinary Film chat retains complete current facts when detailed output references exceed the model's prompt budget", async context => {
  const finding = { code: "FIXTURE", severity: "report", path: "pitches[2].keyFrames[2].words", message: "Review the visible latch edge.", refs: [{ source: "synthetic-fixture-only" }] };
  const f = await filmAwarenessFixture({ findings: [finding] });
  const text = "Suggest a creative adjustment after reading the full current source notes, direction C frames, identity references, proof history, authorization budgets, findings and metadata records.";
  const fullBrain = fakeBrain(context, { answer: "The recorded proposal remains a draft." });
  const fullResponse = await (await POST(post({ text, shotId: null }), f.context)).json();
  const full = filmFacts(fullBrain.completions[0]), [fullPass] = await readPass(f.id, fullResponse.assistantMessage.roomPassId);
  assert.equal(full.proofs.records.length, 12, "the control actually carries the complete per-image records");
  const simpleBrain = fakeBrain(context, { answer: "The recorded proposal remains a draft." });
  const simpleResponse = await (await POST(post({ text: "Suggest a change for this project.", shotId: null }), f.context)).json();
  const simple = filmFacts(simpleBrain.completions[0]), [simplePass] = await readPass(f.id, simpleResponse.assistantMessage.roomPassId);
  const simpleProduction=simplePass.result.sections.find(section=>section.id==="production");
  assert.equal(simpleProduction.shown, simpleProduction.total-1,
    "an ordinary simple question reads relevant facts even when the complete control fitted the same budget");
  assert.equal(simple.project.id, f.id);assert.equal(simple.project.story.text, f.story);
  assert.equal(simple.retrieval.projectId,f.id,"mandatory identity retrieval remains present in the relevant tier");
  assert.equal(simple.retrieval.stateSourceSha,simpleResponse.conversation.state.retrieval.sourceSha);
  assert.equal(JSON.stringify(simple).split(f.story).length - 1, 1, "the source story occurs once in the compact reading");
  assert.equal(simple.notes.artifactId, f.notes.id);assert.equal(simple.notes.version, 2);assert.equal(simple.notes.status, "accepted");
  assert.equal(simple.notes.sourceEvidence, undefined);assert.equal(simple.notes.sourceSha256, undefined);
  assert.equal(simple.pitches.artifactId, f.current.id);assert.equal(simple.pitches.version, 5);assert.equal(simple.pitches.status, "draft");
  assert.equal(simple.pitches.artistAccepted, false);assert.equal(simple.pitches.chosen, null);
  assert.deepEqual(simple.pitches.proposals.map(row => [row.letter, row.reviewBlockers]), [["A", []], ["B", []], ["C", []]]);
  assert.equal(simple.pitches.proposals.find(row => row.letter === "C").idea, undefined);
  assert.equal(simple.preference.letter, "C");assert.equal(simple.preference.jobId, f.versions[0].planningJobId);
  assert.equal(simple.proofs.identityPhotosBound, false);assert.equal(simple.proofs.artistReviewVerdictsRead, false);assert.equal(simple.proofs.C, undefined);
  assert.equal(simple.project.audioDesignDecisionRead, false);
  for (const key of ["authorizations", "libraryIdentitySources", "findings", "jobs"]) assert.equal(simple[key], undefined, `the unrelated ${key} group is not read for project identification`);
  assert.equal(simple.currentQuestion.stage, planningStageName("film-look"));assert.equal(simple.currentQuestion.options, undefined);
  assert.equal(simple.nextStages[0].stage, full.nextStages[0].stage);
  assert.ok(Array.isArray(simple.omittedGroups) && simple.omittedGroups.includes("authorizations"));
  assert.ok(JSON.stringify(simple).length < JSON.stringify(full).length / 2, "relevance materially reduces the current-state payload");
  assert.deepEqual(simplePass.messages, simpleBrain.completions[0].messages);
  const fullJSON = `${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify(full)}`;
  const opaqueFragments = content => (content.match(/\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64})\b/gi) ?? []).length;
  assert.ok(opaqueFragments(fullJSON) > 0);
  const opaqueWeight = (fullPass.result.budgetTokens + 64 - Math.ceil(fullJSON.length / 4)) / opaqueFragments(fullJSON);
  assert.ok(opaqueWeight > 0);
  const countTokens = content => Math.ceil(content.length / 4 + opaqueFragments(content) * opaqueWeight);
  assert.ok(countTokens(fullJSON) + 8 > fullPass.result.budgetTokens, "the detailed JSON alone cannot fit the chosen tokenizer budget");
  const compactBrain = fakeBrain(context, { answer: "The recorded proposal remains a draft.", countTokens });
  const response = await (await POST(post({ text, shotId: null }), f.context)).json();
  assert.equal(compactBrain.completions.length, 1);
  const compact = filmFacts(compactBrain.completions[0]), [pass] = await readPass(f.id, response.assistantMessage.roomPassId);
  const production = pass.result.sections.find(section => section.id === "production");
  assert.equal(production.status, "shortened");assert.equal(production.shown,production.total-1);
  assert.equal(compact.retrieval.projectId,f.id,"token pressure cannot evict current identities or scoped authority");
  assert.equal(compact.retrieval.stateSourceSha,response.conversation.state.retrieval.sourceSha);
  assert.ok(typeof production.note === "string" && production.note.length > 0);
  assert.ok(typeof compact.detailOmission === "string" && compact.detailOmission.length > 0, "the omitted optional detail is disclosed in the actual model input");
  assert.equal(compact.project.id, f.id);assert.equal(compact.project.name, full.project.name);assert.equal(compact.project.kind, "visual");
  assert.equal(compact.project.songAttached, false);assert.equal(compact.project[COUNT.shotCount], 0);assert.equal(compact.project[COUNT.generatedStills], 0);assert.equal(compact.project[COUNT.generatedVideoClips], 0);
  assert.equal(compact.project.audioDesignDecisionRead, false);
  assert.equal(compact.project.targetDurationSeconds, 40);
  assert.equal(compact.project.story.text, f.story);assert.equal(compact.project.story.shown, f.story.length);assert.equal(compact.project.story.total, f.story.length);
  assert.equal(compact.notes.artifactId, f.notes.id);assert.equal(compact.notes.version, 2);assert.equal(compact.notes.status, "accepted");assert.equal(compact.notes.stale, false);
  assert.equal(compact.notes.sourceSha256, full.notes.sourceSha256);
  assert.equal(compact.notes.sourceEvidence[0].quote.text, f.story);
  assert.deepEqual(compact.notes.sourceEvidence[0].source, { field: "brief", start: 0, end: f.story.length });
  assert.equal(compact.preference.letter, "C");assert.equal(compact.preference.title, "Latch Suspense");assert.equal(compact.preference.jobId, f.versions[0].planningJobId);
  const authorization = compact.authorizations.find(row => row.authorizationId === f.authorization.authorizationId);
  assert.equal(authorization.artifactId, f.current.id);assert.deepEqual(authorization.letters, ["C"]);assert.equal(authorization.status, "completed");
  assert.equal(authorization.maxNewRuns, 6);assert.equal(authorization.usedRuns, 6);assert.equal(authorization.completedImages, 6);assert.equal(authorization.reusedImages, 0);assert.equal(authorization.remainingNewRuns, 0);
  assert.equal(compact.currentQuestion.stage, planningStageName("film-look"));assert.equal(compact.currentQuestion.options, undefined);
  assert.equal(compact.currentQuestion.blocked, false);assert.deepEqual(compact.currentQuestion.allowedCommands, full.currentQuestion.allowedCommands);
  assert.equal(compact.jobs, undefined);
  assert.deepEqual(compact.nextStages.map(row => [row.stage, row.keys.map(key => key.status)]), full.nextStages.slice(0, 2).map(row => [row.stage, row.keys.map(key => key.status)]));
  for (const letter of ["A", "B", "C"]) assert.deepEqual(compact.proofs[letter], full.proofs[letter]);
  assert.equal(compact.proofs.C.currentCompleted, 6);assert.equal(compact.proofs.A.historicalCompleted, 6);
  assert.equal(compact.proofs.identityPhotosBound, false);assert.equal(compact.proofs.visualReview, "not-read-by-chat");
  assert.equal(compact.proofs.artistReviewVerdictsRead, false);
  assert.equal(compact.proofs.records, undefined);
  assert.deepEqual(compact.proofs.sourceEvidence.map(row => [row.letter, row.current, row.count]), [["A", false, 6], ["C", true, 6]]);
  assert.ok(compact.proofs.sourceEvidence.every(row => typeof row.representativeRunId === "string" && row.representativeRunId.length > 0));
  assert.equal(compact.pitches.artifactId, f.current.id);assert.equal(compact.pitches.status, "draft");assert.equal(compact.pitches.chosen, null);assert.equal(compact.pitches.acceptedDirection, null);
  assert.equal(compact.pitches.artistAccepted, false);
  assert.deepEqual(compact.pitches.proposals.map(row => [row.letter, row.reviewBlockers]), full.currentQuestion.options.map(row => [row.value, row.blockers]));
  assert.deepEqual(compact.pitches.proposals.map(row => row.reviewBlockers), [[], [], []]);
  assert.deepEqual(compact.pitches.proposals.find(row => row.letter === "C").keyFrames.map(row => row.words), f.frameWords);
  assert.deepEqual(compact.libraryIdentitySources.map(row => row.characterId), f.cast.map(row => row.id));
  assert.deepEqual(compact.findings.find(row => row.artifactId === f.current.id).findings, [{ code: finding.code, severity: finding.severity, path: finding.path, message: finding.message }]);
  assert.deepEqual(pass.messages, compactBrain.completions[0].messages);
  assert.ok(pass.result.promptTokens <= pass.result.budgetTokens);
  assert.equal(pass.result.budgetTokens, fullPass.result.budgetTokens);
  const countBrain = fakeBrain(context, { answer: "There are six current C concept images and six historical A images." });
  const countResponse = await (await POST(post({ text: "Suggest how to compare the C concept proof images and old A images.", shotId: null }), f.context)).json();
  const counts = filmFacts(countBrain.completions[0]), [countPass] = await readPass(f.id, countResponse.assistantMessage.roomPassId);
  assert.equal(counts.proofs.C.currentCompleted, 6);assert.equal(counts.proofs.A.historicalCompleted, 6);
  assert.equal(counts.proofs.sourceEvidence, undefined);assert.equal(counts.authorizations, undefined);assert.equal(counts.libraryIdentitySources, undefined);assert.equal(counts.jobs, undefined);
  assert.equal(counts.proofs.artistReviewVerdictsRead, false);assert.equal(counts.pitches.artistAccepted, false);
  assert.ok(counts.omittedGroups.includes("proofProvenance"));
  assert.deepEqual(countPass.messages, countBrain.completions[0].messages);
  const nextBrain = fakeBrain(context, { answer: "Review the existing concept images before deciding the next direction." });
  await POST(post({ text: "Suggest what we should do next.", shotId: null }), f.context);
  const next = filmFacts(nextBrain.completions[0]);
  assert.equal(next.proofs.C.currentCompleted, 6);assert.equal(next.proofs.A.currentCompleted, 0);assert.equal(next.proofs.A.historicalCompleted, 6);
  assert.equal(next.authorizations, undefined);assert.equal(next.pitches.artistAccepted, false);
  assert.equal(next.nextStages[0].stage, full.nextStages[0].stage);
  const detailBrain = fakeBrain(context, { answer: "The recorded proposal remains a draft.", countTokens });
  const detailResponse = await (await POST(post({ text: "Suggest a staging adjustment after reviewing direction C's frames and findings, without accepting the draft.", shotId: null }), f.context)).json();
  const detail = filmFacts(detailBrain.completions[0]), [detailPass] = await readPass(f.id, detailResponse.assistantMessage.roomPassId);
  assert.deepEqual(detail.pitches.proposals.find(row => row.letter === "C").keyFrames.map(row => row.words), f.frameWords, "the actual current frame proposals are read when requested");
  assert.deepEqual(detail.findings.find(row => row.artifactId === f.current.id).findings, [{ code: finding.code, severity: finding.severity, path: finding.path, message: finding.message }]);
  assert.deepEqual(detailPass.messages, detailBrain.completions[0].messages);assert.ok(detailPass.result.promptTokens <= detailPass.result.budgetTokens);
  assert.equal(detail.pitches.status, "draft");assert.equal(detail.pitches.chosen, null);
  assert.equal(detail.pitches.artistAccepted, false);assert.equal(detail.proofs.artistReviewVerdictsRead, false);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n, 0);
});

function locationFactsFixture(projectId = "location-facts-project") {
  const project = mkProject([], { id: projectId, kind: "visual", song: null, targetDurationSeconds: 74,
    brief: "Two explorers pass through the upper hall into a dome whose instruments are already turning." });
  const version = (id, kind, key, number, status, content) => ({ id, projectId, kind, key, version: number, schemaVersion: 1, passVersion: "fixture",
    inputs: {}, inputsSha: planningInputsSha({}), content, contentSha: planningSha(planningJsonValue(content)), findings: [], metrics: {}, origin: "brain", model: "fixture",
    roomPassId: null, planningJobId: null, status, locked: false, stale: false, decidedBy: status === "accepted" ? "fixture-artist" : null, decisionId: null,
    createdAt: "2026-10-16T10:00:00.000Z", decidedAt: status === "accepted" ? "2026-10-16T10:01:00.000Z" : null });
  const look = version("accepted-look", "film.look", "", 7, "accepted", { ...filmLookFixture(), chosen: "C" });
  const hall = version("accepted-hall", "film.design.place", "upper-hall", 3, "accepted", { ...filmPlaceFixture(), id: "upper-hall", name: "Upper Hall", locationId: "library-hall" });
  const dome = version("draft-dome", "film.design.place", "instrument-dome", 2, "draft", { ...filmPlaceFixture(), id: "instrument-dome", name: "Instrument Dome" });
  const stale = { ...version("stale-place", "film.design.place", "old-place", 1, "accepted", { ...filmPlaceFixture(), name: "Old place" }), stale: true };
  const orphan = version("orphan-place", "film.design.place", "orphan-place", 1, "accepted", { ...filmPlaceFixture(), name: "Orphan place" });
  const binding = directorArtifactBinding(projectId, "film-design-place", dome), candidate = { id: "library-hall", name: "Existing Hall", description: "A stored hall.",
    image: { filename: "hall.png", subfolder: "fixture", type: "output" }, sourceSha: "a".repeat(64), imageSha256: "b".repeat(64), byteLength: 123, reason: "Metadata match." };
  project.storyboardBoard = { panels: [], concepts: [], casting: [{ id: "roster-hall", kind: "place", name: "Existing Hall", officialId: "library-hall", status: "kept" }] };
  project.locationDescriptors = { "library-hall": { name: "Existing Hall", description: "Frozen hall.", image: candidate.image, artifactSha256: candidate.imageSha256, byteLength: 123 } };
  const snapshot = { messages: [], summary: "Hall accepted; dome proposal awaits a source choice.",
    question: { binding, title: "Film places · version 2 · your review", status: "draft", blocked: false,
      allowedCommands: ["request-correction", "select-location", "create-location"], options: [{ value: "accept", label: "Accept Film places", detail: "Review the exact proposal.", blockers: [] }],
      nextStep: "Next: review the remaining places, then the Planner proposes recurring props.",
      locationChoice: { placeId: dome.key, name: dome.content.name, paragraph: dome.content.paragraph, selected: null, candidates: [candidate], worlds: [] } },
    state: { error: null, artifacts: [look, hall, dome, stale, orphan], preference: null, proofs: [], proofAuthorizations: [], planningStages: [{ stage: "film-design-place", kind: "film.design.place", applicable: true,
      keys: [hall, dome, stale, orphan].map(row => ({ key: row.key, status: row.status, acceptedId: row.status === "accepted" ? row.id : null,
        stale: row.stale, orphaned: row.id === orphan.id, jobs: [] })) }] } };
  return { project, snapshot, hall, dome, candidate };
}

test("Film location facts separate exact accepted rows from the current draft and follow its permitted source gate", () => {
  const f = locationFactsFixture(), before = structuredClone(f), facts = readDirectorFacts(f.project, f.snapshot);
  assert.deepEqual(directorFactRequest("How many accepted locations?", null).topics, ["places"]);
  assert.equal(directorFactRequest("How many locations do you recommend for this runtime?", null), null, "recommendations must reach the existing model path");
  assert.deepEqual(facts.acceptedPlaces.map(row => [row.artifact.id, row.artifact.version, row.place.name, row.place.locationId]), [[f.hall.id, 3, "Upper Hall", "library-hall"]]);
  assert.equal(facts.currentPlace.artifact.id, f.dome.id); assert.equal(facts.currentPlace.artifact.status, "draft");
  const request = { topics: ["project", "places", "next"], letter: null, latest: false, historical: false };
  const text = renderDirectorFacts(facts, request);
  assert.match(text, /74 seconds/); assert.ok(text.includes("Upper Hall") && text.includes("Instrument Dome"));
  assert.match(text, /Instrument Dome[^\n]*v2[^\n]*draft/);
  assert.match(text, /reuse|select/i); assert.doesNotMatch(text, /choose a valid direction|current concept proofs|accepted film place: Instrument Dome/i);
  const changed = structuredClone(f.snapshot); changed.question.binding.artifactVersion++;
  assert.equal(readDirectorFacts(f.project, changed).currentPlace, null, "an unmatched binding does not read another place draft");
  const held = structuredClone(f.snapshot); held.question.blocked = true; held.question.allowedCommands = ["request-correction", "select-location"];
  const heldText = renderDirectorFacts(readDirectorFacts(f.project, held), { ...request, topics: ["next"] });
  assert.match(heldText, /request a correction/i); assert.doesNotMatch(heldText, /create a new|accept and continue/i);
  assert.deepEqual(f, before, "reading and describing the gate cannot mutate an artifact or source binding");
});

test("a withheld location recommendation keeps the raw claim refused and returns location/runtime facts instead of a pitch decision", async context => {
  const stored = await fixture(), f = locationFactsFixture(stored.id), before = await store.getProject(stored.id);
  const unsupported = "The artist approved the concept images.";
  const brain = fakeBrain(context, { answer: unsupported });
  const answer = await answerDirectorConversation({ project: f.project, production: f.snapshot, productionSummary: f.snapshot.summary,
    text: "How many locations do you recommend for this film's runtime and story? Explain the accepted locations and current draft without changing anything.",
    focusShot: null, turns: [], fieldSummary: "No Shot selected." });
  assert.equal(answer.source, "withheld"); assert.ok(answer.reading.validation.some(row => row.startsWith("proof-review:")));
  assert.equal(brain.completions.length, 1); assert.ok(!answer.text.includes(unsupported));
  assert.match(answer.text, /74 seconds/); assert.ok(answer.text.includes("Upper Hall") && answer.text.includes("Instrument Dome"));
  assert.match(answer.text, /Instrument Dome[^\n]*v2[^\n]*draft/);
  assert.doesNotMatch(answer.text, /choose a valid direction|No explicit creative preference|completed current concept proofs/);
  const [pass] = await readPass(stored.id, answer.roomPassId);
  assert.equal(pass.status, "thin"); assert.deepEqual([pass.answer, pass.answerHeld], [null, "withheld"]);
  assert.deepEqual(auditAnswers(answer.roomPassId), [unsupported], "the rejected model output remains recorded rather than being released");
  assert.deepEqual(await store.getProject(stored.id), before);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(stored.id).n, 0);
});

test("a model answer that swaps current Shot IDs is withheld with current production records and the raw Room preserved",async context=>{
 const f=await fixture(),project=await store.getProjectReadOnly(f.id);
 const snapshot={messages:[],question:null,summary:'Review the current openings.',state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null}};
 const {readDirectorStateRetrieval}=await import('@/lib/director/project-conversation-server');
 snapshot.state.retrieval=await readDirectorStateRetrieval(project,snapshot);
 snapshot.state.retrieval.shots[0].still={ref:{filename:'fixture-only.png',subfolder:'tests',type:'output'},runId:randomUUID(),sha256:'a'.repeat(64),receiptBound:true,verdict:null,error:null};
 const raw=`Shot 1: "${f.rail.label}" (ID: ${f.pier.id}) currently has a generated still (SHA: ${'a'.repeat(64)}) and no human verdict.`;
 const brain=fakeBrain(context,{answer:raw}),before=await store.getProjectReadOnly(f.id);
 /* R′ (2026-11-26): a creative request is the Director's reasoning and never gets a records fallback; an abstaining question keeps deploy 206's. */
 const answer=await answerDirectorConversation({project,production:snapshot,productionSummary:snapshot.summary,
  text:'Tell me about the pier.',focusShot:project.shots[0],turns:[],fieldSummary:'Current opening.'});
 assert.equal(answer.source,'withheld');assert.ok(answer.reading.validation.some(row=>row.startsWith('record-identity:')));
 assert.equal(brain.completions.length,1);assert.ok(!answer.text.includes(raw));
 assert.match(answer.text,/factual claims could not be verified/);assert.match(answer.text,/review|verdict|approval/i);
 assert.doesNotMatch(answer.text,/Next step: Approve and build/);
 const [pass]=await readPass(f.id,answer.roomPassId);
 assert.equal(pass.status,'thin');assert.deepEqual([pass.answer,pass.answerHeld],[null,'withheld']);assert.deepEqual(auditAnswers(answer.roomPassId),[raw]);
 assert.deepEqual(await store.getProjectReadOnly(f.id),before);
 assert.equal(cockpitDb().prepare('SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?').get(f.id).n,0);
});
test("a model answer that swaps current Shot IDs is withheld with current production records and the raw Room preserved (deploy 206's own words)",async context=>{
 const f=await fixture(),project=await store.getProjectReadOnly(f.id);
 const snapshot={messages:[],question:null,summary:'Review the current openings.',state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null}};
 const {readDirectorStateRetrieval}=await import('@/lib/director/project-conversation-server');
 snapshot.state.retrieval=await readDirectorStateRetrieval(project,snapshot);
 snapshot.state.retrieval.shots[0].still={ref:{filename:'fixture-only.png',subfolder:'tests',type:'output'},runId:randomUUID(),sha256:'a'.repeat(64),receiptBound:true,verdict:null,error:null};
 const raw=`Shot 1: "${f.rail.label}" (ID: ${f.pier.id}) currently has a generated still (SHA: ${'a'.repeat(64)}) and no human verdict.`;
 const brain=fakeBrain(context,{answer:raw}),before=await store.getProjectReadOnly(f.id);
 const answer=await answerDirectorConversation({project,production:snapshot,productionSummary:snapshot.summary,
  text:'Recommend the next operational step without changing anything.',focusShot:project.shots[0],turns:[],fieldSummary:'Current opening.'});
 assert.equal(answer.source,'withheld');assert.ok(answer.reading.validation.some(row=>row.startsWith('record-identity:')));
 assert.equal(brain.completions.length,1);assert.ok(!answer.text.includes(raw));
 assert.match(answer.text,/factual claims could not be verified/);assert.match(answer.text,/review|verdict|approval/i);
 assert.doesNotMatch(answer.text,/Next step: Approve and build/);
 const [pass]=await readPass(f.id,answer.roomPassId);
 assert.equal(pass.status,'thin');assert.deepEqual([pass.answer,pass.answerHeld],[null,'withheld']);assert.deepEqual(auditAnswers(answer.roomPassId),[raw]);
 assert.deepEqual(await store.getProjectReadOnly(f.id),before);
 assert.equal(cockpitDb().prepare('SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?').get(f.id).n,0);
});

test("a reply that names a setting that does not exist is withheld by the header chat's own guard, and the record keeps it", async (context) => {
  const f = await fixture();
  const invented = "Set face-anchors: true on the rail and it will hold.";
  fakeBrain(context, { answer: invented });
  const before = await store.getProject(f.id);

  const body = await (await POST(post({ text: "@Shot 1 how do I keep her face steady?", shotId: f.rail.id }), f.context)).json();
  assert.ok(!body.assistantMessage.text.includes(invented), "the reply itself never reaches the artist");
  assert.doesNotMatch(body.assistantMessage.text, /it will hold/);
  assert.match(body.assistantMessage.text, /withheld my own answer because it referred to settings that do not exist in this app\./, "said as not existing");
  assert.doesNotMatch(JSON.stringify(body.assistantMessage), /face-anchor|face anchor/, "S1 disclosure audit: the reply never repeats what it withheld");
  assert.match(body.assistantMessage.text, /Next step: /, "the scripted guidance takes its place");
  assert.match(body.assistantMessage.text, /Shot: The rail \(#1\)/, "with the exact stored fields");

  const [pass] = await readPass(f.id, body.assistantMessage.roomPassId);
  assert.equal(pass.status, "thin");
  assert.deepEqual([pass.answer, pass.answerHeld], [null, "withheld"]);
  assert.deepEqual(auditAnswers(body.assistantMessage.roomPassId), [invented], "what the Director actually said stays in its audit record");
  assert.match(pass.dropped[0].reason, /^invented-setting: sha256 [0-9a-f]{64}, \d+ chars$/, "S1 disclosure audit: the finding by kind and hash, never the setting");
  assert.ok(ledgerEvidence(body.assistantMessage.id).some((line) => /WITHHELD/.test(line)));
  assert.deepEqual(await store.getProject(f.id), before);
});

test("with the Director's reading offline, the answer is the program's next step and the exact stored fields, never an error", async (context) => {
  const f = await fixture();
  const brain = fakeBrain(context, { online: false });
  const factual = await (await POST(post({ text: "@Shot 1 what should I do next?", shotId: f.rail.id }), f.context)).json();
  assert.equal(factual.assistantMessage.conversation.reading.mode,"records","a selected Shot no longer hides the current project decision");
  assert.equal(brain.urls.length,0,"known next-step status needs no model, even offline");
  const response = await POST(post({ text: "@Shot 1 recommend a creative approach for the next step.", shotId: f.rail.id }), f.context);
  assert.equal(response.status, 200, "an offline brain is not an error");
  const body = await response.json();
  /* The program as the conversation reads it, with the planning table: a film whose Shots exist before its planning ran is at its production step. */
  const { readProgram } = await import("@/lib/director/conversation-server");
  const program = await readProgram(await store.getProject(f.id), { listCharacters: async () => [], staleSketchPanelIds: async () => [] });
  assert.ok(program.current, "the fixture has a next step");
  const text = body.assistantMessage.text;
  assert.ok(text.startsWith(`${DIRECTOR_ADVISOR_ONLY_MESSAGE} No action was applied.`));
  assert.match(text, /cannot read the project right now/);
  assert.ok(text.includes(`Next step: ${program.current.label}.`), text);
  assert.ok(text.includes(body.conversation.summary), "the grounded canonical production summary");
  assert.ok(text.includes("in this conversation"), "Film fallback keeps the interaction with the current question");
  assert.match(text, /Shot: The rail \(#1\)[\s\S]*Status: /, "the exact-field summary it always gave");
  assert.doesNotMatch(text, /paused while the evidence contract/);
  assert.equal(body.assistantMessage.roomPassId, null, "no call, no pass");
  assert.equal(brain.completions.length, 0);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(f.id).n, 0);
});

test("a brain call that fails falls back to scripted guidance and its record keeps the error", async (context) => {
  const f = await fixture();
  fakeBrain(context, { completionStatus: 500 });
  /* R′ (2026-11-26): a creative request is the Director's reasoning and never gets a records fallback; an abstaining question keeps deploy 206's. */
  const response = await POST(post({ text: "Tell me about the pier.", shotId: null }), f.context);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.match(body.assistantMessage.text, /could not finish reading the project/);
  assert.match(body.assistantMessage.text, /No shot is selected or named\./);
  const [pass] = await readPass(f.id, body.assistantMessage.roomPassId);
  assert.equal(pass.status, "failed");
  assert.equal(pass.answer, null);
  assert.match(pass.error, /Brain error 500/);
  assert.equal(body.assistantMessage.conversation.reading.status,"failed","a failed model call is never an ordinary successful creative answer");
  assert.equal(body.assistantMessage.conversation.reading.modelInvoked,true);
  assert.match(body.assistantMessage.conversation.reading.error,/Brain error 500/);
});
test("a brain call that fails on deploy 206's own creative request says it failed and why, with no scripted records guidance (R′), and its record keeps the error", async (context) => {
  const f = await fixture();
  fakeBrain(context, { completionStatus: 500 });
  const response = await POST(post({ text: "Suggest how to develop the pier in the treatment.", shotId: null }), f.context);
  assert.equal(response.status, 200);
  const body = await response.json();
  /* R′ (2026-11-26), a behaviour change: deploy 206 followed the failure with the scripted guidance and the field summary; a
     creative request (disposition story) says why it has no answer and nothing of the records. */
  assert.match(body.assistantMessage.text, /^Model request failed: /);
  assert.match(body.assistantMessage.text, /could not answer this just now/);
  assert.doesNotMatch(body.assistantMessage.text, /records|scripted guidance|No shot is selected or named/i);
  const [pass] = await readPass(f.id, body.assistantMessage.roomPassId);
  assert.equal(pass.status, "failed");
  assert.equal(pass.answer, null);
  assert.match(pass.error, /Brain error 500/);
  assert.equal(body.assistantMessage.conversation.reading.status,"failed","a failed model call is never an ordinary successful creative answer");
  assert.equal(body.assistantMessage.conversation.reading.modelInvoked,true);
  assert.match(body.assistantMessage.conversation.reading.error,/Brain error 500/);
});

test("a prompt-fit failure with existing production media uses current records instead of an obsolete program step", async context => {
  const f = await fixture();
  const ref = await saveOutputFile(`context-failure/${f.id}`, "current.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64"));
  await store.updateShot(f.id,f.rail.id,{keyframe:ref});
  const before=await store.getProjectReadOnly(f.id);
  const brain=fakeBrain(context,{countTokens:()=>100000});
  /* R′ (2026-11-26): a creative request is the Director's reasoning and never gets a records fallback; an abstaining question keeps deploy 206's. */
  const body=await (await POST(post({text:"Tell me about the pier.",shotId:f.rail.id}),f.context)).json();
  assert.match(body.assistantMessage.text,/current project records/);
  assert.match(body.assistantMessage.text,/2 production Shots, 1 selected production stills and 0 selected clips/);
  assert.doesNotMatch(body.assistantMessage.text,/Next step: Approve and build/);
  assert.equal(body.assistantMessage.conversation.reading.modelInvoked,false);
  assert.equal(body.assistantMessage.conversation.reading.status,"failed");
  assert.equal(body.assistantMessage.roomPassId,null);
  assert.equal(brain.completions.length,0);
  assert.deepEqual(await store.getProjectReadOnly(f.id),before,"fallback cannot accept or regenerate the saved image");
});
test("a prompt-fit failure with existing production media uses current records instead of an obsolete program step (deploy 206's own words)", async context => {
  const f = await fixture();
  const ref = await saveOutputFile(`context-failure/${f.id}`, "current.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64"));
  await store.updateShot(f.id,f.rail.id,{keyframe:ref});
  const before=await store.getProjectReadOnly(f.id);
  const brain=fakeBrain(context,{countTokens:()=>100000});
  const body=await (await POST(post({text:"Suggest the next operational step from the current image review records.",shotId:f.rail.id}),f.context)).json();
  assert.match(body.assistantMessage.text,/current project records/);
  assert.match(body.assistantMessage.text,/2 production Shots, 1 selected production stills and 0 selected clips/);
  assert.doesNotMatch(body.assistantMessage.text,/Next step: Approve and build/);
  assert.equal(body.assistantMessage.conversation.reading.modelInvoked,false);
  assert.equal(body.assistantMessage.conversation.reading.status,"failed");
  assert.equal(body.assistantMessage.roomPassId,null);
  assert.equal(brain.completions.length,0);
  assert.deepEqual(await store.getProjectReadOnly(f.id),before,"fallback cannot accept or regenerate the saved image");
});

test("rundown, undo, recommendation, settings and reorder keep their deterministic paths and never reach the brain", async (context) => {
  const f = await fixture();
  const brain = fakeBrain(context, { answer: "should never be asked" });
  const before = await store.getProject(f.id);

  const rundown = await (await POST(post({ text: "give me a rundown" }), f.context)).json();
  assert.equal(rundown.assistantMessage.report.kind, "rundown");
  const undo = await (await POST(post({ text: "undo" }), f.context)).json();
  assert.match(undo.assistantMessage.text, /nothing for it to undo/);
  const redo = await (await POST(post({ text: "@Shot 1 redo", shotId: f.rail.id }), f.context)).json();
  assert.equal(redo.assistantMessage.action, "recommendation");
  assert.equal(redo.plan.action, "reply");
  const settings = await (await POST(post({ text: "@Shot 1 what settings did this render use?", shotId: f.rail.id }), f.context)).json();
  assert.ok(settings.runSettingsEvidence, "the receipt explainer answers a settings question");
  const reorder = await propose(post({ shotId: f.pier.id, direction: "earlier" }), f.context);
  assert.equal(reorder.status, 201);

  assert.equal(brain.urls.length, 0, `no deterministic path reached the brain: ${brain.urls.join(", ")}`);
  for (const message of [rundown, undo, redo, settings].map((entry) => entry.assistantMessage)) assert.equal(message.roomPassId, undefined);
  assert.deepEqual(await store.getProject(f.id), before, "none of them wrote a project field");
});


test("compound completion and current-review questions answer the actual canonical gate instead of incidental job history",async context=>{
  const f=await filmAwarenessFixture();
  const look=artifacts.acceptPlanningChoice(f.id,"film.look",f.current.id,"C",content=>({...content,chosen:"C"}),content=>content.chosen,{decidedBy:"fixture-artist"}).artifact;
  const design=await import("@/lib/projects/planning/stages/film-design"),locations=await import("@/lib/projects/location-store");
  const project=await store.getProject(f.id);
  const accept=(kind,content,inputs)=>artifacts.acceptPlanningArtifact(f.id,kind,artifacts.createPlanningDraft({projectId:f.id,kind,key:"",schemaVersion:1,passVersion:"fixture-current-handoff",origin:"artist-edit",inputs,content}).id,{decidedBy:"fixture-artist"}).artifact;
  const style=accept("film.design.style",filmStyleFixture(),await design.filmStyleStage.inputs(project,""));
  const cast=accept("film.design.presence",{embodiment:"human",people:f.cast.map(person=>({characterId:person.id,form:person.castForm.form,pronoun:person.castForm.pronoun,wardrobe:null})),nonPerson:[]},await design.filmPresenceStage.inputs(project,""));
  const location=await locations.createLocation({name:"Saved Observatory Room",description:"An existing round room with a steel hatch and turning instruments."});
  await locations.updateLocation(location.id,{image:f.cast[0].sourceArtifact.ref});
  const paragraph="The round stone room contains the existing steel hatch, a recessed console and already turning instruments beneath the ceiling lamps.";
  const placeContent={...filmPlaceFixture(),locationId:location.id,paragraph,furniture:["steel hatch"],allowedSceneIds:[f.notes.content.notes.scenes[0].id]};
  assert.equal(parseFilmPlaceV1(placeContent).ok,true,"the bound place fixture satisfies the real literal-anchor contract");
  const place=artifacts.createPlanningDraft({projectId:f.id,kind:"film.design.place",key:"hall",schemaVersion:1,passVersion:"fixture-current-handoff",origin:"artist-edit",inputs:await design.filmPlaceStage.inputs(project,"hall"),
    content:placeContent});
  const before=await store.getProject(f.id),beforeArtifacts=["film.notes","film.look","film.design.style","film.design.presence","film.design.place"].flatMap(kind=>artifacts.listPlanningArtifactsOfKind(f.id,kind)),beforeJobs=planningJobs.listPlanningJobs(f.id);
  const brain=fakeBrain(context,{online:false});
  const text="What is completed, and which genuinely new creative decision needs my review now? Use the current accepted versions and latest proposal. Do not ask me to repeat saved selections or rerun completed jobs.";
  const variants=[text,"What have we finished and what needs my approval now?","Summarize what is done and the pending creative review."];
  const responses=[];
  for(const query of variants){const response=await POST(post({text:query,shotId:null,requestId:`fixture-handoff-${randomUUID()}`}),f.context);assert.equal(response.status,200);responses.push(await response.json());}
  const body=responses[0],answer=body.assistantMessage.text,reading=body.assistantMessage.conversation.reading;
  assert.equal(reading.mode,"records");assert.equal(reading.modelInvoked,false);assert.equal(body.assistantMessage.roomPassId,null);
  for(const row of [f.notes,look,style,cast]){
    assert.ok(answer.includes(`v${row.version}`));assert.ok(reading.sources.some(source=>source.id===row.id&&source.version===row.version),"every summarized accepted stage has its actual artifact evidence");
  }
  assert.ok(answer.includes("Film style lock")&&answer.includes("Film cast"),"completion includes the already accepted design stages");
  assert.equal(body.conversation.question.binding.artifactId,place.id);assert.equal(body.conversation.question.locationChoice.selected.id,location.id);
  assert.ok(answer.includes(paragraph),"the real new location design is summarized from its exact bound artifact");
  assert.ok(answer.includes(location.name),"the saved selected source is named without asking for a repeat selection");
  for(const response of responses){assert.equal(response.assistantMessage.conversation.reading.mode,"records");assert.ok(response.assistantMessage.text.includes(paragraph));assert.ok(response.assistantMessage.text.includes("Film cast"));}
  assert.deepEqual(directorFactRequest(text).topics,["project","production","next"],"compound handoff includes current output status and decision rather than incidental job history");
  assert.deepEqual(directorFactRequest("What is done, and what do I need to review next?").topics,["project","production","next"]);
  assert.deepEqual(directorFactRequest("Which planning jobs completed?").topics,["jobs"]);
  assert.deepEqual(directorFactRequest("How many proof images completed, and what needs review next?").topics,["proofs","next"],"an explicit proof count remains requested alongside its next review");
  assert.ok(directorFactRequest("What is completed in this Shot, and what needs review now?",mkShot()).topics.includes("next"),"selected Shot context does not suppress the project handoff");
  assert.equal(directorFactRequest("Suggest a new creative direction after the completed jobs."),null,"creative requests retain the existing model route");
  assert.match(answer,/already selected/i);assert.match(answer,/no new (?:image|Run)|no .*?(?:image|Run).*?required/i);
  assert.doesNotMatch(answer,/choose a valid direction|first reuse|queue(?:s)? (?:are |is )?idle|geography (?:is |has been )?(?:qualified|approved)|film (?:is |has been )?complete/i);
  for(const job of beforeJobs)assert.equal(answer.includes(job.id),false,"historical job IDs do not replace the current creative handoff");
  const history=await (await POST(post({text:"Show the completed planning job history.",shotId:null}),f.context)).json();
  /* Each job by its step's name and status; its id only when the message asks for ids (plain names, 2026-11-24). */
  assert.ok(beforeJobs.some(job=>history.assistantMessage.text.includes(`${planningStageName(job.stage)}: `)),"explicit job history still reaches its existing formatter");
  assert.ok(beforeJobs.every(job=>!history.assistantMessage.text.includes(job.id)),"in words");
  const historyIds=await (await POST(post({text:"Show the completed planning job history with the job ids.",shotId:null}),f.context)).json();
  assert.ok(beforeJobs.some(job=>historyIds.assistantMessage.text.includes(job.id)),"asked for, the ids are given");
  const proofCounts=await (await POST(post({text:"How many proof images completed, and what needs review next?",shotId:null}),f.context)).json();
  assert.match(proofCounts.assistantMessage.text,/C: 6 completed current concept proofs/);assert.ok(proofCounts.assistantMessage.text.includes(paragraph));assert.equal(proofCounts.assistantMessage.conversation.reading.modelInvoked,false);
  assert.deepEqual(brain.urls,[],"record answers do not call health, tokenization or inference");
  assert.deepEqual(await store.getProject(f.id),before);assert.deepEqual(planningJobs.listPlanningJobs(f.id),beforeJobs);
  assert.deepEqual(["film.notes","film.look","film.design.style","film.design.presence","film.design.place"].flatMap(kind=>artifacts.listPlanningArtifactsOfKind(f.id,kind)),beforeArtifacts);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(f.id).n,0);
});

test("R5 I15 probe: a change of feel asked of the story, on a Film with Notes accepted and the look waiting, carries the guidance line", async context => {
  const f = await filmAwarenessFixture(), brain = fakeBrain(context, { answer: "The ending reads cool; a low amber light on the jetty would warm it. Nothing was changed by this message." });
  const convo = await (await GET(new Request("http://sandbox/api"), f.context)).json();
  const reply = convo.question ? { replyToMessageId: convo.question.binding.messageId } : {};
  const response = await POST(post({ text: "Make the ending warmer.", shotId: null, requestId: `warmer-${randomUUID()}`, ...reply }), f.context);
  const body = await response.json();
  console.log("PROBE", response.status, JSON.stringify(reply), brain.completions.length, JSON.stringify(body.assistantMessage?.text).slice(0, 300), JSON.stringify(body.assistantMessage?.conversation?.reading?.provenance?.route));
  const prompt = brain.completions.map(row => row.messages.map(message => message.content).join("\n")).join("\n");
  console.log("PROBE-HAS-LINE", /creative direction, not an operation to refuse/.test(prompt), prompt.length);
});
