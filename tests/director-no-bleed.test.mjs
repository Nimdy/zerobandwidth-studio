import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, lookAnswer, notesAnswer, propsAnswer } from "./director-planner-stub.mjs";

/**
 * NO BLEED (the owner, 2026-09-24: "we have to be fresh on it so there is no
 * mistake or bleed or leak or memory drift"). The proving project is rebuilt
 * fresh, and nothing from another piece may reach it. The five guarantees of
 * the slice's spec, each held here:
 *
 *   1. a pass's inputs are this project's only: project B's prompts carry no
 *      string of project A's treatment or accepted artifacts, and no house
 *      persona or house style direction
 *   2. every call is a fresh request (a system and a user message, nothing
 *      else), and the reuse key includes the project: two projects with the
 *      same song and words each get their own answer
 *   3. the leak check: an answer repeating five content words of the prompt's
 *      example or of another project's accepted words is retaken, the finding
 *      names the other source, and the retake prompt carries neither the
 *      other piece's words nor its name; nor does a repair, which never shows
 *      back a schema-refused answer that repeats them (stage-kit convention 8)
 *   4. the phrase bank carries mechanics only
 *   5. no taste memory: no stage reads decisions, adopted styles or anything
 *      learned from earlier pieces. The artist's Style Playground library is
 *      one input, `source.styles`, read by the look alone as a digest
 *      (2026-09-26): the only style anything reads
 *
 * The planner is a fetch stub (`director-planner-stub.mjs`); everything else
 * is the real runtime in an isolated data directory.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-no-bleed-"));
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
const { planningInputShas } = await import("@/lib/projects/planning/sources-server");
const { planningInputsSha } = await import("@/lib/projects/planning/staleness");
const { PHRASE_BANK } = await import("@/lib/projects/planning/phrase-bank");
const { VOICE, STORYBOARD_STYLE_DIRECTIONS } = await import("@/lib/brain/prompts");
const { exemplarTexts } = await import("@/lib/projects/planning/prompts/exemplar");
const { planningWords } = await import("@/lib/projects/planning/leak-check");
const { repairBlock } = await import("@/lib/projects/planning/prompts/common");
/* The repair block's own heading (stage-kit convention 8): a prompt carrying it showed an answer back. */
const REPAIR_HEADER = repairBlock("{}", "-").split("\n")[0];
const PLANNING_VOCABULARY = JSON.parse(readFileSync(new URL("../lib/projects/planning/planning-vocabulary.json", import.meta.url), "utf8"));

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
  }, `${stage}`);
  assert.equal(job.status, "done", job.error ?? "");
  return artifacts.getPlanningArtifact(job.artifactId);
}

const promptsOf = (projectId) =>
  cockpitDb().prepare("SELECT prompt_json FROM room_passes WHERE project_id = ?").all(projectId).map((row) => JSON.parse(row.prompt_json));

function stringsOf(node, out = []) {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((entry) => stringsOf(entry, out));
  else if (node && typeof node === "object") Object.values(node).forEach((entry) => stringsOf(entry, out));
  return out;
}

