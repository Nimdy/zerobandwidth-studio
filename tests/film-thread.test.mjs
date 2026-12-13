/**
 * THE THREAD (Visualize v2, row 5): one frame of the film followed backwards
 * BY HASH, through a sandboxed film built from real receipts, real planning
 * rows and real files, plus the instrument's own selftest and the span
 * machinery The Unmade reuses.
 *
 * Held here:
 *   1. the selftest on its fixture chain: intact, every sha hop matches; one
 *      sha tampered breaks exactly the hops that compare it; a file that
 *      re-hashes to other bytes breaks its hop; a missing receipt is a missing
 *      hop, drawn; a word changed by one letter is not found;
 *   2. spans: exact, "same words, other case" (labelled), none; the most
 *      downstream record that holds a span's words (the nearest upstream) and
 *      the most upstream one it first appears in; this build's composer
 *      consulted only where no record holds a run, and only its string
 *      literals (a comment is not code writing a phrase); the longest shared
 *      phrase of the artist's words;
 *   3. the reader on a sandboxed film: clip -> still -> drawing -> panel ->
 *      plan row -> section plan -> place -> song notes -> the artist's words,
 *      every hop a sha match with the bytes re-hashed now, the words' first
 *      appearance found by exact phrase; what first appears in a record is
 *      quoted in the record's own letters and says how the thread's words
 *      match it (a first appearance matched only with case folded is labelled
 *      "caseless", never "exact"); the still retaken after the clip, so the
 *      shot's still is not the clip's start frame: the start frame's Run is
 *      found BY HASH among the project's Runs and said so, and ITS drawing is
 *      linked by its receipt input to the drawing Run's output (no direction
 *      is that still's), before the plan; a still file changed on disk breaks
 *      its hop; a panel whose words were composed from another plan row breaks
 *      the plan hop; an accepted direction whose image is not the Run's input
 *      breaks the input hop;
 *   4. a bridge: the end frame its graph loaded is the landing edit's output
 *      (sha match, the landing still re-hashed), and the landing edit's input
 *      is the clip's own opening still, drawn once; an end frame changed on
 *      disk breaks the landing hop, and so does a landing still changed on
 *      disk while the end frame still matches its receipt;
 *   5. the search by hash takes a Run only when its receipt row verifies
 *      against its own hash AND its output's sha256 is the sha: a row that
 *      fails its own hash, and a row holding the sha only outside sha256, are
 *      each passed over;
 *   6. the route answers GET only, refuses a missing shot and a bad t, and
 *      serves the selftest.
 *
 * Break-tested 2026-09-27, each mutation made, seen red and reverted (a
 * script applied each, ran this file, and restored the source byte for byte):
 *   - `filmCheckState` answering "equal" for any two recorded shas fails tests
 *     1, 4 and 5 (the tampered still, the changed file and the foreign panel
 *     all read as sha matches; the route's selftest answers 500);
 *   - `filmShaLink` ignoring `bytes` checks fails tests 1, 4 and 5 (a still
 *     file that re-hashes to other bytes reads as a match);
 *   - `findFilmPhrase` matching case-folded when asked for "exact" fails tests
 *     2 and 3 (a caseless run is labelled exact);
 *   - `stillEvidence` skipping the search by hash fails test 4 (the retaken
 *     still's hop reads broken instead of found by hash);
 *   - `filmCodeStringLiterals` keeping comments fails test 2;
 *   - `filmCodeStringLiterals` dropping the literals inside an interpolation
 *     (a landing's "stay exactly as they are", written in a ternary inside a
 *     template) fails test 2.
 *
 * And again after review (2026-09-27, each applied, run, seen red, restored
 * byte for byte by a script):
 *   - a first appearance quoted in the thread's letters instead of the
 *     record's, or a caseless one labelled "exact", fails test 3;
 *   - the direction check kept for a still whose images were read from its
 *     receipt (the retake), or the plan followed before the still's images,
 *     fails test 4; the input check's right side set to the receipt input
 *     (a tautology) fails test 4 (the direction naming another image);
 *   - the landing link's right side set to the end frame (a tautology), or
 *     the landing still's bytes check removed, fails test 5;
 *   - the search by hash taking a row without verifying it against its own
 *     hash, or without its payload's sha256 equal to the sha, fails test 6
 *     (each guard alone).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import sharp from "sharp";
import { mkProject, mkShot } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "film-thread-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");
process.env.COMFY_INPUT_DIR = path.join(tmp, "comfy-input");
for (const dir of [process.env.ZB_TEST_PROJECT_DATA_DIR, process.env.COMFY_OUTPUT_DIR, process.env.COMFY_INPUT_DIR]) await fs.mkdir(dir, { recursive: true });

const { cockpitDb } = await import("@/lib/server/sqlite");
const { GENERATION_RECEIPT_SCHEMA_VERSION } = await import("@/lib/receipts/types");
const { initializeGenerationReceipt, appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { planningTransaction, insertPlanningArtifactInTransaction } = await import("@/lib/projects/planning/artifact-store");
const { planningDigestSha, planningWordsDigest } = await import("@/lib/projects/planning/sources");
const model = await import("@/lib/film/thread-model");
const spans = await import("@/lib/film/thread-spans");
const { filmThreadView } = await import("@/lib/film/thread-view-server");

const EPOCH = "generation-receipt-v1:2026-07-13";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

after(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

test("the selftest: intact every sha hop matches, one tampered sha breaks exactly its hops, a changed file and a missing receipt are said", () => {
  const result = model.filmThreadSelftest();
  for (const check of result.checks) assert.ok(check.ok, `${check.name}: ${check.detail}`);
  assert.equal(result.ok, true);
  assert.ok(result.checks.length >= 8);
});

test("spans are found by exact phrase, labelled when only the case differs, and never by likeness", () => {
  const sources = [
    { id: "words", label: "the words", order: 0, texts: ["A hall where the lamps burn low."] },
    { id: "place", label: "the place", order: 5, texts: ["A long hall of grey stone, the lamps burn low along the walls."] },
    { id: "row", label: "the row", order: 8, texts: ["turns toward the window slowly", "the lamps burn low along the walls"] },
    { id: "code", label: "the composer", order: 99, fallback: true, texts: ["The view pushes slowly in toward ", "A long hall of grey"] },
  ];
  const text = "Turns toward the window slowly. A long hall of grey stone, the lamps burn low along the walls. The view pushes slowly in toward the door.";
  const out = spans.filmAttributeSpans(text, sources);
  assert.equal(out.map((span) => span.text).join(""), text, "the spans cover the text, in order");
  const [turn, hall, view, door] = out;
  assert.deepEqual([turn.match, turn.from], ["caseless", "row"], "a capitalised sentence start is the same words, other case: labelled as such");
  assert.deepEqual([hall.match, hall.from, hall.origin], ["exact", "place", "place"], "the place holds the whole run; the code's shorter literal is never consulted where a record holds it");
  assert.deepEqual([view.match, view.from], ["exact", "code"], "the composer is consulted where no record holds the run");
  assert.deepEqual([door.match, door.from], ["none", null], "two words are not a finding");
  const lamps = spans.filmAttributeSpans("the lamps burn low along the walls", sources)[0];
  assert.deepEqual([lamps.from, lamps.origin, lamps.sources], ["row", "place", ["place", "row"]], "copied from the row, first appearing in the place");
  assert.equal(spans.filmAttributeSpans("the lamps burn lower along the walls", sources)[0].sources.includes("place") && spans.filmAttributeSpans("the lamps burn lower along the walls", sources)[0].text.includes("lower"), false, "one letter more is not the same phrase");
  assert.equal(spans.findFilmPhrase("stone benches", "stone bench"), -1, "a word is matched whole");
  assert.equal(spans.findFilmPhrase("The Lamps", "the lamps"), -1, "exact is exact");
  assert.equal(spans.findFilmPhrase("The Lamps", "the lamps", "caseless"), 0);

  const literals = spans.filmCodeStringLiterals([
    '// "a comment phrase that must not count"',
    'const a = "The figure fills the frame from the waist up, the face large enough to " +',
    '  "read clearly."; /* "nor this one here" */',
    "const b = `A thin edge of light runs along ${poss} outline, the place behind ${obj} in clear view.`;",
    'const c = { template: "in three-quarter view facing the {side} of the frame" };',
    'const d = `${change} ${joined} ${plural ? "stay exactly as they are" : "stays exactly as it is"}.`;',
  ].join("\n"));
  assert.deepEqual(literals, [
    "The figure fills the frame from the waist up, the face large enough to read clearly.",
    "A thin edge of light runs along ", " outline, the place behind ", " in clear view.",
    "in three-quarter view facing the ", " of the frame",
    "stay exactly as they are", "stays exactly as it is",
  ], "literals joined by +, split at interpolations and placeholders, the literals inside an interpolation read too, comments left out");

  const shared = spans.filmLongestSharedPhrase(["nothing here", "the lamps burn low over the benches"], "Chapter one. A hall where the lamps burn low.");
  assert.deepEqual([shared.phrase, shared.how, shared.textIndex], ["the lamps burn low", "exact", 1]);
  assert.equal(spans.filmLongestSharedPhrase(["of the hall"], "Out of the hall."), null, "three words of twelve characters or more, or nothing");
});

