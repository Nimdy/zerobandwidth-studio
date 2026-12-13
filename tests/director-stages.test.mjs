import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import {
  CAST_IDS,
  DEFAULT_ANSWERS,
  installPlannerStub,
  lookAnswer,
  notesAnswer,
  pitchA,
  pitchB,
  pitchC,
  placeAnswer,
  propsAnswer,
  styleAnswerForC,
  presenceAnswerForC,
} from "./director-planner-stub.mjs";

/**
 * THE DIRECTOR'S FIRST PASSES, THROUGH THE REAL RUNTIME (the slice's part 1:
 * song notes, the look's three pitches, the style lock, presence, each place,
 * the props).
 *
 * Everything is real -- the planning routes' server module, the runner, the
 * artifact store, the room-pass record, the project store and the character
 * library in an isolated data directory -- except the planner, which is a
 * fetch stub answering canned JSON (`director-planner-stub.mjs`), including an
 * invalid answer, a truncated one and answers that slip in the ways the
 * measured 35B slipped (the design review's probe, vb_pitch.md): wardrobe, a hex, a person in
 * a place, one material in all three worlds.
 *
 * What it holds, per stage: the inputs recorded, the schema enforced by a
 * retake, a truncated answer never parsed, the findings stored with the
 * artifact, and the projections (the look's choice, the style onto the board).
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-stages-"));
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
const { parseDesignStyleV1 } = await import("@/lib/projects/planning/director-types");
const { PLANNER_REPAIR, PLANNER_PROMPT_BINDING_VERSION } = await import("@/lib/projects/planning/stage-kit");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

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
  return { job, artifact: job.artifactId ? artifacts.getPlanningArtifact(job.artifactId) : null };
}

const roomRows = (projectId, pass) =>
  cockpitDb().prepare("SELECT * FROM room_passes WHERE project_id = ? AND pass = ? ORDER BY ts, call_index").all(projectId, pass);

/* One library, as the owner's is shaped: a human, a light-being, and one whose form nobody recorded. */
const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
await characters.createCharacter({ name: "Unrecorded", description: "" });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;