const wisp = await characters.createCharacter({ name: "Moth Light", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
const human = await characters.createCharacter({ name: "Ansel", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a man", pronoun: "he" } });
CAST_IDS.wisp = wisp.id;
CAST_IDS.human = human.id;
const LIBRARY = new Set([wisp.id, human.id, "Moth Light", "Ansel", "a small being of light", "a man"]);

async function projectWith({ treatment, lyric }) {
  const project = await store.createProject({ name: `Bleed ${randomUUID().slice(0, 8)}` });
  const output = readerOutput();
  output.tag.sections[0].lyrics = [lyric];
  const built = buildSongReading(output, IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Bleed Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment });
  return store.getProject(project.id);
}

const ALL_SECTIONS = [{ role: "user", content: "YOUR SECTIONS (one mood each, in this order): 0, 1, 2, 3." }];

const A_TREATMENT = "The quarry workers sing to the granite at dawn. Every block they cut carries a hummed note down the mountain.";
const B_TREATMENT = "A night ferry crosses a black lake with one lantern lit. The ferryman counts the stars reflected in the oars.";

/* ------------------------------------------------------------- 1 and 3 */

/** The stub's valid pitches with every sentence's words reversed: nothing of any accepted copy's order left. */
function reversedLookAnswer() {
  const reversed = lookAnswer();
  const flip = (text) => text.replace(/\.$/, "").split(/\s+/).reverse().join(" ");
  for (const pitch of reversed.pitches) {
    for (const key of ["title", "logline", "idea", "visualLaw", "worldSentence"]) pitch[key] = flip(pitch[key]);
    pitch.structure.meaning = flip(pitch.structure.meaning);
    pitch.anchors = pitch.anchors.map(flip);
    pitch.medium.phrase = flip(pitch.medium.phrase);
    if (pitch.capture) pitch.capture = flip(pitch.capture);
    if (pitch.voice) pitch.voice = { ...pitch.voice, phrase: flip(pitch.voice.phrase), behaviour: flip(pitch.voice.behaviour) };
    pitch.places.forEach((place) => { place.oneLine = flip(place.oneLine); });
    pitch.keyFrames.forEach((frame) => { frame.words = flip(frame.words); });
    pitch.risks.forEach((risk) => { risk.what = flip(risk.what); });
    pitch.setPieces.forEach((piece) => { piece.name = flip(piece.name); piece.substrate = flip(piece.substrate); piece.change = flip(piece.change); });
    pitch.layersVisible.forEach((row) => { row.thing = flip(row.thing); });
    pitch.escalation = Object.fromEntries(Object.entries(pitch.escalation).map(([key, text]) => [key, flip(text)]));
  }
  return reversed;
}

test("NO BLEED 1: project B's prompts carry nothing of project A's words or accepted artifacts, and no house persona or style", async () => {
  const a = await projectWith({ treatment: A_TREATMENT, lyric: "Stone remembers every song" });
  const b = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });

  planner.queue("song-notes", notesAnswer(ALL_SECTIONS, {
    imageryQuotes: [{ quote: "Stone remembers every song", source: "lyrics" }],
    voiceRoles: [{ voice: "work chorus", role: "the quarry workers answering the granite" }],
    pieceIsNot: ["a mining safety film"],
  }));
  const aNotes = await runStage(a.id, "song-notes");
  await routes.acceptPlanningStageArtifact(a.id, "song-notes", { artifactId: aNotes.id });
  const aLook = await runStage(a.id, "look");
  const aChosen = await routes.acceptPlanningStageArtifact(a.id, "look", { artifactId: aLook.id, choice: "C" });

  planner.queue("song-notes", {
    version: 1,
    sectionMoods: [0, 1, 2, 3].map((sectionIndex) => ({ sectionIndex, mood: `the ferry's crossing, stage ${sectionIndex}`, evidence: "oars on the lake" })),
    imageryQuotes: [{ quote: "Row me past the quiet water", source: "lyrics" }],
    voiceRoles: [{ voice: "ferryman", role: "counting stars" }],
    harmonicTurns: [],
    pieceIsNot: ["a travel advertisement"],
    contradictions: [],
  });
  const bNotes = await runStage(b.id, "song-notes");
  await routes.acceptPlanningStageArtifact(b.id, "song-notes", { artifactId: bNotes.id });
  await runStage(b.id, "look");

  const bPrompts = promptsOf(b.id).map((messages) => messages.map((message) => message.content).join("\n"));
  assert.ok(bPrompts.length >= 2);
  assert.ok(bPrompts.every((text) => text.includes("A night ferry crosses a black lake")), "B's prompts carry B's own words");

  const aStrings = [
    ...A_TREATMENT.split(/(?<=\.)\s+/),
    "Stone remembers every song",
    ...stringsOf(aNotes.content),
    ...stringsOf(aChosen.body.artifact.content.pitches.find((pitch) => pitch.letter === "C")),
  ].filter((text) => text.length >= 20 && !LIBRARY.has(text)); /* the library is the install's, listed to every project */
  for (const text of bPrompts) {
    for (const own of aStrings) assert.ok(!text.includes(own), `B's prompt carries A's "${own}"`);
    assert.ok(!text.includes(a.name), "B's prompt never names project A");
    assert.ok(!text.includes(VOICE), "no house persona");
    for (const direction of STORYBOARD_STYLE_DIRECTIONS) assert.ok(!text.includes(direction), "no house style direction");
  }
});

test("NO BLEED 1, every stage through the shots: no prompt names another piece, the house brand or style, or a library character outside the casting list", async () => {
  /* The artist's styles are offered to the pitches and to nothing else. */
  const planted = await styleStore.createStyle({ name: "Brinefold Etching", tags: ["salt-crust etching on slate"], styleTags: ["crazed white crust", "bitten line"] });
  const styleWords = (await styleStore.listStyles()).filter((entry) => entry.kind === "style").flatMap((entry) => [entry.name, entry.tags.join(", ")]);
  assert.ok(styleWords.includes("Brinefold Etching"));
  const b = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });
  const acceptRun = async (stage, key = "", extra = {}) => {
    const artifact = await runStage(b.id, stage, key);
    await routes.acceptPlanningStageArtifact(b.id, stage, { artifactId: artifact.id, ...extra });
    return artifact;
  };
  await acceptRun("song-notes");
  await acceptRun("look", "", { choice: "C" });
  await acceptRun("design-style");
  await acceptRun("design-presence");
  const places = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];
  for (const id of places) await acceptRun("design-place", id);
  planner.queue("design-props", propsAnswer(places));
  await acceptRun("design-props");
  await acceptRun("section-plan");
  await runStage(b.id, "shots", "0");

  const rows = cockpitDb().prepare("SELECT pass, prompt_json FROM room_passes WHERE project_id = ?").all(b.id)
    .map((row) => ({ pass: row.pass, text: JSON.parse(row.prompt_json).map((message) => message.content).join("\n") }));
  const passes = new Set(rows.map((row) => row.pass));
  for (const pass of ["song-notes", "pitches", "design-style", "design-presence", "design-place", "design-props", "section-plan", "shots"]) {
    assert.ok(passes.has(pass), `the ${pass} prompt was read`);
  }
  for (const row of rows) {
    /* The house brand, its flagship grammar, another piece's name, the owner's characters by name. */
    assert.doesNotMatch(row.text, /ZeroBandwidth|Neon Steelwave|Current Between Us|Yours to Give|Love Has a Shape|\bZero\b|\bBandwidth\b/, `the ${row.pass} prompt carries a house or other-piece name`);
    assert.ok(!row.text.includes(VOICE), "no house persona");
    for (const direction of STORYBOARD_STYLE_DIRECTIONS) assert.ok(!row.text.includes(direction), "no house style direction");
    /* Library names belong to the casting list (the look) alone. */
    if (row.pass !== "pitches") {
      for (const name of ["Moth Light", "Ansel"]) assert.ok(!row.text.includes(name), `the ${row.pass} prompt names the library's ${name}`);
      /* The style library reaches the look's pitches, as its digest, and no other pass. */
      for (const words of styleWords) assert.ok(!row.text.includes(words), `the ${row.pass} prompt carries the style library's "${words}"`);
    }
  }
  const pitches = rows.filter((row) => row.pass === "pitches").map((row) => row.text).join("\n");
  assert.match(pitches, new RegExp(`id ${planted.id} · Brinefold Etching · medium "salt-crust etching on slate" · surface "crazed white crust, bitten line"`), "the pitches are offered the artist's styles, word for word");
});