/* ------------------------------------------------------------ the film -- */

async function png(file, colour) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await sharp({ create: { width: 64, height: 36, channels: 3, background: colour } }).png().toFile(file);
  const bytes = await fs.readFile(file);
  return { sha256: sha(bytes), byteLength: bytes.length };
}

function insertRun(id, projectId, shotId, stage) {
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at, finished_at)
     VALUES (?, 'render-stage', 'gpu', 'succeeded', ?, ?, ?, '{}', '{}', ?, ?, ?)`,
  ).run(id, projectId, shotId, stage, now, now, now);
  initializeGenerationReceipt({ runId: id, evidenceEpoch: EPOCH });
}

function receipt(runId, { packageId, words, wordsNode = "7", inputs = [], output, intent = null, referenceImage = null, graph: given = null }) {
  const append = (eventKey, link, payload) => appendGenerationReceiptEvidence({ runId, evidenceEpoch: EPOCH, eventKey, link, state: "present", payload });
  const graph = given ?? { [wordsNode]: { class_type: "CLIPTextEncode", inputs: { text: words } } };
  const slots = [{ name: "prompt", path: [wordsNode, "inputs", "text"], expected: words }];
  if (referenceImage) {
    graph["1000"] = { class_type: "LoadImage", inputs: { image: referenceImage } };
    slots.push({ name: "referenceImage", path: ["1000", "inputs", "image"], expected: referenceImage });
  }
  if (intent) append("intent:recorded", "intent", intent);
  append("workflow-package:prepared", "workflow-package", { contractVersion: 1, packageId, revisionId: `${packageId}@sha256:${"e".repeat(64)}`, rawSourceSha256: "e".repeat(64), sourceGraphSha256: "f".repeat(64) });
  append("declared-bindings:prepared", "declared-bindings", { contractVersion: 1, slots });
  inputs.forEach((input, index) => append(`input-artifact:prepared:${index}`, "input-artifact", { contractVersion: 1, artifactId: `sha256:${input.sha256}`, sha256: input.sha256, byteLength: input.byteLength, mediaKind: "image", locator: input.locator }));
  append("executed-graph:terminal", "executed-graph", { contractVersion: 1, graph, graphSha256: stableJsonSha256(graph) });
  append("output-artifact:terminal", "output-artifact", { contractVersion: 1, artifactId: `sha256:${output.sha256}`, sha256: output.sha256, byteLength: output.byteLength, mediaKind: output.mediaKind ?? "image", locator: output.locator });
}

function plan(projectId, kind, key, content, inputs) {
  return planningTransaction(() => insertPlanningArtifactInTransaction({ projectId, kind, key, schemaVersion: 1, passVersion: `${kind}@test`, inputs, content, origin: "brain" }, "accepted", { decidedBy: "artist" }));
}

const WORDS = {
  treatment: "## The piece\n\nA hall where the lamps burn low and nobody speaks.\n\nThe song is about staying.",
  brief: "Stay.",
  place: "A long hall of grey stone, iron lamps hanging from the beams.",
  row: "The lamps burn low over the empty benches, the doors shut.",
  section: "The hall holds its breath before the doors open.",
};

/**
 * A one-shot film made the way the product makes it: a drawing Run, a still
 * Run given the drawing, a clip Run given the still (frozen into the input
 * tree), a board panel naming its plan row, and the plan chain above it.
 */
async function makeFilm(projectId, { retake = false, foreignPanel = false, directionSha = null } = {}) {
  const out = process.env.COMFY_OUTPUT_DIR;
  const input = process.env.COMFY_INPUT_DIR;
  const shotId = `${projectId}-shot`;
  const drawingRef = { filename: "panel_00001_.png", subfolder: `storyboard/${projectId}`, type: "output" };
  const drawing = { ...(await png(path.join(out, drawingRef.subfolder, drawingRef.filename), { r: 90, g: 90, b: 90 })), locator: drawingRef };
  const stillRef = { filename: "still_00001_.png", subfolder: `keyframe/projects/${projectId}/shots/${shotId}/runs`, type: "output" };
  const still = { ...(await png(path.join(out, stillRef.subfolder, stillRef.filename), { r: 200, g: 120, b: 40 })), locator: stillRef };
  const frozenName = `ltx_reference_${projectId}-clip.png`;
  await fs.copyFile(path.join(out, stillRef.subfolder, stillRef.filename), path.join(input, frozenName));
  const clipRef = { filename: "shot_ltx_reference_00001_.mp4", subfolder: `video/${projectId}`, type: "output" };
  await fs.mkdir(path.join(out, clipRef.subfolder), { recursive: true });
  const clipBytes = Buffer.from(`clip bytes of ${projectId}`);
  await fs.writeFile(path.join(out, clipRef.subfolder, clipRef.filename), clipBytes);

  const project0 = mkProject([], { id: projectId, slug: projectId });
  const wordsSha = planningDigestSha(planningWordsDigest({ treatment: WORDS.treatment, brief: WORDS.brief }));
  const notes = plan(projectId, "song.notes", "", { quotes: ["nobody speaks"] }, { "source.words:": wordsSha });
  const place = plan(projectId, "design.place", "the-hall", { name: "The hall", paragraph: WORDS.place }, { "song.notes:": notes.contentSha });
  const sections = plan(projectId, "plan.sections", "", { sections: [{ sectionIndex: 0, name: "Intro", intent: WORDS.section, setPiece: null }] }, { "design.place:the-hall": place.contentSha, "song.notes:": notes.contentSha });
  const sketchWords = `${WORDS.row} ${WORDS.place}`;
  const stillWords = `${WORDS.row} ${WORDS.place} gouache on toned paper.`;
  const motionWords = "The lamps flicker. The view pushes slowly in toward the doors.";
  const row = plan(projectId, "plan.shots", "0", { sectionIndex: 0, composed: [{ slot: 0, sketchPrompt: sketchWords, stillPrompt: stillWords, motionPrompt: motionWords }], shots: [{ slot: 0, words: WORDS.row, placeId: "the-hall" }] }, { "plan.sections:": sections.contentSha, "design.place:the-hall": place.contentSha, "song.notes:": notes.contentSha });
  const otherRow = foreignPanel ? plan(projectId, "plan.shots", "1", { sectionIndex: 0, composed: [{ slot: 0, sketchPrompt: "Some other words entirely for another shot.", stillPrompt: "x", motionPrompt: "y" }], shots: [] }, { "plan.sections:": sections.contentSha }) : null;

  insertRun(`${projectId}-sketch`, projectId, null, null);
  receipt(`${projectId}-sketch`, { packageId: "z-image-turbo", words: sketchWords, output: drawing });
  insertRun(`${projectId}-still`, projectId, shotId, "keyframe");
  receipt(`${projectId}-still`, { packageId: "flux2-klein", words: stillWords, inputs: [{ ...drawing, locator: { filename: "source-image-0.png", subfolder: `zerobandwidth-runs/${projectId}-still`, type: "input" } }], output: still, intent: { contractVersion: 1, rawIntent: { exactInstructionSha256: sha(stillWords) } } });
  insertRun(`${projectId}-clip`, projectId, shotId, "clip");
  receipt(`${projectId}-clip`, { packageId: "ltx25-i2v-two-stage-crf12", words: motionWords, wordsNode: "1007", referenceImage: frozenName, inputs: [{ ...still, locator: { filename: frozenName, subfolder: "", type: "input" } }], output: { sha256: sha(clipBytes), byteLength: clipBytes.length, mediaKind: "video", locator: clipRef }, intent: { contractVersion: 1, runEvidence: { promptAuthorship: { currentPromptSha256: sha(motionWords) } } } });

  let keyframeRunId = `${projectId}-still`;
  let keyframeRef = stillRef;
  if (retake) {
    /* The still was retaken after the clip rendered: the shot now names a new still the clip never saw. */
    const retakeRef = { filename: "still_00002_.png", subfolder: stillRef.subfolder, type: "output" };
    const retaken = { ...(await png(path.join(out, retakeRef.subfolder, retakeRef.filename), { r: 10, g: 200, b: 60 })), locator: retakeRef };
    insertRun(`${projectId}-retake`, projectId, shotId, "keyframe");
    receipt(`${projectId}-retake`, { packageId: "flux2-klein", words: stillWords, inputs: [{ ...drawing, locator: { filename: "source-image-0.png", subfolder: `zerobandwidth-runs/${projectId}-retake`, type: "input" } }], output: retaken, intent: { contractVersion: 1, rawIntent: { exactInstructionSha256: sha(stillWords) } } });
    keyframeRunId = `${projectId}-retake`;
    keyframeRef = retakeRef;
  }

  const panel = {
    id: `${projectId}-panel`, order: 0, sceneNumber: 1, beat: "The hall", sketchPrompt: sketchWords, seed: 1, camera: "static",
    plan: { artifactId: (otherRow ?? row).id, slot: 0, composedSha256: sha(sketchWords), placeId: "the-hall" },
    art: { ref: drawingRef, width: 64, height: 36, runId: `${projectId}-sketch`, sourceSha256: "a".repeat(64), settledAt: "2026-09-27T00:00:00Z" },
    createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z",
  };
  const shot = mkShot({ id: shotId, index: 0, label: "The hall", durationSeconds: 2, fps: 24 });
  Object.assign(shot, {
    clip: clipRef, clipRunId: `${projectId}-clip`, keyframe: keyframeRef, keyframeRunId, audioStart: 0, audioEnd: 2, motionPrompt: motionWords, storyboardPanelId: panel.id,
    stillDirection: { version: 1, exactInstruction: stillWords, inputs: [{ role: "composition", origin: { kind: "drawing", panelId: panel.id, runId: `${projectId}-sketch` }, ref: drawingRef, sha256: directionSha ?? drawing.sha256, byteLength: drawing.byteLength }], treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "", revision: "r", acceptedAt: "2026-09-27T00:00:00Z" },
  });
  const project = { ...project0, shots: [shot], treatment: WORDS.treatment, brief: WORDS.brief, storyboardBoard: { version: 1, id: "board", title: "Board", panels: [panel], createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z" } };
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const existing = existsSync(dbFile) ? JSON.parse(await fs.readFile(dbFile, "utf8")) : { projects: [], __itemsMigrated: true };
  existing.projects = [...existing.projects.filter((candidate) => candidate.id !== projectId), project];
  await fs.writeFile(dbFile, JSON.stringify(existing));
  return { project, shotId, still, stillFile: path.join(out, stillRef.subfolder, stillRef.filename) };
}

const node = (view, id) => view.nodes.find((entry) => entry.id === id);

test("the reader follows a film by hash from the clip to the artist's words, re-hashing every file it names", async () => {
  const { project, shotId } = await makeFilm("thread-chain");
  const view = await filmThreadView(project.id, shotId, 0.5);
  assert.ok(!("error" in view), JSON.stringify(view));
  const states = Object.fromEntries(view.nodes.map((entry) => [entry.id, `${entry.link.state}:${entry.link.label}`]));
  assert.deepEqual(states, {
    frame: "named:named by record",
    clip: "verified:sha match",
    "clip:words": "verified:sha match",
    still: "verified:sha match",
    "still:words": "verified:sha match",
    "still:in0": "verified:sha match",
    "still:in0:words": "verified:sha match",
    "plan-row": "verified:sha match",
    section: "verified:sha match",
    "plan:design.place:the-hall": "verified:sha match",
    "plan:song.notes:": "verified:sha match",
    words: "verified:sha match",
    origin: "verified:exact phrase",
  });
  assert.deepEqual(view.nodes.map((entry) => entry.id), Object.keys(states), "depth first, each hop under the one it hangs from");
  const clip = node(view, "clip");
  assert.match(clip.link.claim, /the shot's clip file is the bytes the Run's receipt names/);
  assert.equal(clip.link.checks[0].right.from, "the shot's clip file, re-hashed now");
  const still = node(view, "still");
  assert.ok(still.link.checks.some((check) => check.role === "bytes" && check.state === "equal"), "the still on this host re-hashed to its receipt");
  assert.equal(still.media.width, 64, "the thumbnail at the picture's own shape");
  assert.equal(still.media.height, 36);
  assert.match(still.media.url, /^\/api\/comfy\/view\?.*w=320/);

  const words = node(view, "still:words").text;
  const place = words.spans.find((span) => span.text.includes("A long hall of grey stone"));
  assert.deepEqual([place.match, place.from], ["exact", "plan:design.place:the-hall"]);
  const row = words.spans.find((span) => span.text.startsWith("The lamps burn low"));
  assert.deepEqual([row.from, row.origin], ["plan:plan.shots:0", "plan:plan.shots:0"], "the row's whole sentence was copied from the row and appears nowhere upstream of it");
  const inherited = node(view, "plan-row").text.spans.find((span) => span.text.startsWith("The lamps burn low"));
  assert.deepEqual([inherited.match, inherited.from, inherited.text.trim()], ["caseless", "words:treatment:2", "The lamps burn low"], "inside the row, four of its words first appear in the artist's treatment, the case of one letter changed, and say so");
  assert.ok(node(view, "plan-row").link.checks.some((check) => check.role === "note" && check.what.includes("still was bound with the plan row's composed still words") && check.state === "equal"));
  const origin = node(view, "origin");
  assert.equal(origin.link.phrase, "lamps burn low", "the longest EXACT phrase the thread shares with the words (the four-word run differs in the case of one letter, so the exact three words are shown)");
  assert.match(origin.title, /your treatment, paragraph 2/);
  assert.match(origin.text.text, /nobody speaks/);
  assert.deepEqual(node(view, "words").firsts, [{ text: "the lamps burn low", match: "caseless" }], "what first appears in the artist's words is quoted as the words hold it (lower case), and says the thread matches it only with case folded");
  assert.ok(node(view, "plan-row").firsts.some((first) => first.text === "The lamps burn low over the empty benches, the doors shut" && first.match === "exact"), "a run the thread holds verbatim is an exact first appearance");
  assert.equal(view.counts.broken, 0);
  assert.equal(view.counts.missing, 0);
});

test("a retaken still is found by hash, a file changed on disk breaks its hop, a panel composed from another row breaks the plan hop", async () => {
  const retaken = await makeFilm("thread-retake", { retake: true });
  const view = await filmThreadView(retaken.project.id, retaken.shotId, null);
  const still = node(view, "still");
  assert.equal(still.link.state, "verified", still.link.claim);
  assert.ok(still.facts.some((fact) => fact.label === "found by hash" && /names Run thread-retake-retake; the clip consumed Run thread-retake-still/.test(fact.value)), JSON.stringify(still.facts));
  assert.equal(still.facts.find((fact) => fact.label === "Run").value, "thread-retake-still", "the still on the thread is the one whose bytes the clip consumed");
  /* Its drawing: no direction is that still's (the shot's is the retake's), so its receipt input is linked to the drawing Run's output, by sha. */
  const drawing = node(view, "still:in0");
  assert.equal(drawing.link.state, "verified", drawing.link.claim);
  assert.equal(drawing.link.label, "sha match");
  assert.deepEqual(drawing.link.checks.map((check) => [check.role, check.state, check.left.from, check.right.from]), [
    ["link", "equal", "the Run's receipt input", "the producing Run's receipt output"],
    ["bytes", "equal", "the receipt's output", "the file on this host, re-hashed now"],
  ], "no direction check: the shot's direction is not this still's");
  assert.equal(drawing.facts.find((fact) => fact.label === "Run").value, "thread-retake-sketch");
  assert.match(drawing.facts.find((fact) => fact.label === "read from").value, /receipt input 0 \(by sha\); no accepted still direction is this still's/);
  assert.match(still.facts.find((fact) => fact.label === "its images").value, /the shot's accepted still direction belongs to Run thread-retake-retake, the still the shot names now/);
  const order = view.nodes.map((entry) => entry.id);
  assert.ok(order.indexOf("still:in0") < order.indexOf("plan-row") && order.indexOf("still:in0") < order.indexOf("origin"), `the still's images come before the plan it hangs from: ${order.join(" ")}`);
  assert.equal(node(view, "plan-row").parent, "still:words");

  const changed = await makeFilm("thread-changed");
  await fs.appendFile(changed.stillFile, Buffer.from("not the receipt's bytes"));
  const broken = await filmThreadView(changed.project.id, changed.shotId, null);
  const hop = node(broken, "still");
  assert.equal(hop.link.state, "broken");
  assert.match(hop.link.claim, /^Broken: the still on this host/);
  assert.equal(node(broken, "clip").link.state, "verified", "the other hops stand");

  const foreign = await makeFilm("thread-foreign", { foreignPanel: true });
  const planHop = node(await filmThreadView(foreign.project.id, foreign.shotId, null), "plan-row");
  assert.equal(planHop.link.state, "broken", "the panel's composed sha is not the sha of the row it names");
  assert.match(planHop.link.claim, /the panel's composed sha is the sha of the plan row's words/);

  /* The accepted direction names an image the Run was not given: the input hop is broken, though the drawing Run's output is the receipt's input. */
  const mismatch = await makeFilm("thread-direction", { directionSha: "b".repeat(64) });
  const input = node(await filmThreadView(mismatch.project.id, mismatch.shotId, null), "still:in0");
  assert.equal(input.link.state, "broken", input.link.claim);
  assert.match(input.link.claim, /^Broken: the Run's input 0 is the image its direction bound: the Run's receipt input is [0-9a-f]{12}, the accepted still direction is bbbbbbbbbbbb/);
  assert.deepEqual(input.link.checks.map((check) => check.state), ["differs", "equal", "equal"], "the direction differs; the drawing Run's output and its file agree");
});

