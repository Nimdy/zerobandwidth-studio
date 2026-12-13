/**
 * CHOOSING A LOOK CARRIES ON BY ITSELF (owner, 2026-12-04). A new artist was stuck on step 2 for a day: choosing a look
 * stopped at a style draft written for the look before, and the next style waited for a Fix over one word. Here the real
 * Director route, planning owner, planning runner, acceptance, board write and hand-off run on isolated stores; only the
 * planner's answers are canned. Every path ends either with the cast waiting for the artist, or with a plain reason.
 *
 * Mutations that must fail here: dropping the artist-turn check in `step` or `stands` (the authority test), dropping the
 * look comparison in `stands` (the other-look test), reading blocks or gates as a stop (the leftover-findings test),
 * accepting over a current accepted style (the later-change test), and the runner's start kick (the restart test).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { planningRoute, PITCH_TITLES } from "./semantic-planning-fixture.mjs";
import { filmStyleFixture } from "./film-design-fixture.mjs";

const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const store = await import("@/lib/projects/store");
const runner = await import("@/lib/projects/planning/runner");
const { planningPass, registerPlanningPass } = await import("@/lib/projects/planning/registry");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { acceptPlanningStageArtifact, queuePlanningRun } = await import("@/lib/projects/planning/planning-route-server");
const { executeDirectorPlanningCommand, readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { advanceFilmLookContinuations, readFilmLookContinuations } = await import("@/lib/director/look-continuation-server");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { STORYBOARD_SKETCH_ENGINES, storyboardSketchEngineHardwareRefusal } = await import("@/lib/projects/storyboard-board-types");
const { parseFilmLookV1 } = await import("@/lib/projects/planning/film-look-types");

const STYLE = "film-design-style", CAST = "film-design-presence";
/* The planner's canned answers, by project: the style (or what it does instead), and the cast. */
const answers = new Map(), written = [];
const answer = (projectId) => answers.get(projectId) ?? {};
for (const stage of [STYLE, CAST]) registerPlanningPass(stage, { ...planningPass(stage), run: async (context) => {
  written.push({ projectId: context.projectId, stage });
  const canned = answer(context.projectId);
  if (stage === CAST) return { content: { embodiment: "human", people: [{ characterId: canned.actor, form: "a woman", pronoun: "she", wardrobe: null }], nonPerson: [] }, findings: [] };
  if (canned.hold) await canned.hold;
  if (canned.fail) throw new Error(canned.fail);
  return { content: { ...filmStyleFixture(), ...canned.style }, findings: canned.findings ?? [] };
} });
const OPTIONS = { heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, kickGpuWorker: () => undefined, plannerResidency: { configured: () => false } };
runner.ensurePlanningRunner(OPTIONS);
after(async () => { runner.abandonPlanningRunnerForTests(); await new Promise((resolve) => setTimeout(resolve, 200)); });

