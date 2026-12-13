import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, presenceAnswerForC } from "./director-planner-stub.mjs";

/**
 * THE DIRECTOR'S CAST ON THE REFERENCES ROSTER (owner report 2026-09-25).
 *
 * The roster reads the board's official casting cards, and the Director kept
 * its cast in the accepted Presence and never wrote a card, so a piece whose
 * Presence cast a person in 27 panels showed "No one yet." Accepting Presence
 * (and the artist's own edit of it) now puts each cast person on the board as
 * an official card through the from-library owner.
 *
 * Everything is real -- the planning route server, the runner, the artifact
 * store, the project store and the character library in an isolated data
 * directory -- except the planner, which is the canned stub.
 *
 * What it holds: exactly the accepted cast, the library's own words and no
 * Presence field on the card; accepting the accepted version again writes
 * nothing, and is the backfill for a Presence accepted before this existed;
 * the approval hash does not move, nor does a quick-engine drawing whose words
 * name nobody; a board is made when there is none, but not for a Presence that
 * casts nobody; a person gone from the library is said out loud and the
 * Presence stays accepted.
 *
 * And what an official card DOES move, stated rather than hidden (review
 * 2026-09-25): an artist's redesign of the card is never taken off the board
 * by a later accept; on the reference sketch engine a drawn panel whose own
 * words name the person reads out of date, and cannot be sketched while her
 * identity is unconfirmed; a panel marked as nobody that names her raises a P2
 * BLOCK that refuses an approved board's next build.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-presence-roster-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const registry = await import("@/lib/projects/planning/registry");
const { DIRECTOR_PRESENCE_CAST_ROLE } = await import("@/lib/projects/storyboard-board-types");
const { storyboardBoardContentSha256, storyboardBuildRefusals } = await import("@/lib/projects/board-approval");
const { storyboardBoardFindingsNow } = await import("@/lib/projects/board-lint-context-server");
const { storyboardPanelCurrentSourceSha256, storyboardPanelReferenceCastInFrame, storyboardStaleSketchPanelIds } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

/* The library: the wisp carries words of its own, so the card can be held to them verbatim. */
const WISP_WORDS = "A being of cyan filament light, no taller than a lamp post.";
const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: WISP_WORDS });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function waitFor(predicate, label, timeoutMs = 10_000) {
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
  assert.equal(job.status, "done", job.error ?? "");
  return artifacts.getPlanningArtifact(job.artifactId);
}

const accept = (projectId, stage, artifactId, extra = {}) => routes.acceptPlanningStageArtifact(projectId, stage, { artifactId, ...extra });