async function projectWithSong(treatment) {
  const project = await store.createProject({ name: `Director ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  if (treatment) await store.updateProject(project.id, { treatment });
  return (await store.getProject(project.id));
}

/*
 * The canned answers are the SAME words in every project, which is exactly
 * what the leak check exists to catch (tests/director-no-bleed.test.mjs holds
 * that). Here each test's project is deleted when it ends, and a deleted
 * project's words are no longer on the install.
 */
const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

const TREATMENT = "A slow song about keeping watch. The lead waits through the night for a signal that finally comes.";

/* ------------------------------------------------------------ song notes */

test("song notes: inputs are this project's song and words, an invalid answer is repaired, a paraphrased quote is dropped", async () => {
  const project = await projectWithSong(TREATMENT);
  const before = planner.completionsFor("song-notes").length;
  const refusedAnswer = { version: 1, sectionMoods: [{ sectionIndex: 0, mood: "only one section", evidence: "" }] };
  planner.queue(
    "song-notes",
    refusedAnswer,
    (() => {
      const good = notesAnswer([{ role: "user", content: "YOUR SECTIONS (one mood each, in this order): 0, 1, 2, 3." }]);
      return { ...good, imageryQuotes: [...good.imageryQuotes, { quote: "a sky of broken mirrors", source: "treatment" }] };
    })(),
  );
  const { job, artifact } = await runStage(project.id, "song-notes");
  assert.equal(job.status, "done", job.error ?? "");
  assert.equal(planner.completionsFor("song-notes").length - before, 2, "one refused answer, one repair");
  assert.deepEqual(Object.keys(artifact.inputs).sort(), ["source.song:", "source.words:"]);
  assert.equal(artifact.content.sectionMoods.length, 4);
  assert.deepEqual(artifact.content.imageryQuotes.map((row) => row.quote), ["Love is not an empty sky"], "the paraphrase is dropped, the verbatim lyric kept");
  assert.ok(artifact.findings.some((finding) => finding.code === "QUOTE" && finding.match === "a sky of broken mirrors"));
  assert.equal(artifact.metrics.attempts[0].outcome, "invalid");
  assert.match(artifact.metrics.attempts[0].error, /one mood for each section 0, 1, 2, 3/);
  assert.deepEqual(artifact.metrics.attempts.map((row) => [row.attempt, row.repair ?? null, row.outcome]), [[1, null, "invalid"], [1, 1, "ok"]], "the schema refusal was repaired, not rewritten");
  assert.equal(artifact.metrics.thinking, false, "a reading runs with thinking off");

  const rows = roomRows(project.id, "song-notes");
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.role, "planner");
    const messages = JSON.parse(row.prompt_json);
    assert.deepEqual(messages.map((m) => m.role), ["system", "user"], "a fresh request: no history");
    assert.match(messages[1].content, /A slow song about keeping watch/);
  }
  /* The repair is the same prompt with the planner's own refused answer and the refusal after it (stage-kit convention 8). */
  const first = JSON.parse(rows[0].prompt_json)[1].content;
  const repair = JSON.parse(rows[1].prompt_json)[1].content;
  assert.ok(repair.startsWith(first), "the repair repeats the refused answer's prompt byte for byte");
  assert.match(repair.slice(first.length), /YOUR ANSWER WAS REFUSED BY THE CHECKER: REPAIR IT/);
  assert.ok(repair.slice(first.length).includes(JSON.stringify(refusedAnswer)), "its own answer, verbatim");
  assert.match(repair.slice(first.length), /only one section/);
  assert.match(repair.slice(first.length), /one mood for each section 0, 1, 2, 3/, "and the exact refusal");
  assert.doesNotMatch(repair, /YOUR LAST ANSWER WAS REFUSED; WRITE A NEW ONE/, "a repair is not a retake");
  const request = planner.completionsFor("song-notes").at(-1).body;
  assert.equal(request.chat_template_kwargs.enable_thinking, false);
  assert.equal(request.temperature, PLANNER_REPAIR.temperature, "a copy with one correction, at the repair's low temperature");
  assert.notEqual(planner.completionsFor("song-notes").at(-2).body.temperature, PLANNER_REPAIR.temperature, "the written answer ran at the stage's own");
});

test("song notes: a truncated answer is never parsed, even when it holds a whole JSON object", async () => {
  const project = await projectWithSong(TREATMENT);
  const whole = notesAnswer([{ role: "user", content: "YOUR SECTIONS (one mood each, in this order): 0, 1, 2, 3." }], {
    pieceIsNot: ["THE CUT ANSWER"],
  });
  planner.queue("song-notes", { truncated: whole });
  const { job, artifact } = await runStage(project.id, "song-notes");
  assert.equal(job.status, "done", job.error ?? "");
  assert.notDeepEqual(artifact.content.pieceIsNot, ["THE CUT ANSWER"], "the cut answer's content is nowhere in the draft");
  assert.equal(artifact.metrics.attempts[0].outcome, "truncated");
  const rows = roomRows(project.id, "song-notes");
  assert.equal(rows[0].truncated, "length");
  assert.match(JSON.parse(rows[1].prompt_json)[1].content, /cut off, so it was thrown away unread/);
});

test("song notes: three unusable answers fail the pass and write nothing", async () => {
  const project = await projectWithSong(TREATMENT);
  /* The third is refused by the schema, so it is repaired once; the repair returns the same refusal, and nothing is left to try. */
  planner.queue("song-notes", "not json at all", { truncated: "{" }, { version: 1, sectionMoods: [] }, { version: 1, sectionMoods: [] });
  const { job, artifact } = await runStage(project.id, "song-notes");
  assert.equal(job.status, "failed");
  assert.match(job.error, /No usable answer in 3 attempts and 1 repair\. attempt 1: invalid .*attempt 3, repair 1: invalid \(/);
  assert.equal(artifact, null);
  assert.equal(artifacts.listPlanningArtifactsOfKind(project.id, "song.notes").length, 0);
});

test("song notes: a song not read yet refuses the run and says why", async () => {
  const project = await store.createProject({ name: "No song" });
  made.push(project.id);
  await assert.rejects(routes.queuePlanningRun(project.id, "song-notes", {}), (error) => error.status === 409 && /song has not been read/.test(error.message));
});

/* ------------------------------------------------------------ the look */

async function acceptedNotes(project) {
  const { artifact } = await runStage(project.id, "song-notes");
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: artifact.id });
  return artifact;
}

test("the look: three pitches, a cut answer and a converging one retaken, cast follows the look, the choice is the accept", async () => {
  const project = await projectWithSong(TREATMENT);
  await acceptedNotes(project);
  const liquid = lookAnswer();
  for (const pitch of liquid.pitches) pitch.worldSentence = `${pitch.worldSentence.replace(/\.$/, "")}, all of it liquid.`;
  planner.queue("look", { truncated: lookAnswer({ pitches: [pitchA(), pitchB(), { ...pitchC(), title: "CUT" }] }) }, liquid);
  const before = planner.completionsFor("look").length;
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  assert.equal(planner.completionsFor("look").length - before, 3, "truncated, converging, then clean");
  assert.deepEqual(artifact.metrics.attempts.map((row) => row.outcome), ["truncated", "ok", "ok"]);
  assert.equal(artifact.metrics.attempts[1].retakeAsked, true, "the shared material asked for a retake");
  assert.ok(!artifact.findings.some((finding) => finding.code.startsWith("DIVERGE")), "the retake cleared it");
  assert.deepEqual(artifact.content.pitches.map((pitch) => pitch.title), ["Frost Observatory", "Paper Kiln", "Signal Orchard"]);
  assert.equal(artifact.content.chosen, null);
  /* Who the piece may cast is its own input (`source.castable`): the library here, or only its own characters when the library is off. The artist's styles are the look's alone (`source.styles`). */
  assert.deepEqual(Object.keys(artifact.inputs).sort(), ["song.notes:", "source.cast:", "source.castable:", "source.song:", "source.styles:", "source.words:"]);
  /* Colours by name, hex by code. */
  assert.deepEqual(artifact.content.pitches[0].palette[0], { name: "steel blue", hex: "#4A6E8C", role: "the cold", group: "frost" });
  /* The cast forms come from the library record. */
  assert.equal(artifact.content.pitches[2].cast[0].form, "a small being of light");
  assert.equal(planner.completionsFor("look").at(-1).body.chat_template_kwargs.enable_thinking, true);
  const prompt = JSON.parse(roomRows(project.id, "pitches").at(-1).prompt_json)[1].content;
  assert.match(prompt, /Unrecorded · form NOT RECORDED: cannot be cast/);
  assert.match(prompt, /all of it liquid|Fix every point below/);

  /* Accepting is a choice; without one it is refused. */
  await assert.rejects(routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id }), (error) => error.status === 400);
  await assert.rejects(routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "D" }), (error) => error.status === 422);
  const accepted = await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" });
  assert.equal(accepted.body.artifact.content.chosen, "C");
  assert.equal(accepted.body.artifact.status, "accepted");
  assert.equal(accepted.body.artifact.passVersion, `look@2#${PLANNER_PROMPT_BINDING_VERSION}#chosen`);
  assert.equal(artifacts.getPlanningArtifact(artifact.id).status, "rejected", "the draft chosen from is decided");
  assert.equal(artifacts.getPlanningArtifact(artifact.id).decisionId, `chosen-as:${accepted.body.artifact.id}`);
  /* Changing one's mind needs no re-run. */
  const again = await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "A" });
  assert.equal(again.body.artifact.content.chosen, "A");
  assert.equal(artifacts.getPlanningArtifact(accepted.body.artifact.id).status, "superseded");
  const back = await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: again.body.artifact.id, choice: "C" });
  assert.equal(back.body.artifact.content.chosen, "C");
  const table = await routes.readPlanningStageTable(project.id);
  const lookRow = table.body.stages.find((stage) => stage.stage === "look");
  assert.equal(lookRow.keys[0].chosen, "C");
  assert.equal(lookRow.choosable, true);
  assert.deepEqual(table.body.stages.slice(0, 6).map((stage) => stage.stage), ["song-notes", "look", "design-style", "design-presence", "design-place", "design-props"]);
  /* The place stage lists the chosen pitch's places as its keys. */
  const placeRow = table.body.stages.find((stage) => stage.stage === "design-place");
  assert.deepEqual(placeRow.keys.map((row) => row.key), ["the-cable-river", "the-pylon-orchard", "the-relay-tower"]);
});

