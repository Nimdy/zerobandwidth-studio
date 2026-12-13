import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, lookAnswer, pitchA, pitchB, styleAnswerForC } from "./director-planner-stub.mjs";
import { PLACES, presence as fixturePresence, spec as fixtureSpec, timing as fixtureTiming } from "./fixtures/director-design-fixtures.mjs";

/**
 * A COMMITTED LOOK FROM THE ARTIST'S OWN STYLE LIBRARY (2026-09-26). The Style
 * Playground's renders look the way they do because they name a medium and a
 * material [Style] line (style-vs-projects REPORT, cause 2). The artist's
 * rendering styles are a planning source, `source.styles`, recorded by the
 * look alone; a pitch that names one by `styleId` carries its tags as the
 * medium phrase and its style tags as the surface line BYTE FOR BYTE, and an
 * id the library does not hold is refused as a retake.
 *
 * Through the real runtime -- the planning routes, the runner, the artifact
 * store and the style library in an isolated data directory -- with only the
 * planner stubbed (`director-planner-stub.mjs`).
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-style-source-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const styleStore = await import("@/lib/projects/style-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const sources = await import("@/lib/projects/planning/sources");
const lookTypes = await import("@/lib/projects/planning/look-types");
const compose = await import("@/lib/projects/planning/compose-panel");
const still = await import("@/lib/projects/planning/director-still");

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

async function runStage(projectId, stage, key = "") {
  const queued = await routes.queuePlanningRun(projectId, stage, { key });
  const job = await waitFor(() => {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, stage);
  assert.equal(job.status, "done", job.error ?? "");
  return artifacts.getPlanningArtifact(job.artifactId);
}

const wisp = await characters.createCharacter({ name: "Moth Light", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
const human = await characters.createCharacter({ name: "Ansel", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a man", pronoun: "he" } });
CAST_IDS.wisp = wisp.id;
CAST_IDS.human = human.id;

/* Each test's projects are deleted after it: an accepted look is another piece's words to the next test's leak check. */
const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