test("NO BLEED 3: another project's accepted words in an answer are a leak naming it, retaken, and the retake prompt carries neither its words nor its name", async () => {
  const a = await projectWith({ treatment: A_TREATMENT, lyric: "Stone remembers every song" });
  const notes = await runStage(a.id, "song-notes");
  await routes.acceptPlanningStageArtifact(a.id, "song-notes", { artifactId: notes.id });
  const look = await runStage(a.id, "look");
  await routes.acceptPlanningStageArtifact(a.id, "look", { artifactId: look.id, choice: "C" });

  const b = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });
  const bNotes = await runStage(b.id, "song-notes");
  await routes.acceptPlanningStageArtifact(b.id, "song-notes", { artifactId: bNotes.id });
  /* The same pitches again, then the same pitches with every sentence's words reversed: nothing of A's order left. */
  planner.queue("look", lookAnswer(), reversedLookAnswer());
  const bLook = await runStage(b.id, "look");
  assert.equal(bLook.metrics.attempts[0].retakeAsked, true, "the copied answer asked for a retake");
  assert.ok(!bLook.findings.some((finding) => finding.code === "LEAK-PROJECT"), "the retake cleared it");

  /* The first attempt's findings are in the room pass's record; the stored draft is the clean one. Recompute them to read the source. */
  const { leakFindings, leakIndex } = await import("@/lib/projects/planning/leak-check");
  const { otherProjectLeakSources } = await import("@/lib/projects/planning/leak-sources-server");
  const { lookProseFields, parseLookV1 } = await import("@/lib/projects/planning/look-types");
  const copied = parseLookV1(lookAnswer());
  const found = leakFindings(lookProseFields(copied.value), leakIndex(await otherProjectLeakSources(b.id)));
  assert.ok(found.length > 0);
  assert.ok(found.every((finding) => finding.code === "LEAK-PROJECT" && finding.severity === "gate"));
  assert.ok(found.some((finding) => finding.source.includes(a.name) && finding.source.includes("look (pitch C)")), "the finding names the other project and what it copied");

  const retakePrompt = promptsOf(b.id).map((messages) => messages[1].content).find((text) => text.includes("YOUR LAST ANSWER WAS REFUSED"));
  assert.ok(retakePrompt, "a retake prompt was sent");
  assert.match(retakePrompt, /repeats a run of words from another piece/);
  assert.ok(!retakePrompt.includes(a.name), "the retake never names the other project");
  for (const finding of found) assert.ok(!retakePrompt.includes(finding.match), `the retake never quotes "${finding.match}"`);

  /* A deleted project is no longer on the install, and no longer a source. */
  await store.deleteProject(a.id);
  assert.equal((await otherProjectLeakSources(b.id)).some((source) => source.label.includes(a.name)), false);
});