/* ----------------------------------------------------------- a bridge -- */

/** A bridge graph with the house template's topology (tests/film-arrival.test.mjs): the opening at latent 0, the landing at -1. */
function bridgeGraph({ start, end, words }) {
  const images = { "num_images": "2", "num_images.image_1": ["1018", 0], "num_images.image_2": ["1218", 0], "num_images.index_1": 0, "num_images.index_2": -1, "num_images.strength_1": 0.8, "num_images.strength_2": 0.8 };
  return {
    "1000": { class_type: "LoadImage", inputs: { image: start } },
    "1200": { class_type: "LoadImage", inputs: { image: end } },
    "1018": { class_type: "LTXVPreprocess", inputs: { image: ["1000", 0], img_compression: 18 } },
    "1218": { class_type: "LTXVPreprocess", inputs: { image: ["1200", 0], img_compression: 18 } },
    "1007": { class_type: "CLIPTextEncode", inputs: { text: words } },
    "1016": { class_type: "EmptyLTXVLatentVideo", inputs: { width: 256, height: 160, length: 57, batch_size: 1 } },
    "1017": { class_type: "LTXVImgToVideoInplaceKJ", inputs: { latent: ["1016", 0], ...images } },
    "1025": { class_type: "RandomNoise", inputs: { noise_seed: 7 } },
    "1027": { class_type: "ManualSigmas", inputs: { sigmas: "1.0, 0.5, 0.0" } },
    "1022": { class_type: "CFGGuider", inputs: { cfg: 1, positive: ["1007", 0], negative: ["1007", 0] } },
    "1024": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler_ancestral" } },
    "1023": { class_type: "SamplerCustomAdvanced", inputs: { guider: ["1022", 0], latent_image: ["1017", 0], noise: ["1025", 0], sampler: ["1024", 0], sigmas: ["1027", 0] } },
    "1030": { class_type: "VAEDecodeTiled", inputs: { samples: ["1023", 0] } },
    "1029": { class_type: "CreateVideo", inputs: { images: ["1030", 0], fps: 24 } },
    "1001": { class_type: "SaveVideo", inputs: { video: ["1029", 0], filename_prefix: "video/bridge" } },
  };
}

