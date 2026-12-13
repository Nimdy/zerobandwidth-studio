import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, lookAnswer, pitchB, styleAnswerForC } from "./director-planner-stub.mjs";

/**
 * A LOOK WITHOUT GRAIN WORDS (2026-09-26). Grain and crushed-shadow words were
 * in every project still and in none of the Worlds' (style-vs-projects
 * REPORT, cause 4), and every finish sentence the brain wrote for a
 * photograph carried them. Since design-style@2 code composes the finish from
 * the chosen pitch (`pitchFinishSentence`): a photograph's is its medium
 * phrase and the group's colours with no surface line, a made medium's adds
 * its surface line. A grain word the brain writes never reaches a still; one
 * in the artist's own style entry is theirs, reported and kept.
 *
 * Pure checks over the examples, and the look and style passes through the
 * real runtime with only the planner stubbed.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-look-no-grain-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const styleStore = await import("@/lib/projects/style-store");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const lookTypes = await import("@/lib/projects/planning/look-types");
const exemplar = await import("@/lib/projects/planning/prompts/exemplar");
const { lintPlanningProse } = await import("@/lib/projects/planning/planning-findings");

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

/** A project whose chosen pitch is `letter` of `look`. */
async function projectChoosing(letter, look = lookAnswer()) {
  const project = await store.createProject({ name: `Grain ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Grain Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about a kiln yard at dusk and the lanterns it fires." });
  const notes = await runStage(project.id, "song-notes");
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: notes.id });
  planner.queue("look", look);
  const artifact = await runStage(project.id, "look");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: letter });
  return { project, look: artifact };
}

/** The style the brain writes for pitch B: its own groups and set pieces, and a grain finish it should never have written. */
function styleAnswerForB() {
  return styleAnswerForC({
    formatTags: "watercolour illustration, fine film grain",
    paletteGroups: [
      { id: "kiln", names: ["terracotta", "orange"], groupPhrase: "terracotta and kiln orange", finishSentence: "Watercolour on rough paper with fine film grain, terracotta and kiln orange, the blacks crushed and the highlights blooming." },
      { id: "dusk", names: ["violet", "sage"], groupPhrase: "violet and sage", finishSentence: "Watercolour on rough paper with fine film grain, violet evening over sage reeds, grainy and soft." },
    ],
    sketch: { medium: "colour-illustration", engine: "quick", fidelity: "drawn", figures: "people" },
    lightArc: {
      start: "the kiln dark under a violet evening",
      setPieces: [
        { name: "The kiln wakes", adds: "orange light from the brick dome across the yard" },
        { name: "Lanterns rise", adds: "orange lantern light drifting through the loft" },
        { name: "The pond fills", adds: "orange lantern light spread across the dark pond" },
      ],
      turn: "",
    },
  });
}

const grainOf = (findings) => findings.filter((finding) => finding.code === "GRAIN");

test("the finish is composed from the pitch: a photograph's is its phrase and the group's colours, a made medium's adds its surface, and the examples teach exactly that", () => {
  const vigil = lookTypes.parseLookV1({ pitches: [exemplar.EXEMPLAR_PITCH, exemplar.SPECTACLE_PITCH, exemplar.EXEMPLAR_PITCH].map((pitch, index) => ({ ...pitch, letter: "ABC"[index] })), chosen: null });
  assert.equal(vigil.ok, true, vigil.error);
  const [painted, photo] = vigil.value.pitches;
  assert.equal(lookTypes.pitchFinishSentence(painted, "stove"), "gouache, flat opaque colour, visible brush edges, chalky matte surface, in lemon, amber and burnt umber");
  /* Never empty (review of 8d9d8c5a): a Director still edits a drawing, and the finish is what says to leave its medium. No surface line, so no grain. */
  assert.equal(lookTypes.pitchFinishSentence(photo, "furnace"), "photographic film still, deep blacks and hot highlights, in orange, brick red and ink black");
  assert.equal(lookTypes.pitchFinishSentence({ ...photo, capture: "fine film grain, crushed blacks" }, "furnace"), lookTypes.pitchFinishSentence(photo, "furnace"), "a photograph's capture never reaches its finish");
  assert.equal(lookTypes.pitchFinishSentence({ ...painted, capture: null }, "storm"), "gouache, in slate and ash grey", "no surface line composes none");
  /* The examples the style pass once carried are what code composes now. */
  for (const [pitch, style] of [[painted, exemplar.EXEMPLAR_STYLE], [photo, exemplar.SPECTACLE_STYLE]]) {
    assert.equal(style.formatTags, pitch.medium.phrase);
    for (const group of style.paletteGroups) assert.equal(group.finishSentence, lookTypes.pitchFinishSentence(pitch, group.id, group.names), `${style.styleName} ${group.id}`);
  }
});

test("the surface line is a made medium's: a photograph's is dropped and said, a made medium without one is asked once, a pitch in the artist's style is held to neither", () => {
  const parsed = lookTypes.parseLookV1(lookAnswer());
  assert.equal(parsed.ok, true, parsed.error);
  const [a, b, c] = parsed.value.pitches;
  const look = { version: 1, chosen: null, pitches: [{ ...a, capture: "fine film grain, crushed blacks" }, { ...b, capture: null }, { ...c, capture: "glowing strokes" }] };
  const surfaced = lookTypes.lookSurfaceFindings(look);
  assert.equal(surfaced.look.pitches[0].capture, null, "a photograph has no surface line");
  assert.deepEqual(surfaced.findings.map((finding) => [finding.code, finding.severity, finding.retake ?? null, finding.path]), [
    ["SURFACE-PHOTO", "report", null, "pitches[0].capture"],
    ["SURFACE-MISSING", "gate", "once", "pitches[1].capture"],
    ["SURFACE-COUNT", "report", null, "pitches[2].capture"],
  ]);
  /* The stub's own pitches are clean: a photograph without one, two made media with three properties each. */
  assert.deepEqual(lookTypes.lookSurfaceFindings(parsed.value).findings, []);
  /* The artist's style is theirs: its words are not held to the rule. */
  const styled = { ...look, pitches: look.pitches.map((pitch) => ({ ...pitch, styleId: "ink", styleName: "Ink" })) };
  assert.deepEqual(lookTypes.lookSurfaceFindings(styled).findings, []);
  assert.equal(lookTypes.lookSurfaceFindings(styled).look.pitches[0].capture, "fine film grain, crushed blacks");
});

test("GRAIN finds nothing in any example string, and it is live: one planted clause is caught", () => {
  const fields = exemplar.exemplarTexts().map((text, index) => ({ path: `e${index}`, text, renderBound: true }));
  assert.deepEqual(grainOf(lintPlanningProse(fields)).map((finding) => `${finding.match} in "${fields.find((field) => field.path === finding.path)?.text}"`), []);
  const planted = [...fields, { path: "planted", text: "gouache on toned paper, fine film grain, in lemon", renderBound: true }];
  assert.deepEqual(grainOf(lintPlanningProse(planted)).map((finding) => [finding.path, finding.severity]), [["planted", "gate"]]);
});

test("a painted pitch's style keeps the composed finish: the brain's grain finish and format words never reach it, and nothing is retaken over them", async () => {
  const { project } = await projectChoosing("B");
  const before = planner.completionsFor("design-style").length;
  planner.queue("design-style", styleAnswerForB());
  const style = await runStage(project.id, "design-style");
  assert.equal(planner.completionsFor("design-style").length - before, 1, "nothing to retake over words the brain did not get to keep");
  assert.equal(style.content.formatTags, "watercolour");
  assert.deepEqual(style.content.paletteGroups.map((group) => group.finishSentence), [
    "watercolour, soft bleeding edges, granulated pigment, rough paper tooth, in terracotta and orange",
    "watercolour, soft bleeding edges, granulated pigment, rough paper tooth, in violet and sage",
  ]);
  assert.deepEqual(grainOf(style.findings), []);
  assert.ok(!style.findings.some((finding) => finding.code === "FINISH-LENGTH"), JSON.stringify(style.findings));
});

test("a photographic pitch's style is finished by its medium phrase and colours, never by the brain's grain", async () => {
  const { project } = await projectChoosing("A");
  planner.queue("design-style", {
    ...styleAnswerForC({ formatTags: "cinematic photograph, fine film grain", sketch: { medium: "colour-illustration", engine: "quick", fidelity: "drawn", figures: "people" } }),
    paletteGroups: [
      { id: "frost", names: ["steel blue", "brass"], groupPhrase: "steel blue and brass", finishSentence: "A cinematic photograph with fine film grain, the blacks crushed." },
      { id: "ember", names: ["amber", "ash grey"], groupPhrase: "amber over ash grey", finishSentence: "A cinematic photograph with fine film grain, highlights blooming." },
    ],
  });
  const style = await runStage(project.id, "design-style");
  assert.deepEqual(style.content.paletteGroups.map((group) => group.finishSentence), [
    "photographic film still, crisp and cold, in steel blue and brass",
    "photographic film still, crisp and cold, in amber and ash grey",
  ]);
  assert.equal(style.content.formatTags, "photographic film still, crisp and cold");
  assert.deepEqual(grainOf(style.findings), []);
  assert.ok(!style.findings.some((finding) => finding.code === "FINISH-LENGTH"), JSON.stringify(style.findings));
});

test("grain in the artist's own style entry is theirs: carried byte for byte, reported and never retaken, at the look and at the style", async () => {
  const entry = await styleStore.createStyle({ name: "Kiln Grain", tags: ["Gouache Painting"], styleTags: ["heavy film grain", "flat pigment", "paper tooth"] });
  const look = lookAnswer();
  look.pitches[1] = { ...pitchB(), styleId: entry.id };
  const lookCalls = planner.completionsFor("look").length;
  const { project, look: lookArtifact } = await projectChoosing("B", look);
  assert.equal(planner.completionsFor("look").length - lookCalls, 1, "the artist's grain is not asked again");
  assert.equal(lookArtifact.content.pitches[1].capture, "heavy film grain, flat pigment, paper tooth");
  assert.deepEqual(grainOf(lookArtifact.findings).map((finding) => [finding.path, finding.severity, finding.retake]), [["pitches[1].capture", "report", "never"]]);
  assert.match(grainOf(lookArtifact.findings)[0].message, /from the artist's own style entry/);

  const before = planner.completionsFor("design-style").length;
  planner.queue("design-style", styleAnswerForB());
  const style = await runStage(project.id, "design-style");
  assert.equal(planner.completionsFor("design-style").length - before, 1);
  assert.equal(style.content.paletteGroups[0].finishSentence, "Gouache Painting, heavy film grain, flat pigment, paper tooth, in terracotta and orange");
  assert.deepEqual([...new Set(grainOf(style.findings).map((finding) => `${finding.severity}/${finding.retake}`))], ["report/never"]);
});