test("NO BLEED 3: a refused answer that repeats another project's words is never repaired, so no prompt of this project's, a repair's included, carries them", async () => {
  const a = await projectWith({ treatment: A_TREATMENT, lyric: "Stone remembers every song" });
  const aNotes = await runStage(a.id, "song-notes");
  await routes.acceptPlanningStageArtifact(a.id, "song-notes", { artifactId: aNotes.id });
  const aLook = await runStage(a.id, "look");
  const aChosen = await routes.acceptPlanningStageArtifact(a.id, "look", { artifactId: aLook.id, choice: "C" });

  const b = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });
  const bNotes = await runStage(b.id, "song-notes");
  await routes.acceptPlanningStageArtifact(b.id, "song-notes", { artifactId: bNotes.id });
  /*
   * A's accepted pitches AND a schema slip (review 2026-09-26): a repair would
   * show this answer back and ask for every other field kept word for word.
   * Then the copy again, now valid (gated, retaken), then a clean answer.
   */
  const copiedAndSlipped = lookAnswer();
  copiedAndSlipped.pitches[0].palette[3].name = "pearl white";
  planner.queue("look", copiedAndSlipped, lookAnswer(), reversedLookAnswer());
  const bLook = await runStage(b.id, "look");

  const rows = bLook.metrics.attempts.map((row) => [row.attempt, row.repair ?? null, row.outcome]);
  assert.deepEqual(rows, [[1, null, "invalid"], [2, null, "ok"], [3, null, "ok"]], "the leaking refusal was rewritten, never repaired");
  assert.match(bLook.metrics.attempts[0].error, /palette\[3\]\.name "pearl white"/);
  assert.ok(bLook.metrics.attempts[0].leaks > 0, "the row says the refused answer leaked");
  assert.equal(bLook.metrics.repairs, 0);
  assert.ok(!bLook.findings.some((finding) => finding.code === "LEAK-PROJECT"), "the stored draft is the clean one");

  const bPrompts = promptsOf(b.id).map((messages) => messages.map((message) => message.content).join("\n"));
  assert.ok(bPrompts.every((text) => !text.includes(REPAIR_HEADER)), "no answer of B's was shown back");
  const firstRetake = promptsOf(b.id).map((messages) => messages[1].content).find((text) => text.includes("YOUR LAST ANSWER WAS REFUSED"));
  assert.match(firstRetake, /The last answer could not be used: .*look\.pitches\[0\]\.palette\[3\]\.name "pearl white"/, "the whole new answer is told the refusal");
  const aStrings = stringsOf(aChosen.body.artifact.content.pitches.find((pitch) => pitch.letter === "C"))
    .filter((text) => text.length >= 20 && !LIBRARY.has(text)); /* the library is the install's, listed to every project */
  assert.ok(aStrings.includes(lookAnswer().pitches[2].idea), "A's accepted idea is one of the strings held");
  for (const text of bPrompts) {
    for (const own of aStrings) assert.ok(!text.includes(own), `a prompt of B's carries A's accepted "${own}"`);
    assert.ok(!text.includes(a.name), "no prompt of B's names project A");
  }
  await store.deleteProject(a.id);
});