/**
 * Two shots, the first a bridge onto the second the way the product makes
 * one: the opening still, a landing still EDITED from it (its accepted
 * direction binds the opening still), the landing still frozen into the input
 * tree as the bridge's end frame, the opening as its start frame.
 */
async function makeBridgeFilm(projectId, { endChanged = false, landingChanged = false } = {}) {
  const out = process.env.COMFY_OUTPUT_DIR;
  const input = process.env.COMFY_INPUT_DIR;
  const openingShot = `${projectId}-a`;
  const landingShot = `${projectId}-b`;
  const openingRef = { filename: "still_00001_.png", subfolder: `keyframe/projects/${projectId}/shots/${openingShot}/runs`, type: "output" };
  const opening = { ...(await png(path.join(out, openingRef.subfolder, openingRef.filename), { r: 30, g: 60, b: 200 })), locator: openingRef };
  const landingRef = { filename: "still_00001_.png", subfolder: `keyframe/projects/${projectId}/shots/${landingShot}/runs`, type: "output" };
  const landingFile = path.join(out, landingRef.subfolder, landingRef.filename);
  const landing = { ...(await png(landingFile, { r: 240, g: 200, b: 60 })), locator: landingRef };
  const clipRun = `${projectId}-bridge`;
  const startName = `ltx_reference_${clipRun}.png`;
  const endName = `ltx_reference_end_${clipRun}.png`;
  await fs.copyFile(path.join(out, openingRef.subfolder, openingRef.filename), path.join(input, startName));
  await fs.copyFile(landingFile, path.join(input, endName));
  const clipRef = { filename: "bridge_ltx_reference_00001_.mp4", subfolder: `video/${projectId}`, type: "output" };
  await fs.mkdir(path.join(out, clipRef.subfolder), { recursive: true });
  const clipBytes = Buffer.from(`bridge bytes of ${projectId}`);
  await fs.writeFile(path.join(out, clipRef.subfolder, clipRef.filename), clipBytes);

  const openingWords = "A long hall of grey stone at dusk, every lamp unlit.";
  const landingWords = "The same long hall of grey stone, every lamp now burning.";
  const motionWords = "The lamps catch one by one along the hall.";
  insertRun(`${projectId}-opening`, projectId, openingShot, "keyframe");
  receipt(`${projectId}-opening`, { packageId: "flux2-klein", words: openingWords, output: opening, intent: { contractVersion: 1, rawIntent: { exactInstructionSha256: sha(openingWords) } } });
  insertRun(`${projectId}-landing`, projectId, landingShot, "keyframe");
  receipt(`${projectId}-landing`, { packageId: "flux2-klein", words: landingWords, inputs: [{ ...opening, locator: { filename: "source-image-0.png", subfolder: `zerobandwidth-runs/${projectId}-landing`, type: "input" } }], output: landing, intent: { contractVersion: 1, rawIntent: { exactInstructionSha256: sha(landingWords) } } });
  insertRun(clipRun, projectId, openingShot, "clip");
  receipt(clipRun, {
    packageId: "ltx25-i2v-bridge-crf12", words: motionWords, wordsNode: "1007", graph: bridgeGraph({ start: startName, end: endName, words: motionWords }),
    inputs: [{ ...opening, locator: { filename: startName, subfolder: "", type: "input" } }, { ...landing, locator: { filename: endName, subfolder: "", type: "input" } }],
    output: { sha256: sha(clipBytes), byteLength: clipBytes.length, mediaKind: "video", locator: clipRef },
    intent: { contractVersion: 1, runEvidence: { promptAuthorship: { currentPromptSha256: sha(motionWords) } } },
  });
  if (endChanged) await fs.appendFile(path.join(input, endName), Buffer.from("not the landing still's bytes"));
  if (landingChanged) await fs.appendFile(landingFile, Buffer.from("not the receipt's bytes"));

  const a = Object.assign(mkShot({ id: openingShot, index: 0, label: "Unlit", durationSeconds: 2, fps: 24 }), {
    clip: clipRef, clipRunId: clipRun, keyframe: openingRef, keyframeRunId: `${projectId}-opening`, audioStart: 0, audioEnd: 2, motionPrompt: motionWords, ltxPackageId: "ltx25-i2v-bridge",
  });
  const b = Object.assign(mkShot({ id: landingShot, index: 1, label: "Lit", durationSeconds: 2, fps: 24 }), {
    keyframe: landingRef, keyframeRunId: `${projectId}-landing`, audioStart: 2, audioEnd: 4,
    stillDirection: { version: 1, exactInstruction: landingWords, inputs: [{ role: "composition", origin: { kind: "landing", shotId: openingShot, runId: `${projectId}-opening` }, ref: openingRef, sha256: opening.sha256, byteLength: opening.byteLength }], treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "", revision: "r", acceptedAt: "2026-09-27T00:00:00Z" },
  });
  const project = { ...mkProject([], { id: projectId, slug: projectId }), shots: [a, b] };
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const existing = existsSync(dbFile) ? JSON.parse(await fs.readFile(dbFile, "utf8")) : { projects: [], __itemsMigrated: true };
  existing.projects = [...existing.projects.filter((candidate) => candidate.id !== projectId), project];
  await fs.writeFile(dbFile, JSON.stringify(existing));
  return { project, shotId: openingShot };
}

