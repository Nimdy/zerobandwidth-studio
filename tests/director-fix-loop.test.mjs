/**
 * ONE FIX PRESS FIXES UNTIL CLEAN (owner, 2026-12-06: "i had to go through a few correction and it made me feel like I did
 * something wrong"). The real Director route, conversation owner, planning owner and planning runner run on isolated stores;
 * only the planner's answers are canned: how many problems its checks find on each version it writes (27, then 3, then 0).
 *
 * Mutations that must fail here: dropping the no-progress stop in `step` (the no-progress test), dropping the Fix-press
 * check where the conversation starts a loop (the free-text test), dropping the artist-turn or decision guards in `step`
 * (the artist and accept tests), dropping the runner's start kick or the adoption of a round queued before a restart (the
 * restart test).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { planningRoute } from "./semantic-planning-fixture.mjs";
import { filmStyleFixture } from "./film-design-fixture.mjs";

const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const store = await import("@/lib/projects/store");
const runner = await import("@/lib/projects/planning/runner");
const { planningPass, registerPlanningPass } = await import("@/lib/projects/planning/registry");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { advanceDirectorFixLoops, readDirectorFixLoops } = await import("@/lib/director/fix-loop-server");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { filmFixNote } = await import("@/lib/director/film-next-step");
const { directorConversationRows } = await import("@/lib/director/conversation-plain");
const { FILM_FIX_NOTE_HEAD, isFilmFixNote } = await import("@/lib/projects/planning/film-fix-note");
const { directorFixLoopCleanWords, directorFixLoopPartialWords, directorFixLoopRoundWords } = await import("@/lib/director/fix-loop");

const STYLE = "film-design-style", CAST = "film-design-presence";
/* By project: the cast's problem counts, one per pass in order (the first is the draft the look writes), and holds by pass. */
const answers = new Map(), written = [];
const problems = (count) => Array.from({ length: count }, (_, index) => ({ code: "TEST-FIX", severity: "block", path: "people", message: `Problem ${index + 1} is in the cast.` }));
for (const stage of [STYLE, CAST]) registerPlanningPass(stage, { ...planningPass(stage), run: async (context) => {
  const canned = answers.get(context.projectId);
  if (stage === STYLE) return { content: filmStyleFixture(), findings: [] };
  const index = written.filter((row) => row.projectId === context.projectId && row.stage === CAST).length;
  written.push({ projectId: context.projectId, stage });
  if (canned.holds?.[index]) await canned.holds[index];
  return { content: { embodiment: "human", people: [{ characterId: canned.actor, form: "a woman", pronoun: "she", wardrobe: null }], nonPerson: [] },
    findings: problems(canned.counts[Math.min(index, canned.counts.length - 1)]) };
} });
const OPTIONS = { heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, kickGpuWorker: () => undefined, plannerResidency: { configured: () => false } };
runner.ensurePlanningRunner(OPTIONS);
after(async () => { runner.abandonPlanningRunnerForTests(); await new Promise((resolve) => setTimeout(resolve, 200)); });