async function projectWithNotes() {
  const project = await store.createProject({ name: `Style ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Style Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about a harbour at night and the one boat that comes home." });
  const notes = await runStage(project.id, "song-notes");
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: notes.id });
  return store.getProject(project.id);
}

const stageRow = async (projectId, stage) => (await routes.readPlanningStageTable(projectId)).body.stages.find((entry) => entry.stage === stage).keys[0];
const pitchPrompts = (projectId) => cockpitDb()
  .prepare("SELECT prompt_json FROM room_passes WHERE project_id = ? AND pass = 'pitches' ORDER BY ts, call_index")
  .all(projectId)
  .map((row) => JSON.parse(row.prompt_json).map((message) => message.content).join("\n"));

const INK = { name: "Harbour Ink", tags: ["Sumi Ink Wash", "wet-on-wet bleeds", "rice paper"], styleTags: ["feathered edges", "grey wash gradients", "paper fibre bloom"] };

test("a pitch committed to the artist's style carries its tags as the medium phrase and its style tags as the surface line, byte for byte, and names it", async () => {
  const entry = await styleStore.createStyle(INK);
  const project = await projectWithNotes();
  const answer = lookAnswer();
  /* The brain wrote its own medium words beside the id; the entry's are what is kept. */
  answer.pitches[1] = { ...pitchB(), styleId: entry.id, medium: { family: "painted", phrase: "the brain's own medium words" }, capture: "the brain's own surface, grainy" };
  planner.queue("look", answer);
  const artifact = await runStage(project.id, "look");
  const pitch = artifact.content.pitches[1];
  assert.equal(pitch.medium.phrase, INK.tags.join(", "));
  assert.equal(pitch.capture, INK.styleTags.join(", "));
  assert.equal(pitch.medium.family, "painted", "the family is the brain's, held to the phrase by the cast rules");
  assert.equal(pitch.styleId, entry.id);
  assert.equal(pitch.styleName, "Harbour Ink");
  /* The brain's own words never reached the look, so none of its findings are about them. */
  assert.ok(!artifact.findings.some((finding) => /brain's own/.test(finding.match ?? "")), JSON.stringify(artifact.findings));
  /* The proof is drawn in the entry's own words: its tags as [Tags], its style tags before the palette as [Style]. */
  const parsed = lookTypes.parseLookV1(artifact.content);
  const blocks = lookTypes.pitchProofBlocks(parsed.value.pitches[1], 0);
  assert.deepEqual(blocks.tags, INK.tags);
  assert.deepEqual(blocks.style.slice(0, INK.styleTags.length), INK.styleTags);
  /* The pitches were offered the library as its digest, word for word. */
  assert.match(pitchPrompts(project.id).at(-1), new RegExp(`id ${entry.id} · Harbour Ink · medium "Sumi Ink Wash, wet-on-wet bleeds, rice paper" · surface "feathered edges, grey wash gradients, paper fibre bloom"`));
  /* The same copy, pure. */
  const digest = sources.planningStylesDigest(await styleStore.listStyles());
  const copied = lookTypes.applyPitchStyles(lookTypes.parseLookV1(answer).value, digest);
  assert.equal(copied.ok, true, copied.error);
  assert.equal(copied.value.pitches[1].medium.phrase, INK.tags.join(", "));
  assert.equal(copied.value.pitches[1].capture, INK.styleTags.join(", "));
  assert.equal(copied.value.pitches[0].styleName, undefined, "a pitch with no style names none");
});

test("an unknown style id is refused and asked again; the kept look carries none", async () => {
  const project = await projectWithNotes();
  const wrong = lookAnswer();
  wrong.pitches[0] = { ...pitchA(), styleId: "no-such-style" };
  planner.queue("look", wrong, lookAnswer());
  const before = planner.completionsFor("look").length;
  const artifact = await runStage(project.id, "look");
  assert.equal(planner.completionsFor("look").length - before, 2, "the unknown id was asked again");
  assert.match(pitchPrompts(project.id).at(-1), /styleId "no-such-style" is not one of the artist's styles/);
  assert.ok(artifact.content.pitches.every((pitch) => !pitch.styleId));
  /* Pure: the id the library does not hold is refused by name. */
  const refused = lookTypes.applyPitchStyles(lookTypes.parseLookV1(wrong).value, { styles: [] });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Pitch A: styleId "no-such-style" is not one of the artist's styles/);
});

test("a library change stales the look and nothing that read no style; a note, a shot entry or an artist entry stales nothing", async () => {
  const entry = await styleStore.createStyle({ name: "Dock Chalk", tags: ["Pastel Chalk"], styleTags: ["powdery edges", "dusty blending", "toned card"] });
  const project = await projectWithNotes();
  const look = await runStage(project.id, "look");
  assert.ok(Object.hasOwn(look.inputs, "source.styles:"), "the look records the style library");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: look.id, choice: "C" });
  assert.equal((await stageRow(project.id, "look")).status, "accepted");
  const notes = artifacts.getPlanningArtifact((await stageRow(project.id, "song-notes")).acceptedId);
  assert.ok(!Object.hasOwn(notes.inputs, "source.styles:"), "the song notes read no style");

  /* Outside the digest: a note, and entries that are not rendering styles. */
  await styleStore.updateStyle(entry.id, { note: "for harbour pieces" });
  await styleStore.createStyle({ name: "Low Angle Push", kind: "shot", tags: ["low angle"], styleTags: ["slow push"] });
  assert.equal((await stageRow(project.id, "look")).status, "accepted", "nothing a pitch reads moved");

  /* Inside it: the words a pitch would copy. */
  await styleStore.updateStyle(entry.id, { styleTags: ["powdery edges", "dusty blending", "black card"] });
  const stale = await stageRow(project.id, "look");
  assert.equal(stale.status, "stale");
  assert.deepEqual(stale.staleReasons.map((reason) => reason.input), ["source.styles:"], "stale for the style library, and nothing else");
  assert.equal((await stageRow(project.id, "song-notes")).status, "accepted", "the song notes read no style");
});

/*
 * A PHOTOGRAPHIC ENTRY IS CARRIED AS A PAINTED ONE IS (review of 8d9d8c5a).
 * The finish dropped every word of a photographic pitch before it looked at
 * `styleId`, and the look prompt tells the brain to write the family the
 * entry's tags name, so an artist's photographic style reached no still at
 * all while its proof was drawn in its words.
 */
test("a pitch committed to a PHOTOGRAPHIC style entry carries its tags and style tags into every group's finish and into a Director still", async () => {
  const NIGHT = { name: "Sodium Night", tags: ["Night Street Photography", "long lens"], styleTags: ["anamorphic flare", "sodium haze", "deep shadow"] };
  const entry = await styleStore.createStyle(NIGHT);
  const project = await projectWithNotes();
  const answer = lookAnswer();
  answer.pitches[0] = { ...pitchA(), styleId: entry.id };
  planner.queue("look", answer);
  const look = await runStage(project.id, "look");
  const pitch = look.content.pitches[0];
  assert.equal(pitch.medium.family, "photographic", "the entry's tags name a photograph, so the pitch is one");
  assert.equal(pitch.capture, NIGHT.styleTags.join(", "), "and its style tags are its surface line");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: look.id, choice: "A" });

  planner.queue("design-style", {
    ...styleAnswerForC({ formatTags: "cinematic photograph", sketch: { medium: "colour-illustration", engine: "quick", fidelity: "drawn", figures: "people" } }),
    paletteGroups: [
      { id: "frost", names: ["steel blue", "brass"], groupPhrase: "steel blue and brass", finishSentence: "A cinematic photograph." },
      { id: "ember", names: ["amber", "ash grey"], groupPhrase: "amber over ash grey", finishSentence: "A cinematic photograph." },
    ],
  });
  const style = await runStage(project.id, "design-style");
  const words = [...NIGHT.tags, ...NIGHT.styleTags].join(", ");
  assert.deepEqual(style.content.paletteGroups.map((group) => group.finishSentence), [
    `${words}, in steel blue and brass`,
    `${words}, in amber and ash grey`,
  ]);
  assert.equal(style.content.formatTags, NIGHT.tags.join(", "));

  /* What a Director still binds: the panel's words, then that finish, word for word. */
  const places = [{ ...PLACES[0], paletteGroupId: "frost" }];
  const composed = compose.composeDirectorPanel({
    spec: fixtureSpec(), design: { places, props: [], presence: fixturePresence() }, timing: fixtureTiming(), artifactId: "style-source", runSeed: 3, mode: "director", castNames: [],
  });
  assert.equal(composed.ok, true, JSON.stringify(composed.ok ? null : composed.errors));
  const bound = still.composeDirectorStillText(composed.panel, { presence: fixturePresence(), places, paletteGroups: style.content.paletteGroups }, { names: [] });
  assert.equal(bound.ok, true, bound.error);
  assert.equal(bound.parts.finish, `${words}, in steel blue and brass.`);
  assert.ok(bound.text.includes(words), bound.text);

  /* Pure, beside the Director's own photograph: that one keeps its phrase and colours and no surface line. */
  assert.equal(lookTypes.pitchFinishSentence(pitch, "frost"), `${words}, in steel blue and brass`);
  assert.equal(lookTypes.pitchFinishSentence({ ...pitch, styleId: null }, "frost"), "Night Street Photography, long lens, in steel blue and brass");
});
