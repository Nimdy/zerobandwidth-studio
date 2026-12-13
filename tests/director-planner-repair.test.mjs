import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, lookAnswer } from "./director-planner-stub.mjs";

/**
 * A SCHEMA REFUSAL IS REPAIRED, NOT REWRITTEN (stage-kit convention 8), held
 * through the real planning routes, runner, room-pass record and stores in an
 * isolated data directory, with the planner stubbed
 * (`director-planner-stub.mjs`).
 *
 * Measured on the DGX Spark 2026-09-26 (project 5e658fe5, look@2 on the 35B):
 * two runs, six attempts, zero usable answers. Each retake rewrote the whole
 * three-pitch answer at temperature 1.0 and made a new single slip. The slips
 * below are those four refusals, planted in the stub's valid look:
 *
 *   P  a palette colour outside the named vocabulary ("pearl white")
 *   F  a cast form past its 80-character limit
 *   C  a key frame with presence "cast" and no characterId ("must be text")
 *   N  a key frame casting someone outside its pitch's cast
 *
 * What it holds: the repair carries the planner's own answer and the exact
 * refusal after the same prompt, at a low temperature with thinking off; a
 * repair that leaves its refusal standing falls back to a whole new answer
 * told every refusal; repairs are bounded and never use up a retake; a cut or
 * unreadable answer is never repaired; a repaired answer is checked and gated
 * like any other; and a repair whose prompt cannot fit falls back, recorded.
 *
 * No test here accepts a look, so no other project's look can leak into an
 * answer and add a retake: every call count below is exact.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-planner-repair-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const { PLANNER_REPAIR, repairTemperature } = await import("@/lib/projects/planning/stage-kit");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

/*
 * Each project's accepted notes leave with it, so no test reads another's
 * words; and answers a failing test left queued are dropped, so one failure
 * never feeds the next test its answers.
 */
const made = [];
afterEach(async () => {
  planner.state.queues.clear();
  while (made.length) await store.deleteProject(made.pop());
});