test("the look: a photographic reference cast into a painted pitch is refused and retaken; the kept answer carries no cast block", async () => {
  const project = await projectWithSong(TREATMENT);
  await acceptedNotes(project);
  const wrong = lookAnswer();
  wrong.pitches[1].cast = [{ characterId: human.id, form: "a woman", why: "she is the lead" }];
  wrong.pitches[1].castForm = "human";
  planner.queue("look", wrong);
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  assert.equal(artifact.metrics.attempts[0].retakeAsked, true);
  assert.ok(!artifact.findings.some((finding) => finding.code === "CAST"));
  const retake = JSON.parse(roomRows(project.id, "pitches")[1].prompt_json)[1].content;
  assert.match(retake, /never cast into a painted look/);
});

/* ------------------------------------------------------ the design passes */

async function chosenLook(project, choice = "C") {
  await acceptedNotes(project);
  const { artifact } = await runStage(project.id, "look");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice });
}

test("design passes: style (a hex retaken, the law marked the brain's, projected onto a board it creates), presence, places, props", async () => {
  const project = await projectWithSong(TREATMENT);
  await chosenLook(project, "C");
  assert.equal((await store.getProject(project.id)).storyboardBoard ?? null, null, "no board yet");

  /* --- style --- */
  const hexed = styleAnswerForC();
  hexed.paletteGroups[0].groupPhrase = `${hexed.paletteGroups[0].groupPhrase}, tint #3CC4D8`;
  planner.queue("design-style", hexed);
  const style = await runStage(project.id, "design-style");
  assert.equal(style.job.status, "done", style.job.error ?? "");
  assert.equal(style.artifact.metrics.attempts.length, 2, "the hex asked for a retake");
  assert.ok(!style.artifact.findings.some((finding) => finding.code === "W9"));
  const parsed = parseDesignStyleV1(style.artifact.content);
  assert.equal(parsed.ok, true, parsed.error);
  /* The finish is code's, from pitch C's medium, surface line and each group's colours; the brain's finish sentence never reaches it. */
  assert.equal(parsed.value.paletteGroups[0].finishSentence, "luminous vector lines on a deep field, glowing strokes, clean hard edges, a soft halo around each line, in cyan and ultramarine");
  assert.equal(parsed.value.formatTags, "luminous vector lines on a deep field");
  assert.equal(parsed.value.pieceRules.source.figurelessShare, "brain", "every Piece Law value the brain set is marked as the brain's");
  assert.equal(parsed.value.pieceRules.source.pacing, "brain");
  const accepted = await routes.acceptPlanningStageArtifact(project.id, "design-style", { artifactId: style.artifact.id });
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.ok(board, "the board was created through the store's creator");
  assert.equal(board.styleContract.world, parsed.value.world);
  assert.equal(board.styleContract.staging, "");
  assert.equal(board.styleContract.light, parsed.value.lightLaw);
  assert.equal(board.sketchMedium, "colour-illustration");
  assert.equal(board.sketchFigures, "wisps");

  /* --- presence: a wardrobe the brain wrote is dropped; the artist's edit path takes the artist's own --- */
  planner.queue("design-presence", presenceAnswerForC({
    people: [{ characterId: wisp.id, pronoun: "he", form: "a glowing man", relativeScale: "small", wardrobe: { text: { upper: "It wears a coat.", full: "It wears a coat.", hand: "", back: "" }, origin: "brain-proposal" } }],
  }));
  const presence = await runStage(project.id, "design-presence");
  assert.equal(presence.job.status, "done", presence.job.error ?? "");
  assert.equal(presence.artifact.content.people[0].wardrobe, null);
  assert.equal(presence.artifact.content.people[0].form, "a small being of light", "the library's form, not the brain's");
  assert.equal(presence.artifact.content.people[0].pronoun, "it");
  assert.ok(presence.artifact.findings.some((finding) => finding.code === "WARDROBE"));
  const proposal = { ...presence.artifact.content, people: [{ ...presence.artifact.content.people[0], wardrobe: { text: { upper: "It wears a ribbon of copper wire.", full: "It wears a ribbon of copper wire.", hand: "", back: "It wears a ribbon of copper wire." }, origin: "brain-proposal" } }] };
  await assert.rejects(routes.savePlanningArtistEdit(project.id, "design-presence", { key: "", content: proposal }), (error) => error.status === 422 && /come only from the artist/.test(error.message));
  const artistOwn = { ...proposal, people: [{ ...proposal.people[0], wardrobe: { ...proposal.people[0].wardrobe, origin: "artist" } }] };
  const edit = await routes.savePlanningArtistEdit(project.id, "design-presence", { key: "", content: artistOwn });
  assert.equal(edit.body.artifact.origin, "artist-edit");
  assert.equal(edit.body.artifact.locked, true);
  assert.equal(edit.body.artifact.content.people[0].wardrobe.origin, "artist");

  /* --- places: one pass per place the chosen pitch names; a person in a paragraph is retaken --- */
  await assert.rejects(routes.queuePlanningRun(project.id, "design-place", { key: "the-brass-dome" }), (error) => error.status === 409 && /has no key/.test(error.message));
  const placeIds = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];
  planner.queue("design-place", (() => {
    const answer = placeAnswer([{ role: "user", content: `=== THE PLACE ===\n${JSON.stringify({ name: "The pylon orchard", kind: "built", paletteGroup: "signal" }, null, 2)}` }]);
    return { ...answer, paragraph: `${answer.paragraph} A man stands by the steel fence.` };
  })());
  for (const id of placeIds) {
    const place = await runStage(project.id, "design-place", id);
    assert.equal(place.job.status, "done", place.job.error ?? "");
    assert.equal(place.artifact.key, id);
    assert.equal(place.artifact.content.id, id, "the id is the pitch's, set by code");
    assert.ok(!place.artifact.findings.some((finding) => finding.code === "PERSON"), `${id}: no person left in the kept paragraph`);
    await routes.acceptPlanningStageArtifact(project.id, "design-place", { artifactId: place.artifact.id });
  }
  const orchardPasses = roomRows(project.id, "design-place");
  assert.match(JSON.parse(orchardPasses[1].prompt_json)[1].content, /puts a person in it/);

  /* --- props: wait for every place, then only name places that exist --- */
  planner.queue("design-props", { ...propsAnswer(placeIds), props: [{ ...propsAnswer(placeIds).props[0], allowedPlaceIds: ["nowhere"] }] }, propsAnswer(placeIds));
  const props = await runStage(project.id, "design-props");
  assert.equal(props.job.status, "done", props.job.error ?? "");
  assert.match(props.artifact.metrics.attempts[0].error, /nowhere/);
  assert.deepEqual(
    Object.keys(props.artifact.inputs).sort(),
    ["design.place:the-cable-river", "design.place:the-pylon-orchard", "design.place:the-relay-tower", "design.presence:", "design.style:", "look:", "source.cast:"],
  );
});

