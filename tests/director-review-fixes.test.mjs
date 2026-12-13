import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import {
  CAST_IDS,
  DEFAULT_ANSWERS,
  installPlannerStub,
  lookAnswer,
  propsAnswer,
  styleAnswerForC,
} from "./director-planner-stub.mjs";

/**
 * THE GATES THE REVIEW OF 2026-09-24 FOUND OPEN, each held through the real
 * planning routes, runner, stores and board writers in an isolated data
 * directory, with the planner stubbed (`director-planner-stub.mjs`):
 *
 *   - cast follows the look at the gate, not only while the pass retakes: a
 *     pitch whose cast breaks it cannot be chosen, edited in, or built on;
 *   - any other open block is accepted only with the artist's note, recorded;
 *   - the style is checked against the chosen pitch's hours when it is written,
 *     offers only the sketch engines this machine draws with, and a refused
 *     projection is retried by accepting the accepted version again;
 *   - "Run again" can ask for a new take;
 *   - the section plan is timed to the song FILE (what the board gate reads),
 *     and a shorter plan clears the board's scenes past it.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-review-fixes-"));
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
const { patchProjectSongReading } = await import("@/lib/projects/song-reading-server");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const panelContract = await import("@/lib/projects/storyboard-panel-contract");
const { storyboardBoardStyleContract } = await import("@/lib/projects/storyboard-board-types");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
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

async function runStage(projectId, stage, key = "", extra = {}) {
  const queued = await routes.queuePlanningRun(projectId, stage, { key, ...extra });
  const job = await waitFor(() => {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, `${stage}${key ? `:${key}` : ""}`);
  assert.equal(job.status, "done", job.error ?? "");
  return artifacts.getPlanningArtifact(job.artifactId);
}

const accept = (projectId, stage, artifactId, extra = {}) =>
  routes.acceptPlanningStageArtifact(projectId, stage, { artifactId, ...extra });

async function refused(promise, status, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.status, status, error.message);
    assert.match(error.message, pattern);
    return true;
  });
}

const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;
const PLACE_IDS = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];

async function projectWithSong(fileSeconds = 64.25) {
  const project = await store.createProject({ name: `Fix ${randomUUID().slice(0, 8)}` });
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: fileSeconds, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  const notes = await runStage(project.id, "song-notes");
  await accept(project.id, "song-notes", notes.id);
  return store.getProject(project.id);
}

async function chosen(project, choice = "C") {
  const look = await runStage(project.id, "look");
  await accept(project.id, "look", look.id, { choice });
  return look;
}

/** A photographic cast in the painted pitch B, every attempt: the block survives both retakes. */
function paintedWithPhotograph() {
  const answer = lookAnswer();
  answer.pitches[1].castForm = "human";
  answer.pitches[1].cast = [{ characterId: human.id, form: "a woman", why: "the lead" }];
  return answer;
}

/* ------------------------------------------------------------- cast at the gate */

test("a pitch whose cast breaks the look cannot be chosen, edited in, or built on, whatever the retakes left", async () => {
  const project = await projectWithSong();
  planner.queue("look", paintedWithPhotograph(), paintedWithPhotograph(), paintedWithPhotograph());
  const look = await runStage(project.id, "look");
  assert.ok(look.findings.some((finding) => finding.code === "CAST" && finding.severity === "block" && finding.path.startsWith("pitches[1]")), "the block survived the retakes");

  await refused(accept(project.id, "look", look.id, { choice: "B" }), 409, /Cast follows the look.*cannot be acknowledged/);
  await refused(accept(project.id, "look", look.id, { choice: "B", acknowledge: "I want it anyway" }), 409, /cannot be acknowledged/);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "look", ""), null, "nothing was accepted");

  /* The artist's edit is held to the same rule. */
  await refused(routes.savePlanningArtistEdit(project.id, "look", { key: "", content: { ...look.content, chosen: "B" } }), 422, /Pitch B cannot be the look/);

  /* A look accepted before this gate existed (written straight to the store): presence still refuses to build on its cast. */
  const legacy = await projectWithSong();
  artifacts.createArtistPlanningVersion({
    projectId: legacy.id, kind: "look", key: "", schemaVersion: 1, passVersion: "artist-edit", inputs: {},
    content: { ...look.content, chosen: "B" },
  }, "test");
  planner.queue("design-presence", { embodiment: "human", people: [{ characterId: human.id, pronoun: "she", form: "a woman", wardrobe: null, relativeScale: "small" }], nonPerson: [] });
  const legacyPresence = await runStage(legacy.id, "design-presence");
  assert.ok(legacyPresence.findings.some((finding) => finding.code === "CAST" && /breaks cast-follows-the-look/.test(finding.message)));
  await refused(accept(legacy.id, "design-presence", legacyPresence.id), 409, /cannot be acknowledged/);

  /* Another pitch, clean, is chosen; its presence may not cast anyone the pitch does not. */
  const choice = await accept(project.id, "look", look.id, { choice: "C" });
  assert.equal(choice.body.artifact.content.chosen, "C");
  await refused(
    routes.savePlanningArtistEdit(project.id, "design-presence", {
      key: "",
      content: { embodiment: "light-being", people: [{ characterId: human.id, pronoun: "she", form: "a woman", wardrobe: null, relativeScale: "small" }], nonPerson: [] },
    }),
    422,
    /exactly the chosen pitch's cast/,
  );
});