test("a bridge: the end frame its graph loaded is the landing edit's output, the edit's input is the clip's own opening; a changed end frame or landing still breaks the landing hop", async () => {
  const film = await makeBridgeFilm("thread-bridge");
  const view = await filmThreadView(film.project.id, film.shotId, 0.5);
  assert.ok(!("error" in view), JSON.stringify(view));
  const clip = node(view, "clip");
  assert.equal(clip.title, "The clip (a bridge)");
  const landing = node(view, "landing");
  assert.equal(landing.kind, "landing");
  assert.equal(landing.link.state, "verified", landing.link.claim);
  assert.deepEqual(landing.link.checks.map((check) => [check.role, check.state, check.left.from, check.right.from]), [
    ["link", "equal", "the end frame the executed graph loaded, re-hashed now", "the landing still Run's receipt output"],
    ["bytes", "equal", "the receipt's output", "the file on this host, re-hashed now"],
  ]);
  assert.equal(landing.facts.find((fact) => fact.label === "Run").value, "thread-bridge-landing");
  const source = node(view, "landing:in0");
  assert.equal(source.link.state, "verified", source.link.claim);
  assert.equal(source.detail, "The same bytes as the still on this thread where its own making is followed.", "the opening still is drawn once, where the clip's start frame is followed");
  assert.deepEqual(source.link.checks.map((check) => [check.role, check.state]), [["link", "equal"], ["link", "equal"]], "the edit's direction and its receipt input agree, and they are the opening still Run's output");
  assert.match(source.link.claim, /and the output of shot 1's Run thread-b/, "the opening still's Run, named with its shot");
  assert.equal(node(view, "landing:in0:words"), undefined, "the opening still's words are followed under the still, not again here");
  const still = node(view, "still");
  assert.equal(still.link.state, "verified", still.link.claim);
  assert.match(still.link.checks[0].left.from, /start frame \(by link\)/);
  assert.equal(still.facts.find((fact) => fact.label === "Run").value, "thread-bridge-opening");
  const order = view.nodes.map((entry) => entry.id);
  assert.ok(order.indexOf("landing") < order.indexOf("still"));

  const moved = await makeBridgeFilm("thread-bridge-end", { endChanged: true });
  const endHop = node(await filmThreadView(moved.project.id, moved.shotId, null), "landing");
  assert.equal(endHop.link.state, "broken", "the end frame on disk is no longer the landing still's output");
  assert.match(endHop.link.claim, /^Broken: the end frame the executed graph loaded is the landing still's output/);

  const redrawn = await makeBridgeFilm("thread-bridge-landing", { landingChanged: true });
  const redrawnHop = node(await filmThreadView(redrawn.project.id, redrawn.shotId, null), "landing");
  assert.equal(redrawnHop.link.state, "broken", "the end frame matches the receipt, and the landing still's file does not");
  assert.match(redrawnHop.link.claim, /^Broken: the landing still on this host/);
  assert.deepEqual(redrawnHop.link.checks.map((check) => check.state), ["equal", "differs"]);
});

/* --------------------------------------------------- the search by hash -- */

test("the search by hash takes a Run only when its receipt row verifies and its output sha256 IS the sha", async () => {
  const film = await makeFilm("thread-decoy", { retake: true });
  const wanted = film.still.sha256;
  /* Written after the real still, so a newest-first search meets them first. */
  insertRun("thread-decoy-forged", "thread-decoy", null, "keyframe");
  const forged = { contractVersion: 1, artifactId: `sha256:${wanted}`, sha256: wanted, byteLength: film.still.byteLength, mediaKind: "image", locator: { filename: "forged_00001_.png", subfolder: "decoy", type: "output" } };
  cockpitDb().prepare(
    `INSERT INTO generation_receipt_events (schema_version, event_id, event_key, run_id, evidence_epoch, link, state, payload_sha256, payload_json, recorded_at)
     VALUES (?, ?, 'output-artifact:terminal', ?, ?, 'output-artifact', 'present', ?, ?, ?)`,
  ).run(GENERATION_RECEIPT_SCHEMA_VERSION, sha("thread-decoy-forged:output"), "thread-decoy-forged", EPOCH, "0".repeat(64), JSON.stringify(forged), new Date().toISOString());
  insertRun("thread-decoy-named", "thread-decoy", null, "keyframe");
  const other = Buffer.from("other bytes entirely");
  receipt("thread-decoy-named", { packageId: "flux2-klein", words: "Some other still.", output: { sha256: sha(other), byteLength: other.length, locator: { filename: `${wanted}.png`, subfolder: "decoy", type: "output" } } });

  const view = await filmThreadView(film.project.id, film.shotId, null);
  const still = node(view, "still");
  assert.equal(still.facts.find((fact) => fact.label === "Run").value, "thread-decoy-still", "neither the row that fails its own hash nor the payload holding the sha in its locator is taken");
  assert.equal(still.link.state, "verified", still.link.claim);
  assert.ok(still.facts.some((fact) => fact.label === "found by hash"));
});

test("the route answers GET only, refuses a missing shot and a bad t, and serves its selftest", async () => {
  const { project, shotId } = await makeFilm("thread-route");
  const { NextRequest } = await import("next/server.js");
  const route = await import("@/app/api/projects/[projectId]/film/thread/route");
  assert.deepEqual(Object.keys(route).filter((key) => /^[A-Z]+$/.test(key)), ["GET"], "the thread route answers GET only");
  const get = (query) => route.GET(new NextRequest(`http://cockpit.test/api/projects/${project.id}/film/thread?${new URLSearchParams(query)}`), { params: Promise.resolve({ projectId: project.id }) });
  const ok = await get({ shot: shotId, t: "0.5" });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const body = await ok.json();
  assert.equal(body.shotId, shotId);
  assert.equal(body.t, 0.5);
  assert.equal((await get({})).status, 400);
  assert.equal((await get({ shot: shotId, t: "soon" })).status, 400);
  assert.equal((await get({ shot: "no-such-shot" })).status, 404);
  const selftest = await get({ selftest: "1" });
  assert.equal(selftest.status, 200);
  assert.equal((await selftest.json()).ok, true);
});

/* Shot numbers (release review, 2026-12-12): the frame says the Shot's place in the film (`shotNumber`), not its stored
   key plus one, so a film whose keys start at 1, or skip after a delete, reads the same number as every other surface. */
test("the frame and the still name the Shot by its place in the film, whatever its stored key", async () => {
  const { project, shotId } = await makeFilm("thread-number");
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await fs.readFile(dbFile, "utf8"));
  db.projects.find((candidate) => candidate.id === project.id).shots[0].index = 5;
  await fs.writeFile(dbFile, JSON.stringify(db));
  const view = await filmThreadView(project.id, shotId, 0.5);
  assert.ok(!("error" in view), JSON.stringify(view));
  assert.equal(node(view, "frame").title, "Shot 1 · The hall");
  const shotFacts = view.nodes.flatMap((entry) => (entry.facts ?? []).filter((fact) => fact.label === "shot").map((fact) => fact.value));
  assert.ok(shotFacts.length > 0, "a still names its shot");
  for (const value of shotFacts) assert.match(value, /^1 · /, "never the stored key plus one");
});