test("NO BLEED 3: a refused page that repeats the prompt's example is never repaired either, though a page is checked only once merged", async () => {
  /* Long enough to be read in pages: a page's answer is parsed alone and checked only in the merge. */
  const paragraph = "The ferry leaves the pier at nine and the ferryman rows it out across the black lake, one oar and then the other, the lantern swinging on its hook above the bench while the far shore stays dark and the water folds back behind the stern in long slow ribbons that catch the light of the lantern and lose it again as the boat goes on through the cold night air toward the island where the old signal house stands with its shutters closed against the wind and its single chimney leaning over the roof like a man bent over a letter he cannot finish reading before the candle burns down.";
  const treatment = Array.from({ length: 80 }, (_, index) => `${index + 1}. ${paragraph}`).join("\n\n");
  const project = await projectWith({ treatment, lyric: "Row me past the quiet water" });
  /* The example's mood and a schema slip, on whichever sections page 1 asks for. */
  planner.queue("song-notes", notesAnswer(ALL_SECTIONS, {
    sectionMoods: [{ sectionIndex: 99, mood: "held breath before weather: one bowed note, a hiss on glass", evidence: "the measured layers" }],
  }));
  const before = planner.completionsFor("song-notes").length;
  const notes = await runStage(project.id, "song-notes");

  assert.ok(notes.metrics.pages > 1, "the notes were read in pages");
  const rows = notes.metrics.attempts.map((row) => [row.page, row.attempt, row.repair ?? null, row.outcome]);
  assert.deepEqual(rows.filter(([page]) => page === 0), [[0, 1, null, "invalid"], [0, 2, null, "ok"]], "the leaking page was rewritten, never repaired");
  assert.ok(rows.filter(([page]) => page > 0).every(([, attempt, repair, outcome]) => attempt === 1 && repair === null && outcome === "ok"));
  assert.ok(notes.metrics.attempts[0].leaks > 0);
  assert.equal(notes.metrics.repairs, 0);
  const calls = planner.completionsFor("song-notes").slice(before).map((entry) => entry.body.messages.find((message) => message.role === "user").content);
  assert.equal(calls.length, notes.metrics.pages + 1);
  assert.ok(calls.every((text) => !text.includes(REPAIR_HEADER)), "no page's answer was shown back");
  assert.ok(calls[1].includes("The last answer could not be used: "), "page 1's whole new answer is told the refusal");
});

test("NO BLEED 3: an answer repeating the prompt's example is a leak and is retaken", async () => {
  const project = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });
  const copied = notesAnswer(ALL_SECTIONS);
  copied.sectionMoods[0].mood = "held breath before weather: one bowed note, a hiss on glass";
  planner.queue("song-notes", copied);
  const notes = await runStage(project.id, "song-notes");
  assert.equal(notes.metrics.attempts.length, 2);
  assert.ok(!notes.findings.some((finding) => finding.code === "LEAK-EXEMPLAR"));
  const prompts = promptsOf(project.id).map((messages) => messages[1].content);
  assert.ok(prompts.some((text) => /repeats the prompt's example/.test(text)));
});

/* ------------------------------------------------------------------- 2 */