/* ------------------------------------------------------------- other blocks */

test("a draft with any other open block is accepted only with the artist's note, and the note is recorded", async () => {
  const project = await projectWithSong();
  await chosen(project, "C");
  /* A hue in the grade that no palette group has (S6), every attempt. */
  const violet = () => styleAnswerForC({ grade: "high contrast, violet haze, clean" });
  planner.queue("design-style", violet(), violet(), violet());
  const style = await runStage(project.id, "design-style");
  assert.ok(style.findings.some((finding) => finding.code === "S6" && finding.severity === "block"));
  await refused(accept(project.id, "design-style", style.id), 409, /1 open block \(S6\).*note/);
  assert.equal(artifacts.getPlanningArtifact(style.id).status, "draft");
  const accepted = await accept(project.id, "design-style", style.id, { acknowledge: "The violet haze is the point of this piece." });
  assert.equal(accepted.body.artifact.status, "accepted");
  assert.equal(accepted.body.artifact.decisionId, "acknowledged: The violet haze is the point of this piece.");
});

/* ------------------------------------------------------------- the style */

test("the style is checked against the chosen pitch's own hours when it is written, not first at board approval", async () => {
  const project = await projectWithSong();
  await chosen(project, "C");
  /* Every place of pitch C is at night; a dawn light law contradicts them all (S5). */
  const dawn = () => styleAnswerForC({ lightLaw: "Dawn light over the pylons; the dark stays open." });
  planner.queue("design-style", dawn(), dawn(), dawn());
  const style = await runStage(project.id, "design-style");
  assert.ok(style.findings.some((finding) => finding.code === "S5" && finding.severity === "block"), JSON.stringify(style.findings.map((finding) => finding.code)));
  assert.equal(style.metrics.attempts.length, 3, "retaken while it could be");
});

test("the style offers only the sketch settings this machine draws with, in the Director's own words, and refuses any other", async () => {
  const project = await projectWithSong();
  await chosen(project, "C");
  planner.queue("design-style", styleAnswerForC({ sketch: { medium: "colour-illustration", engine: "flux2-klein", fidelity: "drawn", figures: "wisps" } }));
  const style = await runStage(project.id, "design-style");
  assert.equal(style.metrics.attempts[0].outcome, "invalid");
  assert.match(style.metrics.attempts[0].error, /engine "flux2-klein" is not one this machine draws with \(quick\)/);
  const rows = cockpitDb().prepare("SELECT prompt_json FROM room_passes WHERE project_id = ? AND pass = 'design-style'").all(project.id);
  const prompt = JSON.parse(rows[0].prompt_json)[1].content;
  const menu = prompt.split("=== THE SKETCH SETTINGS YOU MAY CHOOSE")[1].split("===")[1];
  assert.doesNotMatch(menu, /zb-filament|storyboard-pencil|- reference:|flux2/, "no house medium, no reference sheet, no engine this machine lacks");
  assert.doesNotMatch(prompt, /ZeroBandwidth|Neon Steelwave|Current Between Us|\bZero\b|\bBandwidth\b/);
  /* The artist may write any engine; one this machine lacks is refused BEFORE a board is created. */
  const edit = await routes.savePlanningArtistEdit(project.id, "design-style", {
    key: "", content: { ...style.content, sketch: { ...style.content.sketch, engine: "flux2-klein" } },
  });
  assert.equal(edit.body.projection.status, "failed");
  assert.match(edit.body.projection.error, /DGX Spark|runs only/i);
  assert.equal((await store.getStoryboardBoard(project.id)) ?? null, null, "no board was left behind without a contract");
});