async function projectAtPresence(choice = "C") {
  const project = await store.createProject({ name: `Roster ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  await accept(project.id, "song-notes", (await runStage(project.id, "song-notes")).id);
  await accept(project.id, "look", (await runStage(project.id, "look")).id, { choice });
  return project;
}

async function acceptStyle(projectId) {
  const outcome = await accept(projectId, "design-style", (await runStage(projectId, "design-style")).id);
  assert.equal(outcome.body.projection.status, "done", outcome.body.projection.error);
}

/** A drawn panel, settled through the store's own claim and adoption, as a sketch pass would. */
async function drawnPanel(projectId, words = {}) {
  const panel = await store.addStoryboardPanel(projectId, { beat: "Rows", sketchPrompt: "Rows of lattice pylons across the black plain, their tops catching a faint cyan pulse.", sceneNumber: 1, ...words });
  const project = await store.getProject(projectId);
  const sha = await storyboardPanelCurrentSourceSha256(project, project.storyboardBoard, project.storyboardBoard.panels.find((entry) => entry.id === panel.id));
  const runId = randomUUID();
  assert.equal((await store.claimStoryboardPanelRender(projectId, panel.id, runId, sha)).outcome, "claimed");
  const ref = await saveOutputFile("storyboard", `panel-${runId}.png`, new Uint8Array(PNG));
  assert.equal((await store.adoptStoryboardPanelRender(projectId, panel.id, runId, sha, { ref, width: 1024, height: 576 })).outcome, "adopted");
  return panel.id;
}

async function fingerprints(projectId) {
  const project = await store.getProject(projectId);
  const board = project.storyboardBoard;
  return {
    approval: storyboardBoardContentSha256(project),
    art: board.panels.map((panel) => panel.art?.sourceSha256 ?? null),
    current: await Promise.all(board.panels.map((panel) => storyboardPanelCurrentSourceSha256(project, board, panel))),
    stale: await storyboardStaleSketchPanelIds(project, board),
  };
}

/* The board's cards; a board that never had one has no list at all. */
const castingOf = async (projectId) => {
  const board = (await store.getProject(projectId)).storyboardBoard ?? null;
  return board ? board.casting ?? [] : null;
};

/** Accept Presence as a build from before the roster projection did: the stage with no projection hook. */
async function acceptWithoutProjection(projectId, artifactId) {
  const registered = registry.planningPass("design-presence");
  const { project: hook, ...withoutHook } = registered;
  assert.equal(typeof hook, "function", "Presence has a projection to take away");
  registry.registerPlanningPass("design-presence", withoutHook);
  try {
    const outcome = await accept(projectId, "design-presence", artifactId);
    assert.equal(outcome.body.projection.status, "none");
    return outcome;
  } finally {
    registry.registerPlanningPass("design-presence", registered);
  }
}

test("accepting Presence puts exactly its cast on the roster: one official card in the library's own words; no hash moves, nor a quick-engine drawing whose words name nobody", async () => {
  const project = await projectAtPresence("C");
  await acceptStyle(project.id);
  await drawnPanel(project.id);
  assert.deepEqual(await castingOf(project.id), [], "the style lock writes no card");
  const before = await fingerprints(project.id);
  assert.deepEqual(before.stale, [], "the drawing is current before");

  const presence = await runStage(project.id, "design-presence");
  const accepted = await accept(project.id, "design-presence", presence.id);
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);

  const casting = await castingOf(project.id);
  assert.equal(casting.length, 1, "exactly the accepted cast");
  const [card] = casting;
  assert.equal(card.kind, "character");
  assert.equal(card.status, "kept");
  assert.equal(card.officialId, wisp.id);
  assert.equal(card.proofConceptId, null, "no proof: the library record is the proof");
  assert.equal(card.name, "Wren Wisp");
  assert.equal(card.description, WISP_WORDS, "the library's description, verbatim");
  assert.equal(card.role, DIRECTOR_PRESENCE_CAST_ROLE);
  const person = presence.content.people[0];
  for (const field of [person.form, person.relativeScale]) {
    assert.ok(!JSON.stringify(card).includes(field), `Presence's "${field}" is not copied onto the card`);
  }

  const afterFirst = await fingerprints(project.id);
  assert.deepEqual(afterFirst, before, "the approval hash, each drawing's source and the stale set are unchanged");

  /* Accepting the accepted version again ("Write onto the board again") writes nothing. */
  const boardBefore = JSON.stringify((await store.getProject(project.id)).storyboardBoard);
  const again = await accept(project.id, "design-presence", accepted.body.artifact.id);
  assert.equal(again.body.projection.status, "done", again.body.projection.error);
  assert.equal(JSON.stringify((await store.getProject(project.id)).storyboardBoard), boardBefore, "the board, its casting and its updatedAt are byte-identical");

  const row = (await routes.readPlanningStageTable(project.id)).body.stages.find((stage) => stage.stage === "design-presence");
  assert.equal(row.projects, true, "the planning card offers to write Presence onto the board again");
});

test("a Presence accepted before the roster projection existed is written onto the roster by accepting it again", async () => {
  const project = await projectAtPresence("C");
  await acceptStyle(project.id);
  const presence = await runStage(project.id, "design-presence");
  await acceptWithoutProjection(project.id, presence.id);
  assert.deepEqual(await castingOf(project.id), [], "the old accept left the roster empty, as on the live piece");

  const again = await accept(project.id, "design-presence", presence.id);
  assert.equal(again.body.projection.status, "done", again.body.projection.error);
  assert.deepEqual((await castingOf(project.id)).map((card) => card.officialId), [wisp.id], "the backfill is the accept");
});

test("Presence accepted before any board exists makes the board and puts the cast on it; the style lock then projects onto that board", async () => {
  const project = await projectAtPresence("C");
  assert.equal((await store.getProject(project.id)).storyboardBoard ?? null, null, "no board yet");
  const accepted = await accept(project.id, "design-presence", (await runStage(project.id, "design-presence")).id);
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  assert.deepEqual((await castingOf(project.id)).map((card) => card.officialId), [wisp.id]);

  await acceptStyle(project.id);
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.ok(board.styleContract, "the style lock wrote its contract onto the board Presence made");
  assert.deepEqual(board.casting.map((card) => card.officialId), [wisp.id], "and kept the cast");
});

