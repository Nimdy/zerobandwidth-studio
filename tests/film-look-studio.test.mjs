/**
 * FILM LOOK, ONE SCREEN (components/workspace/look-studio.tsx, world-tray.tsx, use-look-live.ts, use-film-library.ts;
 * owner, 2026-11-16: "we shoudl show the three placeholders and load them as they complete and not just wait for them
 * all to complete yeah? also too much scrolling.." and "if people already have locations like I do... I should be able
 * to add them so it knows").
 *
 * Held here:
 *   1. the three finished looks stand side by side (owner, 2026-12-04), each with its drawn preview, else its library place,
 *      else its colours, one sentence and its own Choose; frames, beats, palette and rule open under them;
 *   2. Choose is the Director's own choose-pitch bound to the question about this version, else the planning accept and
 *      the Director's hand-off; a look the Director holds cannot be chosen; nothing is chosen without the press;
 *   3. "Show me three new looks" is one press that says it draws up to 12 pictures;
 *   4. while the look pass runs, three placeholders show at once and each fills as the planner closes it, marked as
 *      still being written, with Choose closed; a retake says it is refining and starts over; a planner that does not
 *      report written looks leaves the placeholders alone;
 *   5. Your world shows the film's library places and people as adopted or picked, adds from the library by world with
 *      a search, and writes the picks through the project PATCH; with no resolver it shows the picks;
 *   6. every tile, adopted or picked, can be swapped for another library record of its kind or removed from this film:
 *      the sheet reads what would go out of date and what stays BEFORE anything is saved, only Confirm writes (the
 *      film's own override, never the story or the picks), Cancel writes nothing, and a change can be undone.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmPitchProofBlocks } from "@/lib/projects/planning/film-look-proofs";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const ref = (filename) => ({ filename, subfolder: "tests", type: "output" });
const SHA = "c".repeat(64);

function pitch(letter, extra = {}) {
  const places = [
    { id: "neon-gutter-nook", name: "Neon Gutter Nook", oneLine: "A wet alley of signs.", kind: "built", timeOfDay: "night", paletteGroup: "street", locationId: letter === "A" ? "loc-gutter" : null },
    { id: "deep-core", name: "Deep Core", oneLine: "The chamber.", kind: "built", timeOfDay: "night", paletteGroup: "core" },
  ];
  return {
    letter, title: `Title ${letter}`, logline: `Line of look ${letter}.`, idea: `Idea ${letter}.`, visualLaw: `Rule of look ${letter}: hard rim light only.`, worldSentence: `World ${letter}.`,
    anchors: ["a wet neon sign"], places,
    palette: [{ name: "cobalt", hex: "#0047ab", role: "the machines' light", group: "core" }, { name: "magenta", hex: "#ff00ff", role: "her signal", group: "street" }],
    medium: { family: "photographic", phrase: `Medium ${letter}` }, capture: null, styleId: null, styleName: null, castForm: "human",
    cast: [{ characterId: "bw", form: "a woman", why: "she leads" }],
    story: [{ sceneId: "s1", intention: `She arrives (${letter}).`, placeIds: ["neon-gutter-nook"] }, { sceneId: "s2", intention: `She listens (${letter}).`, placeIds: ["deep-core"] }],
    keyFrames: [
      { title: "Arrival", sceneId: "s1", placeId: "neon-gutter-nook", presence: "cast", characterId: "bw", size: "wide", words: "She walks in." },
      { title: "The hum", sceneId: "s2", placeId: "deep-core", presence: "none", characterId: null, size: "detail", words: "Racks." },
      ...(letter === "A" ? [{ title: "Onward", sceneId: "s2", placeId: "deep-core", presence: "none", characterId: null, size: "wide", words: "Empty hall." }] : []),
    ],
    risks: [{ what: "Too dark", axis: "exposure" }], ...extra,
  };
}
const look = (chosen = null) => ({ version: 1, pitches: [pitch("A"), pitch("B"), pitch("C")], chosen });
const proof = () => ({ ...filmPitchProofBlocks(pitch("A"), 1), id: "proof-a1", role: "film-pitch", pitchLetter: "A", pitchFrameIndex: 1, artRunId: null, updatedAt: "2026-11-16T10:00:00Z", art: { ref: ref("proof-a1.png") } });
const library = { resolved: true, locations: [{ id: "loc-gutter", name: "Neon Gutter Nook", description: "", parentId: "world", worldName: "Matrix Underworld", image: ref("gutter.png"), source: "picked",
  palette: [{ name: "Gutter teal", hex: "#1a8a8a", share: 0.4 }] }], characters: [{ id: "bw", name: "Bandwidth", image: ref("bw.png"), source: "adopted" }] };
const binding = { messageId: "director-question:look-2", projectId: "p", stage: "film-look", key: "", artifactId: "look-2", artifactVersion: 2, contentSha: SHA, inputsSha: SHA };
const question = (fields = {}) => ({ binding, blocked: false, status: "draft", allowedCommands: ["choose-pitch", "authorize-proofs", "request-correction"],
  options: ["A", "B", "C"].map((value) => ({ value, label: `Title ${value}`, detail: "", blockers: [] })), ...fields });
const key = (fields = {}) => ({ key: "", status: "draft", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: ["look-2"], locked: false, stale: false, staleReasons: [], staleSummary: [],
  findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const rows = (keyFields) => [{ stage: "film-look", applicable: true, kind: "film.look", passVersion: "1", schemaVersion: 1, order: 1, keyed: false, choosable: true, keysError: null, keys: [key(keyFields)] }];

async function studio(context, { question: asked = question(), lookBinding = binding, versions = null, proofAuthorizations = [], keyFields = {}, versionLook = look(), receipts = [], concepts = [proof()] } = {}) {
  const sources = [];
  class Events { constructor(url) { this.url = url; sources.push(this); } close() {} }
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "p", kind: "visual", song: null, targetDurationSeconds: 180, storyboardBoard: { version: 1, id: "board", panels: [], concepts } };
  const state = { posts: [], reads: [], receipts };
  const snapshot = () => ({ messages: [], question: asked, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations, lookBinding, preference: null, error: null, story: null } });
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox"), method = init.method ?? "GET";
    if (method !== "GET") { state.posts.push({ path: parsed.pathname, body: JSON.parse(init.body) }); }
    else state.reads.push(parsed.pathname);
    if (parsed.pathname === "/api/projects/p/director") return method === "GET" ? Response.json({ ...snapshot(), project })
      : Response.json({ userMessage: { id: "u", ts: "2026-11-16T10:00:01Z", role: "user", text: "", shotId: null, shotLabel: null }, assistantMessage: null, conversation: snapshot() });
    if (parsed.pathname === "/api/projects/p/planning/film-look") return Response.json({ stage: "film-look", kind: "film.look", key: "", jobs: [],
      versions: versions ?? [{ id: "look-2", projectId: "p", stage: "film-look", kind: "film.look", key: "", version: 2, content: versionLook, contentSha: SHA, findings: [], status: "draft", locked: false, stale: false, staleReasons: [], createdAt: "2026-11-16T09:00:00Z" }] });
    if (parsed.pathname === "/api/projects/p/planning/film-look/accept") return Response.json({ artifact: { id: "look-2" }, projection: { status: "none" }, stale: false, staleSummary: [] });
    if (parsed.pathname === "/api/trace") return Response.json({ receipts: state.receipts });
    throw new Error(`unexpected ${method} ${parsed.pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/workspace/look-studio", "@/components/director/use-director-conversation", "@/components/director/use-planning-execution"] });
  context.after(() => runtime.dispose());
  const { LookStudio } = await runtime.load("@/components/workspace/look-studio");
  let refreshes = 0;
  const table = { current: true, stages: rows(keyFields), error: null, build: null, refresh: async () => { refreshes++; } };
  const draw = () => runtime.render(LookStudio, { project, table, library, characters: [], locations: [], onProjectUpdated: () => {}, onPlanningChanged: () => {} });
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  await settle();
  return { draw, settle, state, sources, refreshes: () => refreshes };
}
const board = (tree) => renderedNodes(tree, (node) => node.props["data-look-board"] !== undefined);

test("three finished looks stand side by side, each with its picture, colours, one sentence and its own Choose; the rest opens on request", async (context) => {
  const view = await studio(context);
  const tree = view.draw(), cards = board(tree);
  assert.deepEqual(cards.map((node) => node.props["data-look-board"]), ["A", "B", "C"], "all three at once");
  for (const [at, letter] of ["A", "B", "C"].entries()) {
    assert.match(flat(cards[at]), new RegExp(`${letter} · Title ${letter}.*Line of look ${letter}\\..*cobalt.*magenta.*Choose ${letter}`));
    assert.doesNotMatch(flat(cards[at]), /Rule of look|Idea |Medium /, "a card holds what a look is chosen by");
  }
  const picture = (card) => renderedNodes(card, (node) => node.props["data-look-picture"] !== undefined)[0];
  assert.deepEqual(cards.map((card) => picture(card).props["data-look-picture"]), ["proof", "colours", "colours"], "its own preview, else its colours: no picture is invented");
  assert.ok(renderedNodes(picture(cards[0]), (node) => node.type === "img" && /proof-a1\.png/.test(node.props.src)).length === 1);
  assert.match(flat(tree), /Press Choose on the look that feels like your film\./, "what to do is said");

  await clickRendered(renderedButton(cards[0], "More about this look"));
  const details = renderedNodes(view.draw(), (node) => node.props["data-look-details"] === "A")[0], words = flat(details);
  for (const expected of [/Rule of look A: hard rim light only\./, /Medium A · Bandwidth, Neon Gutter Nook, Deep Core/, /cobalt the machines' light/, /Scene 1 She arrives \(A\)\. ◆ Arrival/, /Measured from your locations Neon Gutter Nook/, /Idea A\./]) assert.match(words, expected);
  assert.deepEqual(renderedNodes(details, (node) => node.props["data-frame"] !== undefined).map((node) => node.props["data-frame"]), ["place", "proof", "colour"]);
  assert.deepEqual(view.state.posts, [], "reading writes nothing");
});

test("Choose is the Director's own choose-pitch for the version it asks about; a look it holds says why and cannot be chosen", async (context) => {
  const asked = await studio(context, { question: question({ options: ["A", "B", "C"].map((value) => ({ value, label: value, detail: "", blockers: value === "C" ? ["Its cast is not in your library."] : [] })) }) });
  assert.equal(renderedButton(asked.draw(), "Choose C").props.disabled, true);
  assert.match(flat(board(asked.draw())[2]), /Its cast is not in your library\./, "the reason is said under it");
  await clickRendered(renderedButton(asked.draw(), "Choose A"));
  await asked.settle();
  assert.deepEqual(asked.state.posts.map((post) => [post.path, post.body.command, post.body.replyToMessageId]), [["/api/projects/p/director", { kind: "choose-pitch", binding, choice: "A", continueTextPlanning: true }, binding.messageId]]);
  assert.ok(asked.refreshes() >= 1, "the stage table is read again after the press");
});

test("Choose works whatever the Director is asking; looks made before the story changed say so and cannot be chosen", async (context) => {
  const view = await studio(context, { question: null });
  await clickRendered(renderedButton(view.draw(), "Choose B"));
  await view.settle();
  assert.deepEqual(view.state.posts.map((post) => [post.path, post.body.command]), [["/api/projects/p/director", { kind: "choose-pitch", binding, choice: "B", continueTextPlanning: true }]]);
  const stale = await studio(context, { question: null, lookBinding: null });
  assert.equal(renderedButton(stale.draw(), "Choose B").props.disabled, true);
  assert.match(flat(stale.draw()), /Your story or your cast changed since these were made\. Ask for three new looks\./);
});

test("after asking for new looks the chosen one is kept and one press away", async (context) => {
  const row = (id, version, status, content) => ({ id, projectId: "p", stage: "film-look", kind: "film.look", key: "", version, content, contentSha: SHA, findings: [], status, locked: false, stale: false, staleReasons: [], createdAt: "2026-12-04T00:00:00Z" });
  const view = await studio(context, { question: null, keyFields: { status: "draft", acceptedId: "look-1", draftIds: ["look-2"] }, versions: [row("look-2", 2, "draft", look()), row("look-1", 1, "accepted", look("C"))] });
  assert.match(flat(view.draw()), /Your film keeps the look it has until you choose one of these\./);
  await clickRendered(renderedButton(view.draw(), "Back to the look I have"));
  assert.match(flat(board(view.draw())[2]), /Your film's look/);
  await clickRendered(renderedButton(view.draw(), "See the new looks"));
  assert.doesNotMatch(flat(board(view.draw())[2]), /Your film's look/);
  assert.deepEqual(view.state.posts, []);
});

/* Owner's film, 2026-12-04: they chose A from the newest set, and the page went back to an older set with its buttons closed. */
test("the look that was chosen is shown, not an older set nobody chose", async (context) => {
  const row = (id, version, status, content) => ({ id, projectId: "p", stage: "film-look", kind: "film.look", key: "", version, content, contentSha: SHA, findings: [], status, locked: false, stale: false, staleReasons: [], createdAt: "2026-12-04T00:00:00Z" });
  const view = await studio(context, { question: null, keyFields: { status: "accepted", acceptedId: "look-3", acceptedVersion: 3, draftIds: ["look-2"] }, versions: [row("look-3", 3, "accepted", look("A")), row("look-2", 2, "draft", look())] });
  assert.match(flat(board(view.draw())[0]), /Your film's look/);
  assert.doesNotMatch(flat(view.draw()), /Back to the look I have|See the new looks|until you choose one of these/);
});

test("Show me three new looks is one press that says it draws up to 12 pictures, and is not offered while looks are being written", async (context) => {
  const view = await studio(context, { question: null });
  await clickRendered(renderedButton(view.draw(), "Show me three new looks · draws up to 12 pictures"));
  await view.settle();
  assert.deepEqual(view.state.posts.map((post) => [post.path, post.body.command]), [["/api/projects/p/director", { kind: "new-looks" }]]);
});

test("while the look pass runs: three placeholders at once, each filled as the planner closes it, Choose closed; a rewrite says why and keeps what was written", async (context) => {
  const job = { id: "j1", projectId: "p", stage: "film-look", key: "", status: "running", attempts: 1, createdAt: "2026-11-16T10:00:00.000Z", updatedAt: "2026-11-16T10:00:00.000Z", artifactId: null, error: null, linkedExisting: false, inputsSha: SHA, passVersion: "1", runnerId: "r", heartbeatAt: null };
  const receipt = (ts, meta) => ({ id: ts, ts, source: "planning", kind: "planning.execution", message: "", projectId: "p", jobId: "j1", meta: { version: 1, provisional: true, stage: "film-look", key: "", jobAttempt: 1, ...meta } });
  const written = { letter: "A", title: "Resonance in the Deep", logline: "She follows the hum.", medium: { phrase: "digital sensor recording" }, palette: [{ name: "cobalt", hex: "#0047ab", role: "light" }], places: [{ name: "Neon Gutter Nook", locationId: "loc-gutter" }], keyFrameTitles: ["Arrival", "The hum"] };
  const view = await studio(context, { keyFields: { status: "running", draftIds: [], jobs: [job] }, versionLook: null, receipts: [receipt("2026-11-16T10:00:05.000Z", { attempt: 1, provisionalPitches: [written] })] });
  let tree = await view.settle();
  assert.deepEqual(board(tree).map((node) => [node.props["data-look-board"], node.props["data-placeholder"] !== undefined]), [["A", false], ["B", true], ["C", true]], "three looks, from the start");
  assert.match(flat(board(tree)[0]), /Resonance in the Deep.*Written\. The Director checks all three next\./);
  assert.match(flat(board(tree)[1]), /Writing look B/);
  assert.equal(renderedButton(tree, "Choose A").props.disabled, true, "Choose waits for the finished, checked version");
  assert.match(flat(tree), /Write three looks Check them Draw the pictures 1 of 3 written\. This can take up to 20 minutes\. There is nothing for you to do, and you can leave this page\. · \d+:\d\d/);
  assert.doesNotMatch(flat(tree), /Show me three new looks/);

  /* Owner, 2026-12-04: "they all went away and went blank ... again nothing informing the user in what is going on and why". */
  view.sources.filter((source) => /^\/api\/trace\/events\?.*jobId=j1/.test(source.url)).at(-1).onmessage({ data: JSON.stringify({ receipts: [receipt("2026-11-16T10:01:00.000Z", { attempt: 2, phase: "writing", retryReason: "All three looks use amber, so side by side they read as one look.", provisionalPitches: [] })] }) });
  tree = await view.settle();
  assert.match(flat(tree), /The three looked too much alike\. The Director is writing them again\. The ones below stay until the new ones are here\./);
  assert.equal(board(tree)[0].props["data-replaced"], "", "what was written stays, dimmed");
  assert.match(flat(board(tree)[0]), /Resonance in the Deep.*Being written again/);
  assert.deepEqual(view.state.posts, []);
});

test("pictures being drawn: a look with none yet shows the live render panel, then each picture as it lands; the next says so, and a stop says why", async (context) => {
  const work = (fields) => [{ authorizationId: "a", status: "running", artifactId: "look-2", framesPerLook: 4, plannedImages: 7, completedImages: 1, maxNewRuns: 12, usedRuns: 2, ...fields }];
  const first = await studio(context, { question: null, concepts: [], proofAuthorizations: work({ completedImages: 0 }) });
  const kinds = (view) => board(view.draw()).map((card) => renderedNodes(card, (node) => node.props["data-look-picture"] !== undefined)[0].props["data-look-picture"]);
  assert.deepEqual(kinds(first), ["drawing", "colours", "colours"]);
  assert.equal(renderedNodes(board(first.draw())[0], (node) => node.props.label === "Drawing look A").length, 1, "the panel every other render shows");
  assert.match(flat(board(first.draw())[1]), /Its pictures are drawn next\./);
  const view = await studio(context, { question: null, proofAuthorizations: work({}) });
  assert.deepEqual(renderedNodes(board(view.draw())[0], (node) => node.props["data-look-frame"] !== undefined).map((node) => node.props["data-look-frame"]), ["drawing", "proof", "colours"], "every picture of a look has its place on the card");
  assert.match(flat(view.draw()), /Drawing the pictures, 1 of 7 done\. You can choose a look now or wait to see them\./);
  const stopped = await studio(context, { question: null, proofAuthorizations: work({ status: "guardian-refused", error: "Not enough memory." }) });
  assert.match(flat(stopped.draw()), /The pictures stopped before they were finished\. You can still choose a look, or ask for three new ones\. Why: Not enough memory\./);
});

test("looks whose pictures were never all drawn offer the missing ones in one press; looks the checks hold do not", async (context) => {
  const view = await studio(context, { question: null });
  await clickRendered(renderedButton(view.draw(), "Draw the missing pictures · 6"));
  await view.settle();
  assert.deepEqual(view.state.posts.map((post) => [post.path, post.body.command]), [["/api/projects/p/director", { kind: "authorize-proofs", binding, letters: ["A", "B", "C"], maxNewRuns: 6 }]]);
  const drawing = await studio(context, { question: null, proofAuthorizations: [{ authorizationId: "a", status: "running", artifactId: "look-2", plannedImages: 7, completedImages: 1, maxNewRuns: 6, usedRuns: 1 }] });
  assert.doesNotMatch(flat(drawing.draw()), /Draw the missing pictures/);
  const chosen = await studio(context, { question: null, keyFields: { status: "accepted", acceptedId: "look-2", draftIds: [] }, versionLook: look("A"),
    versions: [{ id: "look-2", projectId: "p", stage: "film-look", kind: "film.look", key: "", version: 2, content: look("A"), contentSha: SHA, findings: [], status: "accepted", locked: false, stale: false, staleReasons: [], createdAt: "2026-12-04T00:00:00Z" }] });
  assert.doesNotMatch(flat(chosen.draw()), /Draw the missing pictures/, "a film that has its look is not asked for more");
  const held = await studio(context, { question: null, versions: [{ id: "look-2", projectId: "p", stage: "film-look", kind: "film.look", key: "", version: 2, content: look(), contentSha: SHA, status: "draft", locked: false, stale: false, staleReasons: [], createdAt: "2026-12-04T00:00:00Z",
    findings: [{ code: "CAST", severity: "block", path: "pitches[0]", message: "It cannot show her." }] }] });
  assert.doesNotMatch(flat(held.draw()), /Draw the missing pictures/, "pictures of looks the checks hold are refused, so they are not offered");
});

test("the provisional reading is this job's own and is absent, not invented, when the planner does not report it", async (context) => {
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { readProvisionalLook } = await runtime.load("@/components/workspace/use-look-live");
  const job = { id: "j1", stage: "film-look", key: "", attempts: 2 };
  const meta = (fields) => ({ id: "r", ts: "t", source: "planning", kind: "planning.execution", message: "", projectId: "p", jobId: "j1", meta: { version: 1, provisional: true, stage: "film-look", key: "", ...fields } });
  assert.deepEqual(readProvisionalLook([meta({ jobAttempt: 2, attempt: 1 })], job), { attempt: 1, pitches: null }, "no field: placeholders only");
  assert.deepEqual(readProvisionalLook([meta({ jobAttempt: 1, attempt: 3, provisionalPitches: [] })], job), { attempt: null, pitches: null }, "an earlier recovery attempt cannot show through");
  const read = readProvisionalLook([meta({ jobAttempt: 2, attempt: 1, provisionalPitches: [{ letter: "B", title: "Kept" }, { letter: "B", title: "Duplicate" }, { letter: "D", title: "Not a look" }, { title: "No letter" }] })], job);
  assert.deepEqual(read.pitches.map((entry) => [entry.letter, entry.title]), [["B", "Kept"]], "unvalidated input is read defensively");
});

/* --------------------------------------------------------------------- your world */

const IMPACT = { affected: [
  { stage: "film-look", key: "", name: "Look", why: "Look B casts Bandwidth in 2 key frames.", update: "carry-forward", when: "now", reasons: [] },
  { stage: "film-design-presence", key: "", name: "Cast", why: "How Bandwidth appears.", update: "carry-forward", when: "now", reasons: [] },
], stays: [], keeps: ["Your story", "Story breakdown", "Look B: its title, palette, rule, places and frame words", "Visual style (locked)", "Places: Neon Gutter Nook"], frames: 2,
sentence: "Swapping Bandwidth for Zero affects: Look B (its cast and the 2 key frames it touches), Cast. Your story, Visual style (locked) stay." };

async function tray(context, { project, libraryReading }) {
  const calls = [];
  let current = project;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    if (call.method === "PATCH" && call.url === `/api/projects/${project.id}`) { current = { ...current, ...call.body }; return Response.json({ project: current }); }
    if (call.method === "POST" && call.url === `/api/projects/${project.id}/film-library/preview`) return Response.json({ impact: IMPACT, changes: [] });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/workspace/world-tray"] });
  context.after(() => runtime.dispose());
  const { WorldTray } = await runtime.load("@/components/workspace/world-tray");
  const { filmLibraryPicks } = await runtime.load("@/components/workspace/use-film-library");
  const updates = [];
  const locations = [
    { id: "world", name: "Matrix Underworld", description: "", parentId: null, image: null },
    ...["Neon Gutter Nook", "Data Marsh Plaza", "Glitch Vault Corner"].map((name, at) => ({ id: `place-${at}`, name, description: "", parentId: "world", image: ref(`place-${at}.png`) })),
    { id: "loose", name: "Old Rooftop", description: "", parentId: null, image: null },
  ];
  const characters = [{ id: "bw", name: "Bandwidth", image: ref("bw.png") }, { id: "zero", name: "Zero", image: null }];
  const reading = { value: libraryReading };
  const draw = () => runtime.render(WorldTray, { project: current, library: reading.value, picks: filmLibraryPicks(current), locations, characters, onProjectUpdated: (next) => { updates.push(next); current = next; } });
  return { draw, calls, updates, reading };
}

test("Your world shows the film's library as adopted and picked, adds from the library by world with a search, and saves the picks through the project PATCH", async (context) => {
  const project = { ...mkProject([]), id: "p", filmLibrary: { locationIds: ["place-0"], characterIds: [] } };
  const libraryReading = { resolved: true, locations: [{ id: "place-0", name: "Neon Gutter Nook", description: "", parentId: "world", worldName: "Matrix Underworld", image: ref("place-0.png"), source: "picked", palette: [] }],
    characters: [{ id: "bw", name: "Bandwidth", image: ref("bw.png"), source: "adopted" }] };
  const view = await tray(context, { project, libraryReading });
  let tree = view.draw();
  const shown = renderedNodes(tree, (node) => node.props["aria-label"] === "In this film")[0];
  assert.deepEqual(renderedNodes(shown, (node) => node.props["data-source"] !== undefined).map((node) => [flat(node).split(" ")[0], node.props["data-source"]]),
    [["Neon", "picked"], ["Bandwidth", "adopted"]]);
  assert.deepEqual(renderedNodes(shown, (node) => node.type === "button").map((node) => node.props["aria-label"]), ["Swap or remove Neon Gutter Nook", "Swap or remove Bandwidth"],
    "every tile, picked or adopted, can be changed");
  assert.match(flat(tree), /Swap or remove any of them: you see what it changes first, and only what used it goes out of date/);

  await clickRendered(renderedButton(tree, "+ Add from your library"));
  tree = view.draw();
  const picker = () => renderedNodes(view.draw(), (node) => node.props["aria-label"] === "Add from your library")[0];
  assert.deepEqual(renderedNodes(picker(), (node) => node.type === "section").map((node) => node.props["aria-label"]), ["Matrix Underworld", "Other places", "People"], "grouped by world");
  renderedNodes(picker(), (node) => node.props["aria-label"] === "Search your library")[0].props.onChange({ target: { value: "glitch" } });
  const places = renderedNodes(picker(), (node) => node.type === "button" && node.props["aria-pressed"] !== undefined);
  assert.deepEqual(places.map((node) => flat(node)), ["Glitch Vault Corner"], "the search narrows the library");
  await clickRendered(places[0]);
  assert.deepEqual(view.calls, [], "choosing writes nothing until Add");
  await clickRendered(renderedButton(picker(), "Add 1 to this film"));
  assert.deepEqual(view.calls.map((call) => [call.method, call.url, call.body]), [["PATCH", "/api/projects/p", { filmLibrary: { locationIds: ["place-0", "place-2"], characterIds: [] } }]]);

  assert.equal(view.updates.length, 1, "the workspace takes the saved project");
});

test("every tile, adopted or picked, can be swapped or removed: the sheet shows what goes out of date and what stays before anything is saved, and only Confirm writes", async (context) => {
  const project = { ...mkProject([]), id: "p", filmLibrary: { locationIds: ["place-0"], characterIds: [] } };
  const libraryReading = { resolved: true, changed: [], locations: [{ id: "place-0", name: "Neon Gutter Nook", description: "", parentId: "world", worldName: "Matrix Underworld", image: ref("place-0.png"), source: "picked", palette: [] }],
    characters: [{ id: "bw", name: "Bandwidth", image: ref("bw.png"), source: "adopted" }] };
  const view = await tray(context, { project, libraryReading });
  const node = (label) => renderedNodes(view.draw(), (entry) => entry.props["aria-label"] === label)[0];

  /* Swap the adopted Bandwidth: the picker is the library's own, for people only, one choice. */
  await clickRendered(node("Swap or remove Bandwidth"));
  await clickRendered(renderedButton(node("Change Bandwidth"), "Swap for…"));
  const picker = node("Swap Bandwidth for");
  assert.deepEqual(renderedNodes(picker, (entry) => entry.type === "section").map((entry) => entry.props["aria-label"]), ["People"], "a person is swapped for a person");
  const people = renderedNodes(picker, (entry) => entry.type === "button" && /Bandwidth|Zero/.test(flat(entry)));
  assert.deepEqual(people.map((entry) => [flat(entry), entry.props.disabled]), [["Bandwidth · in this film", true], ["Z Zero · no recorded form yet", false]]);
  await clickRendered(people[1]);
  assert.deepEqual(view.calls.map((call) => [call.method, call.url, call.body]), [["POST", "/api/projects/p/film-library/preview",
    { filmLibrary: { locationIds: ["place-0"], characterIds: [], overrides: { characters: { bw: "zero" } } } }]], "the preview reads before anything is written");
  const sheet = node("Before you change your world");
  assert.match(flat(sheet), /^Swap Bandwidth for Zero Swapping Bandwidth for Zero affects: Look B/);
  assert.deepEqual(renderedNodes(sheet, (entry) => entry.props["data-update"] !== undefined).map((entry) => [entry.props["data-update"], flat(entry)]), [
    ["carry-forward", "Look · Look B casts Bandwidth in 2 key frames. Update keeps your choices: only what used it changes."],
    ["carry-forward", "Cast · How Bandwidth appears. Update keeps your choices: only what used it changes."],
  ]);
  assert.match(flat(sheet), /Stays: Your story · Story breakdown · Look B: its title, palette, rule, places and frame words · Visual style \(locked\) · Places: Neon Gutter Nook/);
  await clickRendered(renderedButton(sheet, "Swap for Zero"));
  assert.deepEqual(view.calls.at(-1), { url: "/api/projects/p", method: "PATCH", body: { filmLibrary: { locationIds: ["place-0"], characterIds: [], overrides: { characters: { bw: "zero" } } } } },
    "Confirm writes the film's own swap; the story and the picks are as they were");
  assert.equal(node("Before you change your world"), undefined, "the sheet closes once saved");

  /* Remove the picked place, then think better of it: Cancel writes nothing. */
  view.reading.value = { ...libraryReading, characters: [{ id: "zero", name: "Zero", image: null, source: "adopted", replaces: "bw" }],
    changed: [{ kind: "character", id: "bw", name: "Bandwidth", source: "adopted", to: "zero", toName: "Zero" }] };
  const writes = view.calls.filter((call) => call.method === "PATCH").length;
  await clickRendered(node("Swap or remove Neon Gutter Nook"));
  await clickRendered(renderedButton(node("Change Neon Gutter Nook"), "Remove from this film"));
  assert.deepEqual(view.calls.at(-1).body, { filmLibrary: { locationIds: ["place-0"], characterIds: [], overrides: { locations: { "place-0": null }, characters: { bw: "zero" } } } },
    "a removal is the film's own override; the pick stays listed so a look that never used it stays current");
  await clickRendered(renderedButton(node("Before you change your world"), "Cancel"));
  assert.equal(view.calls.filter((call) => call.method === "PATCH").length, writes, "Cancel writes nothing");

  /* A swapped-in tile is changed through what it replaced; a change can be undone. */
  await clickRendered(node("Swap or remove Zero"));
  await clickRendered(renderedButton(node("Change Zero"), "Remove from this film"));
  assert.deepEqual(view.calls.at(-1).body.filmLibrary.overrides, { characters: { bw: null } });
  await clickRendered(renderedButton(node("Before you change your world"), "Cancel"));
  assert.match(flat(node("Changed for this film")), /Bandwidth → Zero/);
  await clickRendered(node("Put Bandwidth back"));
  assert.deepEqual(view.calls.at(-1).body, { filmLibrary: { locationIds: ["place-0"], characterIds: [] } }, "undone, the film stores exactly what it did before");
  await clickRendered(renderedButton(node("Before you change your world"), "Put Bandwidth back"));
  assert.deepEqual(view.calls.at(-1), { url: "/api/projects/p", method: "PATCH", body: { filmLibrary: { locationIds: ["place-0"], characterIds: [] } } });
});

test("the film's library falls back to the artist's picks when the studio has no resolver, and reads the resolver when it answers", async (context) => {
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(() => runtime.dispose());
  const { useFilmLibrary } = await runtime.load("@/components/workspace/use-film-library");
  let resolver = 404;
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.match(String(url), /^\/api\/projects\/p\/film-library$/);
    return resolver === 404 ? new Response("not found", { status: 404 }) : Response.json({ locations: [{ id: "place-0", name: "Neon Gutter Nook", parentId: "world", worldName: "Matrix Underworld", image: ref("g.png"), source: "adopted", palette: [{ name: "teal", hex: "#118888", share: 0.5 }] }], characters: [] });
  });
  const locations = [{ id: "world", name: "Matrix Underworld", description: "", parentId: null, image: null }, { id: "place-0", name: "Neon Gutter Nook", description: "", parentId: "world", image: ref("g.png") }];
  let latest;
  function Probe({ project }) { latest = useFilmLibrary(project, locations, [], true); return null; }
  const project = { ...mkProject([]), id: "p", updatedAt: "one", filmLibrary: { locationIds: ["place-0"], characterIds: [] } };
  runtime.render(Probe, { project }); await runtime.flushEffects(); runtime.render(Probe, { project });
  assert.equal(latest.reading.resolved, false);
  assert.deepEqual(latest.reading.locations.map((entry) => [entry.name, entry.worldName, entry.source]), [["Neon Gutter Nook", "Matrix Underworld", "picked"]]);
  resolver = 200;
  const moved = { ...project, updatedAt: "two" };
  runtime.render(Probe, { project: moved }); await runtime.flushEffects(); runtime.render(Probe, { project: moved });
  assert.equal(latest.reading.resolved, true);
  assert.deepEqual(latest.reading.locations[0].palette, [{ name: "teal", hex: "#118888", share: 0.5 }], "the measured colours come from the resolver");
  assert.equal(latest.reading.locations[0].source, "adopted");
});