test("NO BLEED 2: every call is a fresh two-message request, and identical inputs in another project are a new answer, never a link", async () => {
  const c = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });
  const d = await projectWith({ treatment: B_TREATMENT, lyric: "Row me past the quiet water" });
  const refs = ["source.song:", "source.words:"];
  const cInputs = await planningInputShas(c, refs);
  const dInputs = await planningInputShas(d, refs);
  assert.equal(planningInputsSha(cInputs), planningInputsSha(dInputs), "the two projects' inputs are identical");

  const cNotes = await runStage(c.id, "song-notes");
  await routes.acceptPlanningStageArtifact(c.id, "song-notes", { artifactId: cNotes.id });
  const before = planner.completionsFor("song-notes").length;
  const dNotes = await runStage(d.id, "song-notes");
  assert.equal(planner.completionsFor("song-notes").length, before + 1, "D asked the planner itself");
  assert.notEqual(dNotes.id, cNotes.id);
  assert.equal(dNotes.projectId, d.id);
  assert.equal(dNotes.inputsSha, cNotes.inputsSha);

  for (const entry of planner.state.completions) {
    assert.deepEqual(entry.body.messages.map((message) => message.role), ["system", "user"], "a fresh request, no history, no carried conversation");
  }
});

/* ------------------------------------------------------------------- 4 */

test("NO BLEED 4: the phrase bank's wordings are mechanics only, with no content word beyond its slots", () => {
  const allowed = new Set([...PLANNING_VOCABULARY.mechanics.words, ...PLANNING_VOCABULARY.functionWords.words]);
  for (const wording of PHRASE_BANK) {
    const words = planningWords(wording.template.replace(/\{[A-Za-z]+\}/g, " "));
    const content = words.filter((word) => !allowed.has(word));
    assert.deepEqual(content, [], `${wording.id} carries "${content.join(", ")}", which is not mechanics`);
  }
  /* The break-test for this very check: a place noun in a wording is caught. */
  const planted = planningWords("{Subject} glows beside the payphone at the left third of the frame".replace(/\{[A-Za-z]+\}/g, " "));
  assert.deepEqual(planted.filter((word) => !allowed.has(word)), ["glows", "beside", "payphone"]);
});

/* ------------------------------------------------------------------- 5 */

const PLANNING_DIR = new URL("../lib/projects/planning/", import.meta.url);
function sourcesUnder(relative) {
  const dir = new URL(relative, PLANNING_DIR);
  return readdirSync(dir).filter((name) => name.endsWith(".ts")).map((name) => ({ name: `${relative}${name}`, text: readFileSync(new URL(name, dir), "utf8") }));
}