test("the artist's own edit of Presence puts the cast on the roster too; a Presence that casts nobody writes no card and makes no board", async () => {
  const project = await projectAtPresence("C");
  const edit = await routes.savePlanningArtistEdit(project.id, "design-presence", { key: "", content: presenceAnswerForC() });
  assert.equal(edit.body.artifact.origin, "artist-edit");
  assert.equal(edit.body.projection.status, "done", edit.body.projection.error);
  assert.deepEqual((await castingOf(project.id)).map((card) => card.officialId), [wisp.id]);

  /* Pitch B casts by need only (nobody in the library can play it), so its Presence names no one. */
  const nobody = await projectAtPresence("B");
  const empty = await routes.savePlanningArtistEdit(nobody.id, "design-presence", { key: "", content: { embodiment: "drawn", people: [], nonPerson: [] } });
  assert.equal(empty.body.projection.status, "done", empty.body.projection.error);
  assert.equal((await store.getProject(nobody.id)).storyboardBoard ?? null, null, "no board is made for a cast of nobody");
});

test("a Presence whose person has left the library says so when written again, and stays accepted", async () => {
  const ember = await characters.createCharacter({ name: "Ember", description: "" });
  await characters.updateCharacter(ember.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
  CAST_IDS.wisp = ember.id;
  let project;
  let presence;
  try {
    project = await projectAtPresence("C");
    presence = await runStage(project.id, "design-presence");
    assert.equal(presence.content.people[0].characterId, ember.id);
    const accepted = await accept(project.id, "design-presence", presence.id);
    assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  } finally {
    CAST_IDS.wisp = wisp.id;
  }
  const casting = JSON.stringify(await castingOf(project.id));
  assert.equal(await characters.deleteCharacter(ember.id), true);

  const again = await accept(project.id, "design-presence", presence.id);
  assert.equal(again.body.projection.status, "failed");
  assert.match(again.body.projection.error, /^One person this cast names is no longer in the character library\./);
  assert.ok(!again.body.projection.error.includes(ember.id), "never the person's id");
  assert.equal(artifacts.getPlanningArtifact(presence.id).status, "accepted", "the accept stands");
  assert.equal(JSON.stringify(await castingOf(project.id)), casting, "nothing else was written");
});

/* ------------------------------------------------ what an official card moves (review 2026-09-25) */

test("an artist's redesign of the Director's card stands through every later accept, and one made official is not joined by the library person again", async () => {
  const project = await projectAtPresence("C");
  await acceptStyle(project.id);
  const presence = await runStage(project.id, "design-presence");
  const accepted = await accept(project.id, "design-presence", presence.id);
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  const [card] = await castingOf(project.id);

  /* "Design a new one instead": the card keeps the library's name, gives up the record, and the artist talks it through. */
  const redesign = await store.redesignStoryboardCastingCard(project.id, card.id);
  assert.equal(redesign.outcome, "redesigning");
  const proposal = redesign.board.casting.find((entry) => entry.id === card.id);
  assert.equal(proposal.officialId, null);
  assert.equal(proposal.name, "Wren Wisp", "a redesign keeps the library's name");
  assert.equal(proposal.role, "", "the Director's Presence label goes with the record it named");
  const talked = await store.reviseStoryboardCastingCard(project.id, card.id, { subject: "a tall being of cyan glass" }, { turns: [{ from: "artist", text: "make it glass, and taller", at: "2026-09-25T20:00:00.000Z" }] });
  assert.equal(talked.outcome, "revised");
  const designing = JSON.stringify(await castingOf(project.id));

  /* "Write onto the board again", and the artist's own edit of Presence, each run the projection. */
  const again = await accept(project.id, "design-presence", accepted.body.artifact.id);
  assert.equal(again.body.projection.status, "done", again.body.projection.error);
  assert.equal(JSON.stringify(await castingOf(project.id)), designing, "the redesign, its words and its talk are untouched, and no second card is added");
  const edit = await routes.savePlanningArtistEdit(project.id, "design-presence", { key: "", content: presenceAnswerForC() });
  assert.equal(edit.body.projection.status, "done", edit.body.projection.error);
  assert.equal(JSON.stringify(await castingOf(project.id)), designing, "the artist's edit of Presence leaves it standing too");

  /* The redesign made official under a new record of the same name: the library's Wren Wisp is not put back beside it. */
  const glass = await characters.createCharacter({ name: "Wren Wisp", description: "A tall being of cyan glass." });
  assert.ok(await store.markStoryboardCastingCardOfficial(project.id, card.id, glass.id));
  const official = JSON.stringify(await castingOf(project.id));
  const last = await accept(project.id, "design-presence", edit.body.artifact.id);
  assert.equal(last.body.projection.status, "done", last.body.projection.error);
  assert.equal(JSON.stringify(await castingOf(project.id)), official);
  assert.deepEqual((await castingOf(project.id)).map((entry) => [entry.name, entry.officialId]), [["Wren Wisp", glass.id]], "one Wren Wisp, the redesign");
  await characters.deleteCharacter(glass.id);
});

const ANCHOR = { ref: { filename: "roster-anchor-a.png", subfolder: "storyboard-anchors", type: "input" }, sha256: "a".repeat(64), byteLength: 1000, width: 1920, height: 1088, label: "sheet.png", uploadedAt: "2026-09-25T00:00:00.000Z" };

test("an official card is an official card: on the reference engine a drawn panel that names her reads out of date and cannot be sketched while her identity is unconfirmed, and a panel marked as nobody that names her refuses the approved board's build", async () => {
  const project = await projectAtPresence("C");
  await acceptStyle(project.id);
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.equal((await store.updateStoryboardBoardStyleContract(project.id, board.styleContract, undefined, undefined, "reference")).outcome, "saved");
  assert.equal((await store.setStoryboardSketchAnchor(project.id, ANCHOR)).outcome, "saved");
  /* A hand panel that names her, one that names nobody, and one the artist marked as nobody that names her. */
  const named = await drawnPanel(project.id, { beat: "Waiting", sketchPrompt: "Wren Wisp hovers over the gravel track, a small being of light." });
  const unnamed = await drawnPanel(project.id);
  /* Drawn too, because a board is approved only once every panel is sketched (owner, 2026-12-08). */
  const empty = { id: await drawnPanel(project.id, { beat: "Bench", sketchPrompt: "The lamp Wren Wisp left glows on an empty bench.", castExcluded: true }) };
  const before = await fingerprints(project.id);
  assert.deepEqual(before.stale, [], "both drawings are current before: nobody on the board is official");
  assert.ok(!storyboardBoardFindingsNow(await store.getProject(project.id)).some((finding) => finding.code === "P2"), "no P2 while her name is only a word");
  /* Approved as an artist would approve this short test board: its open blocks (the holds against the song) answered by a note. */
  const open = storyboardBoardFindingsNow(await store.getProject(project.id)).filter((finding) => finding.severity === "block");
  assert.ok(!open.some((finding) => finding.scope.id === empty.id), "nothing blocks the panel marked as nobody yet");
  const acknowledge = open.map((finding) => ({ code: finding.code, panelId: finding.scope.kind === "panel" ? finding.scope.id : null, note: "A short test board, timed on purpose." }));
  assert.ok((await store.setStoryboardBoardApproval(project.id, true, { acknowledge }))?.approval, "the board is approved");

  const accepted = await accept(project.id, "design-presence", (await runStage(project.id, "design-presence")).id);
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  const after = await fingerprints(project.id);
  assert.equal(after.approval, before.approval, "the approval's content hash does not move");
  /* The panel marked as nobody names her in its own words too; drawn now (every panel is sketched before approval), its
     drawing reads out of date by the same rule. Before 2026-12-08 it stayed undrawn here, so there was nothing to read. */
  assert.deepEqual(after.stale, [named, empty.id], "the drawings of the panels whose own words name her are out of date; the other is not");
  const panels = (await store.getProject(project.id)).storyboardBoard.panels;
  assert.equal(after.current[panels.findIndex((panel) => panel.id === unnamed)], before.current[panels.findIndex((panel) => panel.id === unnamed)]);

  /* Her source is not selected, so the panel naming her cannot be drawn until her identity is confirmed. */
  const current = await store.getProject(project.id);
  assert.equal(after.current[panels.findIndex((panel) => panel.id === named)], null);
  await assert.rejects(
    () => storyboardPanelReferenceCastInFrame(current.storyboardBoard, panels.find((panel) => panel.id === named), { getCharacter: characters.getCharacter }),
    (error) => error.status === 409 && /Wren Wisp is on this panel/.test(error.message),
  );

  /* The checks read the official cast's names: the panel marked as nobody that names her is a P2 BLOCK the approval never answered. */
  const findings = storyboardBoardFindingsNow(current);
  assert.deepEqual(findings.filter((finding) => finding.code === "P2").map((finding) => [finding.scope.id, finding.severity]), [[empty.id, "block"]]);
  assert.ok(current.storyboardBoard.approval, "the approval stands");
  assert.deepEqual(storyboardBuildRefusals(findings, current).map((finding) => [finding.code, finding.scope.id]), [["P2", empty.id]], "and it alone refuses the next build until the name is out or acknowledged");
});