test("the palette names each colour once, shows six with their roles and keeps the rest one press away", async () => {
  const { uniquePalette } = await import("@/lib/director/look-palette");
  const names = ["charcoal", "soot", "graphite", "slate", "ink black", "pewter", "grey", "plum", "Charcoal", "soot"];
  const colours = names.map((name, at) => ({ name, hex: `#0000${String(at).padStart(2, "0")}`, role: `role ${at}`, group: at < 5 ? "g1" : "g2" }));
  const unique = uniquePalette(colours);
  assert.deepEqual(unique.map((colour) => colour.name), ["charcoal", "soot", "graphite", "slate", "ink black", "pewter", "grey", "plum"]);
  assert.equal(unique[0].role, "role 0", "a repeated name keeps its first role");
  assert.equal(unique[0].uses, 2);
});

test("a look whose medium cannot use a cast member's references says the open part on its board before it is chosen", async (context) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/workspace/look-studio"] });
  context.after(() => runtime.dispose());
  const { lookBoardView } = await runtime.load("@/components/workspace/look-studio");
  const pitch = { letter: "B", title: "Signal Trace", logline: "Drawn.", idea: "", visualLaw: "Lines.", worldSentence: "", anchors: [], places: [], palette: [],
    medium: { family: "drawn", phrase: "cel animation" }, capture: null, styleId: null, styleName: null, castForm: "drawn",
    cast: [{ needs: "human (a woman)", why: "Source requires Bandwidth's recorded human form; drawn medium does not support it." }], story: [], keyFrames: [], risks: [] };
  const view = lookBoardView(pitch, { project: { shots: [], targetDurationSeconds: 180 }, library: { resolved: true, locations: [], characters: [] }, characters: [], locations: [] });
  assert.deepEqual(view.openParts, [{ needs: "human (a woman)", why: "Source requires Bandwidth's recorded human form; drawn medium does not support it." }]);
});