test("NO BLEED 1 and 5: no pass reads another project's store, a house default, a private folder, a scratch file or anything learned from earlier pieces", () => {
  const files = [
    ...sourcesUnder("stages/"),
    ...sourcesUnder("prompts/"),
    ...["stage-kit.ts", "sources.ts", "sources-server.ts", "look-types.ts", "song-notes-types.ts", "planning-findings.ts", "leak-check.ts"]
      .map((name) => ({ name, text: readFileSync(new URL(name, PLANNING_DIR), "utf8") })),
  ];
  assert.ok(files.length >= 16);
  /* Look reads the style digest; downstream Film stages pin it to verify their accepted look lineage. */
  for (const file of files) {
    if (file.name !== "sources-server.ts") assert.doesNotMatch(file.text, /style-store|listStyles|getStyle\(/, `${file.name} reads the style library other than through its digest`);
    const styleReaders = ["stages/look.ts", "stages/film-look.ts", "stages/shared.ts"];
    if (!styleReaders.includes(file.name)) {
      assert.doesNotMatch(file.text, /recordedStyles/, `${file.name} reads style content outside the look`);
    }
    const stylePins = [...styleReaders, "stages/film-design.ts", "sources.ts", "sources-server.ts"];
    if (!stylePins.includes(file.name)) {
      assert.doesNotMatch(file.text, /PLANNING_SOURCE_REFS\.styles/, `${file.name} declares an unrelated style input`);
    }
  }
  const forbidden = [
    [/@\/lib\/brain\/prompts/, "the chat brain's prompt module (the single VOICE persona, the house style directions)"],
    [/STORYBOARD_STYLE_DIRECTIONS|STYLE_CATALOG_DEFAULT_IDS|style-catalog/, "the house style defaults"],
    [/\bVOICE\b/, "the single persona"],
    [/sample-storypack|dont-done-yet/, "the owner's private bible"],
    [/scratchpad|\/tmp\//, "a scratch file"],
    [/node:fs|readFile|readdir/, "a file on disk"],
    [/one_shot_decisions|recordOneShotDecision|style-adopted|director_ledger|readLedger/, "decisions or anything learned from earlier pieces"],
    [/listProjects|getProject\(/, "another project's record (only leak-sources-server reads other projects, for the check)"],
  ];
  for (const file of files) {
    for (const [pattern, what] of forbidden) {
      if (file.name === "stages/design-style.ts" && String(pattern).includes("getProject")) continue; /* projection writes THIS project's board */
      assert.doesNotMatch(file.text, pattern, `${file.name} reaches ${what}`);
    }
  }
  /* The one module that reads other projects never feeds a prompt. */
  const leakServer = readFileSync(new URL("leak-sources-server.ts", PLANNING_DIR), "utf8");
  assert.doesNotMatch(leakServer, /prompts\/(song-notes|look|design)/);
});

test("the synthetic exemplar is fictional: none of its words name a library character, and its song is not this install's", () => {
  const text = exemplarTexts().join("\n");
  assert.doesNotMatch(text, /\b(Zero|Bandwidth|Love Has a Shape|Yours to Give)\b/i);
});

/* Four Seasons take 4, 2026-11-20: a reused library farmhouse failed LEAK-PROJECT three Fix rounds against take 3's panels. */
test("NO BLEED 3: a library place's own words are shared material, not another piece's, even where another piece quoted them", async () => {
  const { leakFindings, leakIndex } = await import("@/lib/projects/planning/leak-check");
  const { libraryWordTexts } = await import("@/lib/projects/planning/leak-sources-server");
  const { createLocation } = await import("@/lib/projects/location-store");
  await createLocation({ name: "Stone Farmhouse", description: "A weathered stone farmhouse with a heavy wooden door beneath climbing ivy and a slate roof." });
  const sources = [{ label: 'project "Take three" storyboard panels', kind: "project",
    texts: ["She stands before a weathered stone farmhouse with a heavy wooden door beneath climbing ivy, and the orchard burns copper in the dusk wind."] }];
  const quoting = [{ path: "place.paragraph", text: "Morning light finds a weathered stone farmhouse with a heavy wooden door beneath climbing ivy." }];
  assert.ok(leakFindings(quoting, leakIndex(sources)).length > 0, "measured without the library, the run reads as borrowed");
  const panels = leakIndex(sources, { own: await libraryWordTexts() });
  assert.deepEqual(leakFindings(quoting, panels), [], "the library's own words are this piece's to use");
  const borrowing = [{ path: "place.paragraph", text: "The orchard burns copper in the dusk wind." }];
  assert.equal(leakFindings(borrowing, panels)[0]?.code, "LEAK-PROJECT", "the other piece's own writing still leaks");
});

test("NO BLEED 3 through the stage kit: an answer in a library place's words is not retaken for leaking", async () => {
  const { createLocation } = await import("@/lib/projects/location-store");
  const { lookProseFields, parseLookV1 } = await import("@/lib/projects/planning/look-types");
  const a = await projectWith({ treatment: A_TREATMENT, lyric: "Lanterns hum along the quay" });
  const notes = await runStage(a.id, "song-notes");
  await routes.acceptPlanningStageArtifact(a.id, "song-notes", { artifactId: notes.id });
  const look = await runStage(a.id, "look");
  await routes.acceptPlanningStageArtifact(a.id, "look", { artifactId: look.id, choice: "C" });
  /* Every prose field of the look the planner will answer, held by the library: the shared words, quoted by A and by B. */
  for (const [index, field] of lookProseFields(parseLookV1(lookAnswer()).value).entries())
    if (field.text.trim()) await createLocation({ name: `Shared place ${index}`, description: field.text.slice(0, 1800) });
  const b = await projectWith({ treatment: B_TREATMENT, lyric: "Gulls circle the empty pier" });
  const bNotes = await runStage(b.id, "song-notes");
  await routes.acceptPlanningStageArtifact(b.id, "song-notes", { artifactId: bNotes.id });
  planner.queue("look", lookAnswer());
  const bLook = await runStage(b.id, "look");
  assert.ok(!bLook.findings.some((finding) => finding.code === "LEAK-PROJECT"), "the library's words are not a leak");
  assert.equal(bLook.metrics.attempts[0].retakeAsked, false, "and nothing was retaken for them");
});