test("a projection refused after the accept is retried by accepting the accepted version again", async () => {
  const project = await projectWithSong();
  await chosen(project, "C");
  const style = await runStage(project.id, "design-style");
  /* A board with one panel mid-sketch: the contract moves every sketch, so it waits. */
  await store.createStoryboardBoard(project.id, "Board");
  const panel = await store.addStoryboardPanel(project.id, { beat: "wait", sketchPrompt: "A gravel track at night.", sceneNumber: 1 });
  const sha = panelContract.storyboardPanelSourceSha256(panelContract.storyboardPanelSourceSnapshot({ id: project.id }, panel, null));
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, "run-1", sha)).outcome, "claimed");
  const first = await accept(project.id, "design-style", style.id);
  assert.equal(first.body.artifact.status, "accepted");
  assert.equal(first.body.projection.status, "failed");
  assert.match(first.body.projection.error, /Write onto the board again/);
  assert.equal(storyboardBoardStyleContract(await store.getStoryboardBoard(project.id)), null);

  await store.failStoryboardPanelRender(project.id, panel.id, "run-1", "stopped");
  const again = await accept(project.id, "design-style", style.id);
  assert.equal(again.body.projection.status, "done", again.body.projection.error);
  assert.equal(storyboardBoardStyleContract(await store.getStoryboardBoard(project.id)).world, style.content.world);
  /* And once it is there, accepting again writes nothing: the board is not touched. */
  const before = (await store.getStoryboardBoard(project.id)).updatedAt;
  assert.equal((await accept(project.id, "design-style", style.id)).body.projection.status, "done");
  assert.equal((await store.getStoryboardBoard(project.id)).updatedAt, before);
});

/* ------------------------------------------------------------- a new take */

test("Run again with fresh asks the planner for a new take; without it the unchanged inputs link the version already there", async () => {
  const project = await projectWithSong();
  const first = await runStage(project.id, "look");
  const before = planner.completionsFor("look").length;
  const linked = await runStage(project.id, "look");
  assert.equal(linked.id, first.id, "unchanged inputs link");
  assert.equal(planner.completionsFor("look").length, before, "no call");
  const fresh = await runStage(project.id, "look", "", { fresh: true });
  assert.notEqual(fresh.id, first.id, "a new take");
  /* At least one call (the other projects' accepted looks here may ask for a leak retake). */
  assert.ok(planner.completionsFor("look").length > before, "the planner was asked");
  await refused(routes.queuePlanningRun(project.id, "look", { fresh: "yes" }), 400, /fresh must be true or false/);
});

/* ------------------------------------------------------------- the section plan */

async function designed(project) {
  await chosen(project, "C");
  const style = await runStage(project.id, "design-style");
  await accept(project.id, "design-style", style.id);
  const presence = await runStage(project.id, "design-presence");
  await accept(project.id, "design-presence", presence.id);
  for (const id of PLACE_IDS) {
    const place = await runStage(project.id, "design-place", id);
    await accept(project.id, "design-place", place.id);
  }
  planner.queue("design-props", propsAnswer(PLACE_IDS));
  const props = await runStage(project.id, "design-props");
  await accept(project.id, "design-props", props.id);
}

test("the plan is timed to the song file the board gate reads, and a shorter plan clears the board's scenes past it", async () => {
  /* The file measures 64.22 s; the reading 64.25 s (the proving song differs the same way). */
  const project = await projectWithSong(64.22);
  await designed(project);
  const plan = await runStage(project.id, "section-plan");
  const held = plan.content.sections.reduce((sum, section) => sum + section.slots.reduce((total, slot) => total + slot.bars * section.barSeconds, 0), 0);
  assert.ok(Math.abs(held - 64.22) < 1 / 48, `the holds add up to the file: ${held}`);
  assert.ok(plan.findings.some((finding) => finding.code === "SONG-LENGTH"), "the difference is said");
  assert.ok(!plan.findings.some((finding) => finding.code === "T3"));
  await accept(project.id, "section-plan", plan.id);
  for (const key of ["0", "1", "2", "3"]) {
    const shots = await runStage(project.id, "shots", key);
    const written = await accept(project.id, "shots", shots.id);
    assert.equal(written.body.projection.status, "done", written.body.projection.error);
  }
  const board = await store.getStoryboardBoard(project.id);
  const total = board.panels.reduce((sum, panel) => sum + panel.holdSeconds, 0);
  assert.ok(Math.abs(total - 64.22) < 1 / 48, `the board holds the file's length: ${total}`);
  assert.deepEqual([...new Set(board.panels.map((panel) => panel.sceneNumber))], [1, 2, 3, 4]);

  /* Two sections merged in the reading: the new plan has three, and scene 4 leaves the board. */
  await patchProjectSongReading(project.id, { overrides: { merges: [36.25] } });
  const notes = await runStage(project.id, "song-notes");
  await accept(project.id, "song-notes", notes.id);
  const shorter = await runStage(project.id, "section-plan");
  assert.equal(shorter.content.sections.length, 3);
  const cleared = await accept(project.id, "section-plan", shorter.id);
  assert.equal(cleared.body.projection.status, "done", cleared.body.projection.error);
  assert.deepEqual([...new Set((await store.getStoryboardBoard(project.id)).panels.map((panel) => panel.sceneNumber))].sort(), [1, 2, 3]);
});