async function until(read, label, ms = 15_000) {
  for (const end = Date.now() + ms; ;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}
/** A Film whose cast draft waits with `counts[0]` problems the checks found. */
async function film(context, counts, holds = {}) {
  const route = await planningRoute(context, { phase: "pitches" });
  const look = artifacts.listPlanningArtifactVersions(route.id, "film.look", "")[0], actor = look.content.pitches[0].cast[0].characterId;
  answers.set(route.id, { actor, counts, holds });
  const send = async (text, command) => route.call({ text, shotId: null, requestId: `fix-${randomUUID()}`, command });
  const { state } = await route.snapshot();
  assert.equal((await send("Let's use A.", { kind: "choose-pitch", binding: state.lookBinding, choice: "A", continueTextPlanning: true })).status, 200);
  const casts = () => artifacts.listPlanningArtifactVersions(route.id, "film.design.presence", "");
  await until(() => casts().find((row) => row.status === "draft"), "the cast draft");
  await until(async () => (await route.snapshot()).question?.binding.stage === CAST, "the cast question");
  const runs = () => written.filter((row) => row.projectId === route.id && row.stage === CAST).length;
  const loop = () => readDirectorFixLoops(route.id).at(-1) ?? null;
  const settled = () => until(() => { const row = loop(); return row && row.status !== "fixing" ? row : null; }, `the fix to settle (${loop()?.status}, ${loop()?.rounds.length} rounds)`);
  const castJobs = () => jobs.listPlanningJobs(route.id, { stage: CAST });
  /** The card's own press: its note from the findings it lists, revising the version it shows. */
  const pressFix = async () => {
    const question = (await route.snapshot()).question, version = casts().find((row) => row.id === question.binding.artifactId);
    const found = [...new Set(question.options.flatMap((option) => option.blockers))];
    const note = filmFixNote(found, { content: version.content, words: [], findings: version.findings });
    return send(note, { kind: "request-correction", binding: question.binding, note, baseArtifactId: question.binding.artifactId });
  };
  return { ...route, send, casts, runs, loop, settled, castJobs, pressFix };
}
const JOBS_NAMED = (snapshot, id) => snapshot.messages.find((row) => row.id === `director-planning:${id}`)?.text ?? null;

test("one press: 27 problems, then 3, then none, in two rounds, said as the Director's own and never accepted", async (context) => {
  const f = await film(context, [27, 3, 0]);
  const { status, json } = await f.pressFix();
  assert.equal(status, 200, json.error);
  assert.match(json.assistantMessage.text, /^I'm fixing what my checks found \(27\) — round 1 of up to 4…/);
  const loop = await f.settled();
  assert.deepEqual([loop.status, loop.code, loop.found], ["done", "clean", 27]);
  assert.deepEqual(loop.rounds.map((round) => [round.round, round.before, round.after]), [[1, 27, 3], [2, 3, 0]]);
  assert.equal(loop.text, "Fixed all 27 problems my checks found. Your cast is ready to review.");
  assert.equal(f.runs(), 3, "the look's draft and two rounds");
  /* Each round revises the newest version, with a Fix note, as the same request; nothing is accepted. */
  const [first, second] = loop.rounds.map((round) => jobs.getPlanningJob(round.planningJobId));
  assert.equal(second.baseArtifactId, first.artifactId);
  assert.ok(isFilmFixNote(second.note) && second.fresh);
  assert.equal(f.casts().filter((row) => row.decidedAt).length, 0, "nothing accepted");
  const snapshot = await f.snapshot();
  assert.equal(JOBS_NAMED(snapshot, first.id), "Fixed 24; fixing the last 3…");
  assert.equal(JOBS_NAMED(snapshot, second.id), "Fixed all 27 problems my checks found. Your cast is ready to review.");
  assert.equal(snapshot.question.binding.artifactId, second.artifactId, "the clean version waits for the artist");
  assert.equal(snapshot.question.blocked, false);
  const rows = directorConversationRows(snapshot.messages, snapshot.state);
  assert.equal(rows.filter((row) => row.message.role === "user" && row.message.text.startsWith(FILM_FIX_NOTE_HEAD)).length, 1, "one bubble per press");
  assert.equal(rows.find((row) => row.message.role === "user" && row.message.text.startsWith(FILM_FIX_NOTE_HEAD)).text, "Fix what the checks found, and keep the rest.");
  for (const row of rows) assert.doesNotMatch(row.text, /validation blocks? need review/);
  assert.equal(snapshot.state.fixLoop, undefined, "no fix under way");
});

test("the live block says the round while it works, and the words fit one problem as well as many", () => {
  const round = (n) => ({ round: n, planningJobId: `job-${n}`, baseArtifactId: "a", before: 3, artifactId: null, after: null });
  assert.equal(directorFixLoopRoundWords({ status: "fixing", rounds: [round(1), round(2)], maxRounds: 4 }), "Fixing round 2 of up to 4");
  assert.equal(directorFixLoopRoundWords({ status: "done", rounds: [round(1)], maxRounds: 4 }), null);
  assert.equal(directorFixLoopCleanWords(1, "film-shots"), "Fixed the problem my checks found. Your shot list is ready to review.");
  assert.equal(directorFixLoopCleanWords(27, "film-design-place"), "Fixed all 27 problems my checks found. Your places are ready to review.");
  assert.equal(directorFixLoopPartialWords(27, ["Shot 4 has no ground."]), "I fixed 26 of 27; this one I couldn't fix: Shot 4 has no ground — you can fix it by hand or ask me again.");
  assert.equal(directorFixLoopPartialWords(27, ["A.", "B."]), "I fixed 25 of 27; these 2 I couldn't fix: A; B — you can fix them by hand or ask me again.");
});

test("it stops after its fourth round, and says what is left", async (context) => {
  const f = await film(context, [27, 20, 15, 10, 6, 1]);
  await f.pressFix();
  const loop = await f.settled();
  assert.deepEqual([loop.status, loop.code, loop.rounds.length], ["stopped", "rounds", 4]);
  assert.equal(f.runs(), 5);
  assert.equal(loop.text, "I fixed 21 of 27; these 6 I couldn't fix: Problem 1 is in the cast; Problem 2 is in the cast; Problem 3 is in the cast; Problem 4 is in the cast; "
    + "Problem 5 is in the cast; and 1 more — you can fix them by hand or ask me again.");
  await advanceDirectorFixLoops();
  assert.equal(f.castJobs().length, 5, "no fifth round");
});

test("a round that fixes nothing more ends it", async (context) => {
  const f = await film(context, [27, 5, 5, 5, 5]);
  await f.pressFix();
  const loop = await f.settled();
  assert.deepEqual([loop.status, loop.code], ["stopped", "no-progress"]);
  assert.deepEqual(loop.rounds.map((round) => [round.before, round.after]), [[27, 5], [5, 5]]);
  assert.equal(f.runs(), 3, "two rounds, no third");
  assert.match(loop.text, /^I fixed 22 of 27; these 5 I couldn't fix: Problem 1 is in the cast;/);
  const snapshot = await f.snapshot();
  assert.equal(JOBS_NAMED(snapshot, loop.rounds[1].planningJobId), loop.text);
});

test("a correction in the artist's own words is one pass, never a loop", async (context) => {
  const f = await film(context, [27, 3, 0]);
  const question = (await f.snapshot()).question;
  const { json } = await f.send("Make her coat red.", { kind: "request-correction", binding: question.binding, note: "Make her coat red.", baseArtifactId: question.binding.artifactId });
  assert.match(json.assistantMessage.text, /^I requested a corrected proposal from the Planner with your exact guidance\./);
  await until(() => f.castJobs().every((job) => job.status === "done") && f.runs() === 2, "the correction");
  await advanceDirectorFixLoops();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(readDirectorFixLoops(f.id), []);
  assert.equal(f.castJobs().length, 2, "no second pass");
  assert.equal(f.runs(), 2);
});

test("the artist saying anything new ends it before the next round", async (context) => {
  let release; const f = await film(context, [27, 3, 0], { 1: new Promise((resolve) => { release = resolve; }) });
  await f.pressFix();
  await until(() => f.runs() === 2, "round 1 running");
  assert.equal((await f.snapshot()).state.fixLoop.rounds.length, 1);
  await appendDirectorMessage(f.id, { role: "user", shotId: null, shotLabel: null, text: "Actually, wait." });
  release();
  const loop = await f.settled();
  assert.deepEqual([loop.status, loop.code, loop.rounds.length], ["ended", "artist", 1]);
  assert.equal(loop.text, "I stopped fixing what my checks found because you asked for something new. I fixed 24 of 27 so far.");
  await advanceDirectorFixLoops();
  assert.equal(f.castJobs().length, 2, "no second round");
});

test("an accept ends it before the next round", async (context) => {
  let release; const f = await film(context, [27, 3, 0], { 1: new Promise((resolve) => { release = resolve; }) });
  const pressed = (await f.snapshot()).question.binding.artifactId;
  await f.pressFix();
  await until(() => f.runs() === 2, "round 1 running");
  artifacts.acceptPlanningArtifact(f.id, "film.design.presence", pressed, { decidedBy: "artist" });
  release();
  const loop = await f.settled();
  assert.deepEqual([loop.status, loop.code], ["ended", "decided"]);
  await advanceDirectorFixLoops();
  assert.equal(f.castJobs().length, 2, "no second round");
  assert.equal(f.casts().filter((row) => row.status === "accepted").map((row) => row.id).join(), pressed, "only the artist's own accept");
});

test("a restart between rounds carries on exactly once, and a round queued before its record was written is adopted, not queued again", async (context) => {
  let release; const f = await film(context, [27, 3, 0], { 1: new Promise((resolve) => { release = resolve; }) });
  await f.pressFix();
  const [round1] = (await until(() => f.loop()?.rounds.length === 1 && f.runs() === 2 && f.loop(), "round 1 running")).rounds;
  /* The process dies holding round 1; its version lands with nobody there to carry on from it. */
  runner.abandonPlanningRunnerForTests();
  release();
  const project = await store.getProject(f.id);
  const draft = artifacts.createPlanningDraft({ projectId: f.id, kind: "film.design.presence", key: "", schemaVersion: 1, passVersion: planningPass(CAST).passVersion, origin: "brain",
    inputs: await planningPass(CAST).inputs(project, ""), content: f.casts()[0].content, findings: problems(3) });
  cockpitDb().prepare("UPDATE planning_jobs SET status = 'done', artifact_id = ? WHERE id = ?").run(draft.id, round1.planningJobId);
  runner.ensurePlanningRunner(OPTIONS);
  const done = await f.settled();
  assert.deepEqual([done.status, done.rounds.length], ["done", 2]);
  assert.equal(jobs.getPlanningJob(done.rounds[1].planningJobId).baseArtifactId, draft.id);
  assert.equal(f.castJobs().length, 3, "the look's draft and two rounds");

  /* Round 2 queued, and its record lost: the next step adopts that pass and queues nothing. */
  let hold; const g = await film(context, [27, 3, 0], { 2: new Promise((resolve) => { hold = resolve; }) });
  await g.pressFix();
  const queued = await until(() => g.loop()?.rounds.length === 2 && g.loop(), "round 2 queued");
  const stored = JSON.parse(cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(queued.loopId).action_json);
  const lost = { ...stored, rounds: [{ ...stored.rounds[0], artifactId: null, after: null }], status: "fixing", code: null, text: null };
  cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, status = 'waiting' WHERE id = ?").run(JSON.stringify(lost), queued.loopId);
  await Promise.all([advanceDirectorFixLoops(), advanceDirectorFixLoops()]);
  const adopted = g.loop();
  assert.deepEqual(adopted.rounds.map((round) => round.planningJobId), queued.rounds.map((round) => round.planningJobId), "the same round 2");
  assert.equal(g.castJobs().length, 3);
  hold();
  const clean = await g.settled();
  assert.deepEqual([clean.status, clean.rounds.length], ["done", 2]);
  assert.equal(g.castJobs().length, 3, "never queued twice");
});