test("design-style refuses to run before a pitch is chosen, and design-props before every place is accepted", async () => {
  const project = await projectWithSong(TREATMENT);
  await acceptedNotes(project);
  await assert.rejects(routes.queuePlanningRun(project.id, "design-style", {}), (error) => error.status === 409 && /“Three pitches” is not accepted yet/.test(error.message));
  await assert.rejects(routes.queuePlanningRun(project.id, "design-props", {}), (error) => error.status === 409);
});

test("an edited source makes the accepted notes stale: the treatment is an input", async () => {
  const project = await projectWithSong(TREATMENT);
  const notes = await acceptedNotes(project);
  let row = (await routes.readPlanningStageTable(project.id)).body.stages.find((stage) => stage.stage === "song-notes").keys[0];
  assert.equal(row.status, "accepted");
  await store.updateProject(project.id, { treatment: `${TREATMENT} And then it rains.` });
  row = (await routes.readPlanningStageTable(project.id)).body.stages.find((stage) => stage.stage === "song-notes").keys[0];
  assert.equal(row.status, "stale");
  assert.deepEqual(row.staleReasons.map((reason) => reason.input), ["source.words:"]);
  assert.ok(notes.inputs["source.words:"]);
});

test("a newer draft written from the current inputs answers a stale accept: the key reads draft, until it goes stale too", async () => {
  const project = await projectWithSong(TREATMENT);
  await acceptedNotes(project);
  await store.updateProject(project.id, { treatment: `${TREATMENT} And then it rains.` });
  const read = async () => (await routes.readPlanningStageTable(project.id)).body.stages.find((stage) => stage.stage === "song-notes").keys[0];
  assert.equal((await read()).status, "stale");
  const fresh = await runStage(project.id, "song-notes");
  assert.equal(fresh.job.status, "done", fresh.job.error ?? "");
  let row = await read();
  assert.equal(row.status, "draft", "the Director's newer version is the step in hand, not an Update that would write another");
  assert.equal(row.stale, true, "the accepted version's own staleness still travels on the row");
  assert.deepEqual(row.staleReasons.map((reason) => reason.input), ["source.words:"]);
  assert.ok(row.draftIds.includes(fresh.artifact.id));
  await store.updateProject(project.id, { treatment: `${TREATMENT} And then it snows.` });
  row = await read();
  assert.equal(row.status, "stale", "a draft written before the latest change answers nothing");
});