async function waitFor(predicate, label, timeoutMs = 15_000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function runStage(projectId, stage, key = "") {
  const queued = await routes.queuePlanningRun(projectId, stage, { key });
  const job = await waitFor(() => {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, `${stage}${key ? `:${key}` : ""}`);
  return { job, artifact: job.artifactId ? artifacts.getPlanningArtifact(job.artifactId) : null };
}

const roomRows = (projectId, pass) =>
  cockpitDb().prepare("SELECT * FROM room_passes WHERE project_id = ? AND pass = ? ORDER BY ts, call_index").all(projectId, pass);

const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;

/** A project with its song read and its notes accepted: ready for the look. */
async function projectWithSong() {
  const project = await store.createProject({ name: `Repair ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  const notes = await runStage(project.id, "song-notes");
  assert.equal(notes.job.status, "done", notes.job.error ?? "");
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: notes.artifact.id });
  return store.getProject(project.id);
}

/* ------------------------------------------------------------- the slips */

const REFUSAL = {
  P: /look\.pitches\[0\]\.palette\[3\]\.name "pearl white" is not a colour in the named vocabulary/,
  F: /look\.pitches\[0\]\.cast\[0\]\.form is \d+ characters; the limit is 80/,
  C: /look\.pitches\[0\]\.keyFrames\[0\]\.characterId must be text/,
  N: /look\.pitches\[2\]\.keyFrames\[0\]\.characterId is not one of this pitch's cast/,
};

function slipP(answer = lookAnswer()) {
  answer.pitches[0].palette[3].name = "pearl white";
  return answer;
}
function slipF(answer = lookAnswer()) {
  answer.pitches[0].cast[0].form = "a woman who has kept this riveted brass observatory open through every freezing night";
  assert.ok(answer.pitches[0].cast[0].form.length > 80);
  return answer;
}
function slipC(answer = lookAnswer()) {
  answer.pitches[0].keyFrames[0].characterId = null;
  return answer;
}
function slipN(answer = lookAnswer()) {
  answer.pitches[2].keyFrames[0].characterId = CAST_IDS.human;
  return answer;
}

/** A photographic cast in the painted pitch B: a CAST block, which asks for a retake and survives it. */
function paintedWithPhotograph() {
  const answer = lookAnswer();
  answer.pitches[1].castForm = "human";
  answer.pitches[1].cast = [{ characterId: human.id, form: "a woman", why: "the lead" }];
  return answer;
}

/** The look's calls since `before`, in order, as the planner received them. */
const lookCalls = (before) => planner.completionsFor("look").slice(before).map((entry) => entry.body);
const userOf = (body) => body.messages.find((message) => message.role === "user").content;
const rowsOf = (artifact) => artifact.metrics.attempts.map((row) => [row.attempt, row.repair ?? null, row.outcome]);
const REPAIR_HEADER = "=== YOUR ANSWER WAS REFUSED BY THE CHECKER: REPAIR IT ===";

/* --------------------------------------------------------------- repaired */

test("a schema refusal is repaired, not rewritten: the same prompt, the planner's own answer and the exact refusal, copied at a low temperature", async () => {
  const project = await projectWithSong();
  const slipped = slipP();
  planner.queue("look", slipped, lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");

  const [written, repair] = lookCalls(before);
  assert.equal(lookCalls(before).length, 2, "one written answer and one repair: no whole new pitch set");
  assert.equal(written.temperature, 1.0);
  assert.equal(written.chat_template_kwargs.enable_thinking, true);
  assert.equal(written.max_tokens, 24_000);

  assert.ok(PLANNER_REPAIR.temperature <= 0.3, "a repair is a copy with one correction");
  assert.equal(repair.temperature, PLANNER_REPAIR.temperature);
  assert.equal(repair.chat_template_kwargs.enable_thinking, false, "the refusal says what to change; nothing to think through");
  assert.equal(repair.max_tokens, 24_000, "the stage's base budget");
  assert.deepEqual(repair.messages.map((message) => message.role), ["system", "user"], "still a fresh two-message request (NO BLEED 2)");
  assert.equal(repair.messages[0].content, written.messages[0].content);
  assert.ok(userOf(repair).startsWith(userOf(written)), "the refused answer's prompt, byte for byte");
  const block = userOf(repair).slice(userOf(written).length);
  assert.ok(block.startsWith(`\n\n${REPAIR_HEADER}`));
  assert.ok(block.includes(JSON.stringify(slipped)), "the planner's own answer, verbatim");
  assert.match(block, REFUSAL.P, "and the exact refusal");

  assert.deepEqual(rowsOf(artifact), [[1, null, "invalid"], [1, 1, "ok"]]);
  assert.match(artifact.metrics.attempts[0].error, REFUSAL.P);
  assert.equal(artifact.metrics.attempts[1].temperature, PLANNER_REPAIR.temperature, "a repair row says how it was asked");
  assert.equal(artifact.metrics.attempts[1].thinking, false);
  assert.equal(artifact.metrics.repairs, 1);
  assert.equal(artifact.metrics.retakes, 0, "a repair is not a retake");
  assert.equal(artifact.metrics.attempts.length, artifact.metrics.calls, "one row per call");

  /* Every call is on the room-pass record, the repair with its block. */
  const rows = roomRows(project.id, "pitches");
  assert.equal(rows.length, 2);
  assert.ok(!JSON.parse(rows[0].prompt_json)[1].content.includes(REPAIR_HEADER));
  assert.ok(JSON.parse(rows[1].prompt_json)[1].content.includes(REPAIR_HEADER));
  assert.equal(rows[1].answer_text, JSON.stringify(lookAnswer()));

  assert.equal(artifact.content.pitches[0].palette[3].name, "ash grey", "the repaired colour is the draft's");
});

/* -------------------------------------------------------- stall, fallback */

test("a repair that leaves its refusal standing ends the chain: a whole new answer, told every refusal the chain met and shown none", async () => {
  const project = await projectWithSong();
  const p = slipP();
  const f = slipF();
  planner.queue("look", p, f, slipF(), lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  assert.deepEqual(rowsOf(artifact), [[1, null, "invalid"], [1, 1, "invalid"], [1, 2, "invalid"], [2, null, "ok"]], "no third repair of the same refusal");
  assert.match(artifact.metrics.attempts[1].error, REFUSAL.F);

  const calls = lookCalls(before);
  assert.equal(calls.length, 4);
  /* The second repair repeats the ORIGINAL prompt with the latest answer: one block, never a block inside a block. */
  const second = userOf(calls[2]);
  assert.ok(second.startsWith(userOf(calls[0])));
  assert.equal(second.split(REPAIR_HEADER).length - 1, 1, "the repair header appears once");
  assert.ok(second.includes(JSON.stringify(f)), "the latest refused answer");
  assert.ok(!second.includes(JSON.stringify(p)), "not the one before it");
  assert.match(second, REFUSAL.F);

  /* The fallback is a written answer, as before repairs: its own settings, no answer shown, every refusal named. */
  const fallback = calls[3];
  assert.equal(fallback.temperature, 1.0);
  assert.equal(fallback.chat_template_kwargs.enable_thinking, true);
  assert.equal(fallback.max_tokens, 24_000);
  const retake = userOf(fallback);
  assert.ok(!retake.includes(REPAIR_HEADER));
  assert.ok(!retake.includes(JSON.stringify(p)) && !retake.includes(JSON.stringify(f)), "never shown the refused answers");
  const refusedLines = retake.split("\n").filter((line) => line.startsWith("- The last answer could not be used:"));
  assert.equal(refusedLines.length, 2, "one line per distinct refusal");
  assert.match(refusedLines[0], REFUSAL.P);
  assert.match(refusedLines[1], REFUSAL.F);
  assert.equal(artifact.metrics.repairs, 2);
  assert.equal(artifact.metrics.retakes, 1);
});

test("repairs are bounded per page and never use up a retake: three repairs, then the retakes run as before", async () => {
  const project = await projectWithSong();
  planner.queue("look", slipP(), slipF(), slipC(), slipN(), slipP(), lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const calls = lookCalls(before);
  assert.equal(calls.length, 6);
  assert.deepEqual(rowsOf(artifact), [
    [1, null, "invalid"], [1, 1, "invalid"], [1, 2, "invalid"], [1, 3, "invalid"],
    [2, null, "invalid"],
    [3, null, "ok"],
  ], "the second written answer's refusal is not repaired: the page's three are spent");
  for (const [index, slip] of [[0, "P"], [1, "F"], [2, "C"], [3, "N"], [4, "P"]]) {
    assert.match(artifact.metrics.attempts[index].error, REFUSAL[slip]);
  }
  assert.equal(artifact.metrics.repairs, 3);
  assert.equal(artifact.metrics.retakes, 2);
  assert.deepEqual(calls.map((body) => body.temperature), [1.0, PLANNER_REPAIR.temperature, PLANNER_REPAIR.temperature, PLANNER_REPAIR.temperature, 1.0, 1.0]);
  /* The first fallback was told all four refusals the chain uncovered. */
  const lines = userOf(calls[4]).split("\n").filter((line) => line.startsWith("- The last answer could not be used:"));
  assert.equal(lines.length, 4);
});

test("a pass that runs out is said with its repairs: every call's outcome, and nothing written", async () => {
  const project = await projectWithSong();
  planner.queue("look", slipP(), slipP(), slipF(), slipF(), slipC(), slipC());
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "failed");
  assert.equal(artifact, null);
  assert.match(job.error, /^No usable answer in 3 attempts and 3 repairs\. attempt 1: invalid \(.*attempt 1, repair 1: invalid \(.*attempt 3, repair 3: invalid \(/);
  assert.equal(roomRows(project.id, "pitches").length, 6, "every call recorded");
});

/* ----------------------------------------------- nothing to repair */

test("a cut answer and an unreadable one are never repaired: both are retaken exactly as before", async () => {
  const project = await projectWithSong();
  planner.queue("look", { truncated: lookAnswer() }, "{\"pitches\": [], }", lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const calls = lookCalls(before);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((body) => [body.temperature, body.chat_template_kwargs.enable_thinking]), [[1.0, true], [1.0, true], [1.0, true]]);
  assert.deepEqual(calls.map((body) => body.max_tokens), [24_000, 36_000, 36_000], "the cut grows the next written answer's budget");
  assert.deepEqual(rowsOf(artifact), [[1, null, "truncated"], [2, null, "invalid"], [3, null, "ok"]]);
  assert.equal(artifact.metrics.repairs, 0);
  assert.match(userOf(calls[1]), /cut off, so it was thrown away unread/);
  assert.match(userOf(calls[2]), /could not be used: the JSON object does not parse/);
  for (const body of calls) assert.ok(!userOf(body).includes(REPAIR_HEADER));
});

test("a cut repair is not a cut answer: it grows no budget, and the fallback is told the refusal it was repairing", async () => {
  const project = await projectWithSong();
  planner.queue("look", { truncated: lookAnswer() }, slipP(), { truncated: lookAnswer() }, lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const calls = lookCalls(before);
  assert.deepEqual(calls.map((body) => body.max_tokens), [24_000, 36_000, 24_000, 36_000], "the repair runs at the base budget and its cut grows nothing");
  assert.deepEqual(rowsOf(artifact), [[1, null, "truncated"], [2, null, "invalid"], [2, 1, "truncated"], [3, null, "ok"]]);
  assert.match(userOf(calls[3]), REFUSAL.P);
  assert.doesNotMatch(userOf(calls[3]), /cut off, so it was thrown away unread/);
});

/* ----------------------------------------------- checked like any answer */

test("a repaired answer is checked and gated like any answer: its block asks a retake, and the block that survives still holds the gate", async () => {
  const project = await projectWithSong();
  const painted = paintedWithPhotograph();
  planner.queue("look", slipP(paintedWithPhotograph()), painted, paintedWithPhotograph(), paintedWithPhotograph());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  assert.deepEqual(artifact.metrics.attempts.map((row) => [row.attempt, row.repair ?? null, row.outcome, row.retakeAsked ?? null]), [
    [1, null, "invalid", null],
    [1, 1, "ok", true],
    [2, null, "ok", true],
    [3, null, "ok", false],
  ]);
  const calls = lookCalls(before);
  assert.equal(calls.length, 4);
  /* The finding's retake is a written answer, told the finding and never shown the answer. */
  assert.equal(calls[2].temperature, 1.0);
  assert.match(userOf(calls[2]), /never cast into a painted look/);
  assert.ok(!userOf(calls[2]).includes(JSON.stringify(painted)));
  assert.ok(!userOf(calls[2]).includes(REPAIR_HEADER));
  assert.ok(artifact.findings.some((finding) => finding.code === "CAST" && finding.severity === "block" && finding.path.startsWith("pitches[1]")));
  await assert.rejects(
    routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "B" }),
    (error) => error.status === 409 && /cannot be acknowledged/.test(error.message),
  );
});

/* ----------------------------------------------- every pitch at once */

test("two pitches that slip are one refusal, repaired in one call", async () => {
  const project = await projectWithSong();
  const both = slipN(slipP());
  planner.queue("look", both, lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const calls = lookCalls(before);
  assert.equal(calls.length, 2);
  assert.deepEqual(rowsOf(artifact), [[1, null, "invalid"], [1, 1, "ok"]]);
  const block = userOf(calls[1]).slice(userOf(calls[0]).length);
  assert.match(block, REFUSAL.P);
  assert.match(block, REFUSAL.N);
});

/* ----------------------------------------------- a repair that cannot fit */

test("a repair whose prompt cannot fit the planner's context falls back to a written answer, and the refused call is recorded", async () => {
  const project = await projectWithSong();
  const huge = lookAnswer();
  huge.pitches[0].idea = "An observatory of riveted brass. ".repeat(5_000);
  assert.ok(huge.pitches[0].idea.length >= 160_000);
  planner.queue("look", huge, lookAnswer());
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  assert.equal(lookCalls(before).length, 2, "the repair never reached the planner");
  assert.deepEqual(rowsOf(artifact), [[1, null, "invalid"], [1, 1, "unfit"], [2, null, "ok"]]);
  assert.match(artifact.metrics.attempts[0].error, /look\.pitches\[0\]\.idea is \d+ characters; the limit is 1500/);
  const rows = roomRows(project.id, "pitches");
  assert.equal(rows.length, 3, "the refused repair is on the record");
  assert.equal(rows[1].answer_text, null);
  assert.match(rows[1].error, /tokens of context/);
  assert.match(userOf(lookCalls(before)[1]), /idea is \d+ characters; the limit is 1500/);
});

test("a repair is never hotter than its stage: a stage below the repair temperature repairs at its own", () => {
  assert.equal(repairTemperature({ brain: { temperature: 1.0 } }), PLANNER_REPAIR.temperature);
  assert.equal(repairTemperature({ brain: { temperature: 0.1 } }), 0.1);
  assert.equal(repairTemperature({ brain: { temperature: 0 } }), 0);
});

/* ------------------------------------------------------ what a medium is made on */

test("a Director medium that names what it is made on is refused and repaired: the still drew the paper as a sheet with a border", async () => {
  const project = await projectWithSong();
  const slipped = lookAnswer();
  slipped.pitches[1].medium.phrase = "gouache on toned paper";
  planner.queue("look", slipped, lookAnswer());
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  assert.deepEqual(rowsOf(artifact), [[1, null, "invalid"], [1, 1, "ok"]]);
  assert.match(artifact.metrics.attempts[0].error, /Pitch B: its medium names what it is made on \("on toned paper"\)/);
  assert.equal(artifact.content.pitches[1].medium.phrase, "watercolour", "the repaired medium names no substrate");
});

test("an artist's library style keeps the substrate its own tags name: only the Director's medium is refused", async () => {
  const { applyPitchStyles, MEDIUM_SUBSTRATE } = await import("@/lib/projects/planning/look-types");
  for (const said of ["gouache on toned paper", "oil on canvas", "ink upon rice paper", "acrylic on board"]) assert.match(said, MEDIUM_SUBSTRATE, said);
  for (const clean of ["gouache", "watercolour", "soft bleeding edges, granulated pigment, rough paper tooth", "paper white light on the water", "a clear sheet of glass"]) {
    assert.doesNotMatch(clean, MEDIUM_SUBSTRATE, clean);
  }
  const look = lookAnswer();
  const parsed = (await import("@/lib/projects/planning/look-types")).parseLookV1({ ...look, chosen: null });
  assert.equal(parsed.ok, true, parsed.error);
  const styled = { ...parsed.value, pitches: parsed.value.pitches.map((pitch, index) => (index === 1 ? { ...pitch, styleId: "ink-wash" } : pitch)) };
  const library = { styles: [{ id: "ink-wash", name: "Ink wash", tags: ["ink on rice paper", "wet washes"], styleTags: ["soft bleeding edges"] }] };
  const out = applyPitchStyles(styled, library);
  assert.equal(out.ok, true, out.error);
  assert.equal(out.value.pitches[1].medium.phrase, "ink on rice paper, wet washes", "the artist's words, byte for byte");
});