async function until(read, label, ms = 8_000) {
  for (const end = Date.now() + ms; ;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}
async function film(context, canned = {}) {
  const route = await planningRoute(context, { phase: "pitches" });
  const look = artifacts.listPlanningArtifactVersions(route.id, "film.look", "")[0], actor = look.content.pitches[0].cast[0].characterId;
  answers.set(route.id, { actor, ...canned });
  const send = async (text, command) => route.call({ text, shotId: null, requestId: `look-${randomUUID()}`, command });
  const choose = async (letter) => { const { state } = await route.snapshot(); return send(`Let's use ${letter}.`, { kind: "choose-pitch", binding: state.lookBinding, choice: letter, continueTextPlanning: true }); };
  const carryOn = () => send("Carry on with this look.", { kind: "continue-from-look" });
  const accepted = () => artifacts.currentAcceptedPlanningArtifact(route.id, "film.design.style", "");
  const styles = () => artifacts.listPlanningArtifactVersions(route.id, "film.design.style", "");
  const casts = () => artifacts.listPlanningArtifactVersions(route.id, "film.design.presence", "");
  const runs = (stage) => written.filter((row) => row.projectId === route.id && row.stage === stage).length;
  const latest = () => readFilmLookContinuations(route.id).at(-1) ?? null;
  const ended = (status) => until(() => { const row = latest(); return row?.status === status ? row : null; }, `${status} (is ${latest()?.status}: ${latest()?.reason?.text ?? ""})`);
  const castWaiting = () => until(() => casts().find((row) => row.status === "draft"), `the cast draft (${latest()?.status}: ${latest()?.text})`);
  /** A style drafted earlier from inputs that no longer stand: the live film's blocker. */
  const staleStyle = () => artifacts.createPlanningDraft({ projectId: route.id, kind: "film.design.style", key: "", schemaVersion: 1, passVersion: "film-design-style@4", origin: "brain",
    inputs: { "film.look:": "9".repeat(64) }, content: filmStyleFixture() });
  /** A style drafted from exactly what the planning owner reads now, as a Run would have written it. */
  const currentStyle = async (findings = []) => artifacts.createPlanningDraft({ projectId: route.id, kind: "film.design.style", key: "", schemaVersion: 1, passVersion: "film-design-style@5", origin: "brain",
    inputs: await planningPass(STYLE).inputs(await store.getProject(route.id), ""), content: { ...filmStyleFixture(), ...answer(route.id).style }, findings });
  const plainChoose = async (letter) => acceptPlanningStageArtifact(route.id, "film-look", { artifactId: (await route.snapshot()).state.lookBinding.artifactId, choice: letter });
  return { ...route, look, send, choose, carryOn, accepted, styles, casts, runs, latest, ended, castWaiting, staleStyle, currentStyle, plainChoose };
}
const JARGON = /Film style lock|artist gate|proposal|Text planning is waiting|Planner/;

test("choosing a look with an old style draft in the way writes its style, approves it with the look, and leaves the cast waiting", async (context) => {
  const f = await film(context);
  f.staleStyle();
  const { status, json } = await f.choose("B");
  assert.equal(status, 200, json.error);
  assert.equal(json.assistantMessage.text, `You chose ${PITCH_TITLES.B}. I'm writing its visual style, then your cast.`);
  const cast = await f.castWaiting(), done = await f.ended("done");
  const style = f.accepted();
  assert.equal(style.inputs["film.look:"], artifacts.currentAcceptedPlanningArtifact(f.id, "film.look", "").contentSha, "the style is the chosen look's own");
  assert.equal(style.decidedBy, "artist");
  assert.match(style.decisionId, new RegExp(`^with-look: .*${json.userMessage.id}`), "the decision traces to the artist's own turn");
  assert.equal(done.styleArtifactId, style.id);
  assert.equal(cast.decidedAt, null, "the cast waits for the artist");
  assert.ok((await store.getProject(f.id)).storyboardBoard?.styleContract, "the style is on the board");
  assert.deepEqual([f.runs(STYLE), f.runs(CAST)], [1, 1]);
  const snapshot = await f.snapshot();
  assert.equal(snapshot.question.binding.stage, CAST);
  assert.equal(snapshot.state.lookContinuation.text, "Your visual style is ready. Next, your cast.");
  const said = snapshot.messages.filter((row) => row.id === `director-accepted:${style.id}` || row.id === `director-planning:${done.stylePlanningJobId}` || row.id === `director-planning:${done.nextPlanningJobId}`).map((row) => row.text);
  assert.deepEqual(said.sort(), [`I wrote the visual style for ${PITCH_TITLES.B}.`, "Your cast is ready for you to look at.", "Your visual style is ready. Next, your cast."].sort());
  for (const text of [json.assistantMessage.text, ...said]) assert.doesNotMatch(text, JARGON);
});

test("the craft findings left on the style, a gate and a block, stop nothing: they are recorded as accepted with the look", async (context) => {
  const findings = [{ code: "MUSICWORD", severity: "gate", path: "world", message: "writes the music into the picture (rhythmic)" },
    { code: "S12", severity: "block", path: "formatTags", message: "asks for depth (depth of field)" }];
  const f = await film(context, { style: { formatTags: "photographic film still, macro depth of field" }, findings });
  await f.choose("A");
  await f.castWaiting();
  assert.match(f.accepted().decisionId, /^acknowledged: accepted with the look you chose: A, /);
  assert.deepEqual(f.accepted().findings.map((row) => row.code), ["MUSICWORD", "S12"], "they stay on the version");
  assert.match((await store.getProject(f.id)).storyboardBoard.styleContract.tags, /depth of field/, "and the board has it");
});

test("a real problem stops before the style is approved, and says what it is", async (context) => {
  const cast = await film(context, { findings: [{ code: "CAST", severity: "block", path: "cast", message: "It puts a man where Mara is." }] });
  await cast.choose("A");
  assert.equal((await cast.ended("stopped")).text, "The visual style changes who is in your film, so I stopped: It puts a man where Mara is.");
  assert.equal(cast.accepted(), null);
  /* Asked to carry on, it writes another style instead of stopping at the same one. */
  answers.set(cast.id, { ...answers.get(cast.id), findings: [] });
  await cast.carryOn(); await cast.castWaiting();
  assert.equal(cast.runs(STYLE), 2);

  const refusedEngine = STORYBOARD_SKETCH_ENGINES.find((row) => storyboardSketchEngineHardwareRefusal(row.id, process.env.COCKPIT_HARDWARE_PROFILE));
  if (refusedEngine) {
    const hardware = await film(context, { style: { sketch: { ...filmStyleFixture().sketch, engine: refusedEngine.id } } });
    await hardware.choose("A");
    const stop = await hardware.ended("stopped");
    assert.equal(stop.reason.code, "hardware");
    assert.match(stop.text, /^This machine can't draw the sketches the visual style asks for: /);
    assert.equal(hardware.accepted(), null);
  }

  const failed = await film(context, { fail: "The Director's answer was not readable." });
  await failed.choose("A");
  assert.equal((await failed.ended("stopped")).text, "I couldn't write the visual style: The Director's answer was not readable.");
  assert.equal((await failed.snapshot()).state.lookContinuation.reason.code, "failed");

  let release; const moved = await film(context, { hold: new Promise((resolve) => { release = resolve; }) });
  await moved.choose("A");
  await until(() => moved.runs(STYLE), "the style pass");
  await store.updateProject(moved.id, { brief: "Two brothers sail past the last lighthouse and never look back." });
  release();
  const inputs = await moved.ended("stopped");
  assert.equal(inputs.reason.code, "inputs");
  assert.match(inputs.text, /^Your story or your cast changed after these looks were made/);
  assert.equal(moved.accepted(), null);
});

test("a board whose own panels the style would replace waits for the artist's yes, with nothing approved", async (context) => {
  const f = await film(context);
  await f.choose("A"); await f.castWaiting();
  await store.addStoryboardPanel(f.id, { beat: "Hand", sketchPrompt: "A drawing the artist made.", sceneNumber: 1 });
  assert.ok((await store.getProject(f.id)).storyboardBoard.panels.some((panel) => !panel.plan), "precondition: a panel made by hand");
  const before = f.accepted().id;
  await f.choose("C");
  const stop = await f.ended("stopped");
  assert.equal(stop.reason.code, "confirm");
  assert.match(stop.text, /^I need your yes first\. This board holds 1 panel a person wrote/);
  assert.equal(f.accepted().id, before, "the style in use is untouched");
});

test("a locked style is left as it is, and said", async (context) => {
  const f = await film(context);
  await f.choose("A"); await f.castWaiting();
  artifacts.setPlanningArtifactLock(f.id, "film.design.style", "", true);
  const before = f.accepted().id;
  await f.choose("B");
  assert.equal((await f.ended("stopped")).text, "Your visual style is locked, so I left it as it is. Unlock it, then carry on with this look.");
  assert.equal(f.accepted().id, before);
});

test("a restart between the style finishing and its approval still ends approved, exactly once", async (context) => {
  const f = await film(context);
  let release; answers.set(f.id, { ...answers.get(f.id), hold: new Promise((resolve) => { release = resolve; }) });
  await f.choose("A");
  const job = await until(() => jobs.activePlanningJob(f.id, STYLE, ""), "the style pass");
  await until(() => f.runs(STYLE), "the style pass running");
  /* The process dies holding the pass; its draft lands and settles with nobody there to carry on from it. */
  runner.abandonPlanningRunnerForTests();
  release();
  const draft = await f.currentStyle();
  cockpitDb().prepare("UPDATE planning_jobs SET status = 'done', artifact_id = ? WHERE id = ?").run(draft.id, job.id);
  assert.equal(f.accepted(), null, "precondition: finished, not approved");
  runner.ensurePlanningRunner(OPTIONS);
  await f.castWaiting(); await f.ended("done");
  await Promise.all([advanceFilmLookContinuations(), advanceFilmLookContinuations()]);
  assert.equal(f.accepted().id, draft.id);
  assert.equal(f.styles().filter((row) => row.decidedAt).length, 1, "one approval");
  assert.equal(jobs.listPlanningJobs(f.id, { stage: CAST }).length, 1, "one cast pass");
  assert.equal(f.runs(STYLE), 1, "the style was not written again");
});

test("a busy store right after the approval commits finishes the same approval, never a second one", async (context) => {
  const f = await film(context);
  await f.plainChoose("A"); const draft = await f.currentStyle();
  const turn = await appendDirectorMessage(f.id, { role: "user", shotId: null, shotLabel: null, text: "Carry on with this look." });
  let accepts = 0;
  const accept = async (...args) => { const result = await acceptPlanningStageArtifact(...args); if ((accepts += 1) === 1) throw new artifacts.PlanningStoreBusyError("busy"); return result; };
  await executeDirectorPlanningCommand(f.id, await f.snapshot(), { kind: "continue-from-look" }, { look: { accept } }, { requestId: randomUUID(), userMessageId: turn.id });
  assert.equal(accepts, 2);
  assert.equal(f.accepted().id, draft.id);
  await f.castWaiting();
});

test("choosing another look ends the first: its style pass stops, and only the new look's style is approved", async (context) => {
  let release; const f = await film(context, { hold: new Promise((resolve) => { release = resolve; }) });
  await f.choose("A");
  const first = await until(() => jobs.activePlanningJob(f.id, STYLE, ""), "A's style pass");
  await until(() => f.runs(STYLE), "A's style running");
  answers.set(f.id, { ...answers.get(f.id), hold: null });
  const { json } = await f.choose("B");
  assert.equal(json.assistantMessage.text, `You chose ${PITCH_TITLES.B}. I'm writing its visual style, then your cast.`);
  release();
  await f.castWaiting();
  assert.equal(jobs.getPlanningJob(first.id).status, "cancelled");
  assert.deepEqual(readFilmLookContinuations(f.id).map((row) => [row.letter, row.status, row.styleAccepted]), [["A", "ended", false], ["B", "done", true]]);
  assert.equal(f.styles().filter((row) => row.decidedAt).length, 1);
  assert.equal(f.accepted().inputs["film.look:"], artifacts.currentAcceptedPlanningArtifact(f.id, "film.look", "").contentSha);
});

test("a cast still waiting from the look before is written again for the new one", async (context) => {
  const f = await film(context);
  await f.choose("A"); const before = await f.castWaiting(); await f.ended("done");
  /* Another world for B's film, so its cast is made from other words. */
  await f.choose("B");
  await until(() => f.casts().find((row) => row.status === "draft" && row.version > before.version), "B's own cast");
  assert.equal(readFilmLookContinuations(f.id).at(-1).status, "done");
});

test("another look chosen in the moment before the approval commits: the old look's style is not approved", async (context) => {
  const f = await film(context);
  await f.plainChoose("A"); const draft = await f.currentStyle();
  const turn = await appendDirectorMessage(f.id, { role: "user", shotId: null, shotLabel: null, text: "Carry on with this look." });
  /* Everything admitted it; the artist's other choice lands during the last await before the commit. */
  const accept = async (projectId, stage, body, authority) => acceptPlanningStageArtifact(projectId, stage, body, { ...authority, stands: () => {
    const look = artifacts.currentAcceptedPlanningArtifact(f.id, "film.look", "");
    artifacts.acceptPlanningChoice(f.id, "film.look", look.id, "B", (content) => ({ ...content, chosen: "B" }), (content) => content.chosen, { decidedBy: "artist" });
    authority.stands();
  } });
  await executeDirectorPlanningCommand(f.id, await f.snapshot(), { kind: "continue-from-look" }, { look: { accept } }, { requestId: randomUUID(), userMessageId: turn.id });
  assert.equal(artifacts.getPlanningArtifact(draft.id).status, "draft");
  assert.equal(f.latest().status, "ended");
});

test("without the artist's recorded turn nothing is approved", async (context) => {
  const f = await film(context);
  await f.plainChoose("A");
  const draft = await f.currentStyle();
  const snapshot = await f.snapshot();
  await assert.rejects(executeDirectorPlanningCommand(f.id, snapshot, { kind: "continue-from-look" }), /your own recorded turn/);
  await assert.rejects(executeDirectorPlanningCommand(f.id, snapshot, { kind: "continue-from-look" }, {}, { requestId: randomUUID(), userMessageId: "nobody-said-this" }), /Only your own choice of a look/);
  await assert.rejects(executeDirectorPlanningCommand(f.id, snapshot, { kind: "new-looks" }, {}, { requestId: randomUUID(), userMessageId: "nobody-said-this" }), /only when you ask for them yourself/);
  assert.equal(readFilmLookContinuations(f.id).length, 0);
  /* And a turn that stops being there before the style is approved approves nothing. */
  let release; const g = await film(context, { hold: new Promise((resolve) => { release = resolve; }) });
  const { json } = await g.choose("A");
  await until(() => g.runs(STYLE), "the style pass");
  cockpitDb().prepare("DELETE FROM director_ledger WHERE id = ?").run(json.userMessage.id);
  release();
  assert.equal((await g.ended("stopped")).reason.code, "refused");
  assert.equal(g.accepted(), null);
  assert.equal(artifacts.getPlanningArtifact(draft.id).status, "draft");
});

test("a style changed after it was approved waits for the artist, and carrying on never approves the change", async (context) => {
  const f = await film(context);
  await f.choose("A"); await f.castWaiting(); await f.ended("done");
  const approved = f.accepted().id;
  await queuePlanningRun(f.id, STYLE, { key: "", fresh: true, note: "Warmer light." });
  const changed = await until(() => f.styles().find((row) => row.status === "draft"), "the changed style");
  await advanceFilmLookContinuations(); await f.carryOn(); await advanceFilmLookContinuations();
  assert.equal(f.accepted().id, approved);
  /* Nor from a first press: a film whose style the artist accepted before any of this has no earlier record. */
  cockpitDb().prepare("DELETE FROM director_ledger WHERE kind = 'film-look-continuation' AND project_id = ?").run(f.id);
  await f.carryOn(); await advanceFilmLookContinuations();
  assert.equal(f.accepted().id, approved);
  assert.equal(artifacts.getPlanningArtifact(changed.id).status, "draft");
  assert.equal((await f.snapshot()).question.binding.artifactId, changed.id, "it is asked about, as before");
});

test("continue-from-look frees a look from whatever state its style is in, and a second press starts nothing more", async (context) => {
  const states = {
    missing: async () => undefined,
    stale: async (f) => { f.staleStyle(); },
    failed: async (f) => { answers.set(f.id, { ...answers.get(f.id), fail: "It stopped." }); const { body } = await queuePlanningRun(f.id, STYLE, { key: "" });
      await until(() => jobs.getPlanningJob(body.planningJobId).status === "failed", "the failed style"); answers.set(f.id, { ...answers.get(f.id), fail: null }); },
    /* The live film, 2026-12-04: the style of the chosen look, with one word the checks did not like. */
    "a draft with a gate": async (f) => { await f.currentStyle([{ code: "MUSICWORD", severity: "gate", path: "world", message: "\"world\" writes the music into the picture (rhythmic)." }]); },
    accepted: async (f) => { const draft = await f.currentStyle(); await acceptPlanningStageArtifact(f.id, STYLE, { artifactId: draft.id }); },
  };
  for (const [name, arrange] of Object.entries(states)) {
    const f = await film(context);
    await f.plainChoose("A"); await arrange(f);
    const drafted = f.styles().find((row) => row.status === "draft" && row.inputs["film.look:"] !== "9".repeat(64));
    const presses = await Promise.all([f.carryOn(), f.carryOn()]);
    assert.deepEqual(presses.map((row) => row.status), [200, 200], `${name}: ${JSON.stringify(presses.map((row) => row.json.error ?? null))}`);
    const ready = !!drafted || name === "accepted";
    if (ready) assert.equal(presses[0].json.assistantMessage.text, "Your visual style is ready. Next, your cast.", name);
    await f.castWaiting(); await f.ended("done"); await f.carryOn(); await advanceFilmLookContinuations();
    assert.equal(jobs.listPlanningJobs(f.id, { stage: CAST }).length, 1, `${name}: one cast pass`);
    assert.equal(f.runs(STYLE), ready ? 0 : name === "failed" ? 2 : 1, `${name}: the style is written only when it is missing`);
    if (drafted) assert.equal(f.accepted().id, drafted.id, `${name}: the style on the page is the one approved`);
    assert.equal(readFilmLookContinuations(f.id).length, 1, `${name}: one record`);
  }
  const none = await film(context);
  assert.equal((await none.carryOn()).json.error, "Choose one of the three looks first.");
});

test("a film whose chosen look has an open part says who is missing, after approving the style", async (context) => {
  const f = await film(context);
  const raw = structuredClone(f.look.content);
  for (const pitch of raw.pitches) { pitch.cast = [{ needs: "a lighthouse keeper", why: "He answers." }]; pitch.keyFrames = pitch.keyFrames.map((frame) => ({ ...frame, presence: "anonymous", characterId: null, words: "A keeper stands by the lamp." })); }
  const parsed = parseFilmLookV1(raw); assert.equal(parsed.ok, true, parsed.error);
  artifacts.createPlanningDraft({ projectId: f.id, kind: "film.look", key: "", schemaVersion: 1, passVersion: "film-look@4", origin: "brain", inputs: f.look.inputs, content: parsed.value });
  await f.choose("A");
  const stop = await f.ended("stopped");
  assert.equal(stop.reason.code, "character");
  assert.equal(stop.styleAccepted, true);
  assert.equal(f.runs(CAST), 0);
});

test("the conversation asks nothing about a style that is being approved with its look", async (context) => {
  let release; const f = await film(context, { hold: new Promise((resolve) => { release = resolve; }) });
  await f.choose("A");
  await until(() => f.runs(STYLE), "the style pass");
  const project = await store.getProjectReadOnly(f.id);
  const now = await readDirectorConversation(project);
  assert.equal(now.question, null);
  assert.equal(now.state.lookContinuation.status, "writing");
  assert.equal(now.state.lookContinuation.text, `I'm writing the visual style for ${PITCH_TITLES.A}, then your cast.`);
  release(); await f.castWaiting();
});