/* ------------------------------------------------------------- smaller gates */

test("a person's style contract on a hand board is replaced only when confirmed", async () => {
  const project = await projectWithSong();
  await chosen(project, "C");
  const style = await runStage(project.id, "design-style");
  /* Other pieces on this install accepted this same style: its finish sentences are a leak that names the style. */
  assert.ok(style.findings.some((finding) => finding.code === "LEAK-PROJECT" && /design\.style/.test(finding.source ?? "")), JSON.stringify(style.findings.map((finding) => [finding.code, finding.source])));
  await store.createStoryboardBoard(project.id, "Hand board");
  await store.addStoryboardPanel(project.id, { beat: "mine", sketchPrompt: "A gravel track at night.", sceneNumber: 1 });
  const own = { version: 1, world: "A world the artist wrote.", staging: "", light: "", filmLook: "", tags: "", styleTags: "", finish: "unset" };
  assert.equal((await store.updateStoryboardBoardStyleContract(project.id, own)).outcome, "saved");
  const first = await accept(project.id, "design-style", style.id);
  assert.equal(first.body.projection.status, "failed");
  assert.match(first.body.projection.error, /Confirm replacing that contract/);
  assert.equal(storyboardBoardStyleContract(await store.getStoryboardBoard(project.id)).world, own.world, "the artist's contract stands");
  const confirmed = await accept(project.id, "design-style", style.id, { confirm: ["style-contract"] });
  assert.equal(confirmed.body.projection.status, "done", confirmed.body.projection.error);
  assert.equal(storyboardBoardStyleContract(await store.getStoryboardBoard(project.id)).world, style.content.world);
});

test("a place that names nothing a view can travel toward is retaken", async () => {
  const project = await projectWithSong();
  await chosen(project, "C");
  await accept(project.id, "design-style", (await runStage(project.id, "design-style")).id);
  const bare = (messages) => ({ ...DEFAULT_ANSWERS["design-place"](messages), furniture: [], practicalLights: [] });
  const original = DEFAULT_ANSWERS["design-place"];
  let first = true;
  DEFAULT_ANSWERS["design-place"] = (messages) => {
    if (first) { first = false; return bare(messages); }
    return original(messages);
  };
  try {
    const place = await runStage(project.id, "design-place", PLACE_IDS[1]); /* abstract: its lights are not required */
    assert.equal(place.metrics.attempts[0].outcome, "invalid");
    assert.match(place.metrics.attempts[0].error, /names no furniture and no practical lights/);
    assert.ok(place.content.furniture.length > 0);
  } finally {
    DEFAULT_ANSWERS["design-place"] = original;
  }
});

test("cancelling a pass stops the planner's call, not only the next one", async () => {
  const project = await projectWithSong();
  const previous = globalThis.fetch;
  let aborted = null;
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).endsWith("/v1/chat/completions")) return previous(url, init);
    /* A planner that writes forever unless the call is ended. */
    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        aborted = Date.now();
        reject(init.signal.reason ?? new Error("aborted"));
      });
    });
  };
  try {
    const queued = await routes.queuePlanningRun(project.id, "look", {});
    await waitFor(() => jobs.getPlanningJob(queued.body.planningJobId)?.status === "running", "look running");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const cancelledAt = Date.now();
    jobs.cancelPlanningJob(queued.body.planningJobId);
    await waitFor(() => aborted !== null, "the planner call ended", 3_000);
    assert.ok(aborted - cancelledAt < 3_000);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a cut answer raises the next call's budget: the thinking that outgrew it is not bounded by asking for a shorter answer", async () => {
  const project = await projectWithSong();
  planner.queue("look", { truncated: lookAnswer() });
  const before = planner.completionsFor("look").length;
  await runStage(project.id, "look", "", { fresh: true });
  const budgets = planner.completionsFor("look").slice(before).map((entry) => entry.body.max_tokens);
  assert.equal(budgets[0], 24_000, "the look pass's budget: 16,000 cut the first set-piece answer on the Spark's 35B (2026-09-26)");
  assert.equal(budgets[1], 36_000, "half the stage's budget again after one cut");
});
