/**
 * WHAT A NEW ARTIST READS ON THE FILM CARD (the Four Seasons end-to-end run, 2026-11-19). Three things a first-time
 * artist met that the card now says plainly, each read from the record that owns it:
 *
 *   - the blocking card ("Where everyone stands") said what to check and showed nothing to check: it now reads, per
 *     scene, the place, its shots, where each person starts and goes, and the set-ups it is covered from;
 *   - places were named by their keys ("Choose a location for blossom-meadow"), because the card named them from the
 *     adopted story's places only, which the look need not keep: they are now named as the accepted look names them;
 *   - all twelve shots were labelled by their scene's title, three alike per scene, because the Planner wrote each
 *     shot's title as its scene's: a shared title is now told apart by the shot's place among those that share it.
 *
 * Break-tested 2026-11-19 on the Spark, one mutation at a time: the blocking stage left out of the card's lines fails
 * the second test; the card naming places from the story alone fails the third; `composeFilmScene` captioning each
 * panel with the bare title fails the shot-label test in tests/film-compose.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmBlockingPlainLines, filmCardPlaceViews, filmNextStep, filmPlaceNames } from "@/lib/director/film-next-step";
import { filmShotLabels } from "@/lib/projects/planning/film-compose";

const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });

/* The run's accepted blocking, version 2, its first two scenes (evidence/blocking-v2.json). */
const BW = "2374ec7a-a64a-4dd6-b656-3b426aaf4969";
const BLOCKING = { version: 1, sceneId: "scene-1", scenes: [
  { placeId: "stone-farmhouse", timeOfDay: "spring morning", firstSlot: 0, slotCount: 1, directorSceneId: "scene-1-scene-1", locationId: "loc-farm", axis: { a: "wooden bench", b: "stone trough" }, cameraSide: "near",
    zones: [{ furniture: "wooden bench", x: 0, depth: 1 }, { furniture: "stone trough", x: 2, depth: 2 }],
    setups: [{ id: "1A", kind: "wide", from: null, toward: "wooden bench", facetId: null }, { id: "1B", kind: "side", from: "right", toward: "stone trough", facetId: "masonry-base" }],
    cast: [{ characterId: BW, entry: "wooden bench", path: [{ slot: 0, zone: "stone trough" }], exit: null }] },
  { placeId: "blossom-meadow", timeOfDay: "spring afternoon", firstSlot: 1, slotCount: 2, directorSceneId: "scene-1-scene-2", locationId: "loc-meadow", axis: { a: "wildflower path", b: "wooden bench" }, cameraSide: "near",
    zones: [], setups: [{ id: "2A", kind: "wide", from: null, toward: "wildflower path", facetId: null }],
    cast: [{ characterId: BW, entry: "wildflower path", path: [{ slot: 1, zone: "wooden bench" }, { slot: 2, zone: "wildflower path" }], exit: "wildflower path" }] },
] };
const PLACES = { "stone-farmhouse": "Stone Farmhouse", "blossom-meadow": "Blossom Meadow" };
const CAST = { [BW]: "Bandwidth" };

test("the blocking reads per scene: its place and shots, where each person starts and goes, and the set-ups it is covered from", () => {
  assert.deepEqual(filmBlockingPlainLines(BLOCKING, { places: PLACES, cast: CAST }), [
    "Scene 1 · Stone Farmhouse, spring morning · shot 1: Bandwidth starts at the wooden bench, then goes to the stone trough by shot 1. Covered from 1A wide toward the wooden bench; 1B side from the right toward the stone trough.",
    "Scene 2 · Blossom Meadow, spring afternoon · shots 2–3: Bandwidth starts at the wildflower path, then goes to the wooden bench by shot 2 and the wildflower path by shot 3, and leaves by the wildflower path. Covered from 2A wide toward the wildflower path.",
  ]);
  assert.match(filmBlockingPlainLines(BLOCKING)[0], /^Scene 1 · stone-farmhouse, spring morning · shot 1: Someone in the cast starts at/, "never a character's id");
  /* Take 2: a stop held over two shots read "the stone bridge by shot 24 and the stone bridge by shot 26". */
  const held = structuredClone(BLOCKING); held.scenes[1].cast[0].path = [{ slot: 1, zone: "wooden bench" }, { slot: 2, zone: "wooden bench" }];
  assert.match(filmBlockingPlainLines(held, { places: PLACES, cast: CAST })[1], /then goes to the wooden bench by shot 2, and leaves by/);
  assert.deepEqual(filmBlockingPlainLines(null), []);
  assert.deepEqual(filmBlockingPlainLines({ scenes: [null, { placeId: 3 }] }), [], "a malformed scene is left out, never shown as words it does not have");
});

test("the blocking review on the card carries the blocking it asks the artist to read", () => {
  const STAGES = [row("film-notes", [accepted("n")]), row("film-scenes", [accepted("t")]), row("film-blocking", [key({ key: "scene-1", label: "Scene 1", status: "draft", draftIds: ["block-2"] })], true)];
  const question = { binding: { messageId: "q", projectId: "film-p", stage: "film-blocking", key: "scene-1", artifactId: "block-2", artifactVersion: 2, contentSha: "c", inputsSha: "i" },
    options: [{ value: "accept", label: "Accept", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"], title: "Film blocking" };
  const view = filmNextStep({ stages: STAGES, question, questionContent: BLOCKING, tab: "board", placeNames: PLACES, castNames: CAST });
  assert.deepEqual([view.phase, view.title, view.linesLabel], ["review", "Where everyone stands", "What the Director wrote"], "one story unit: no \"· Scene 1\" over the scenes the card lists (take 2)");
  assert.equal(view.lines.length, 2);
  assert.match(view.lines[0], /^Scene 1 · Stone Farmhouse, spring morning · shot 1: Bandwidth starts at the wooden bench/);
  assert.deepEqual(view.primary, { label: "Yes, continue", action: { kind: "director-accept" } });
});

test("a film's places are named as the accepted look names them, not by their keys, with the story's own names kept", () => {
  const look = { id: "look-1", kind: "film.look", key: "", status: "accepted", stale: false, version: 2, content: { chosen: "A", pitches: [
    { letter: "A", places: [{ id: "stone-farmhouse", name: "Stone Farmhouse" }, { id: "blossom-meadow", name: "Blossom Meadow" }] },
    { letter: "B", places: [{ id: "stone-farmhouse", name: "Farmhouse of Stone" }] }] } };
  const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "The Road", description: "" }, { name: "The Cabin", description: "" }] } } };
  assert.deepEqual(filmPlaceNames({ artifacts: [look], story }),
    { "the-road": "The Road", "the-cabin": "The Cabin", "stone-farmhouse": "Stone Farmhouse", "blossom-meadow": "Blossom Meadow" }, "the chosen look's names, beside the story's");
  /* The views card names each place from the same names (owner's film: "stone-farmhouse · 0 of 1 suggested in the film"). */
  const plan = { id: "angles-1", kind: "film.design.angles", key: "", status: "accepted", stale: false, version: 1,
    content: { version: 1, places: [{ placeId: "blossom-meadow", angles: [{ id: "a", kind: "side", toward: "cherry trees", from: "right", why: "" }] }] } };
  const place = { id: "p", kind: "film.design.place", key: "blossom-meadow", status: "accepted", stale: false, version: 3, content: { locationId: "loc-meadow" } };
  const lane = { offered: true, label: "", packageId: null, revisionId: null, refusal: null };
  const reading = { locationId: "loc-meadow", name: "blossom-meadow", wide: null, words: [], coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0, waitingForGpu: false, progress: null, angles: [],
    lanes: { edit: lane, draw: lane }, picture: { drawing: false, request: { prompt: "p", width: 1344, height: 768 }, refusal: null, error: null } };
  const rows = filmCardPlaceViews({ messages: [], question: null, summary: "", state: { artifacts: [look, plan, place], story } }, { "loc-meadow": reading });
  assert.deepEqual(rows.map((entry) => [entry.placeKey, entry.placeName]), [["blossom-meadow", "Blossom Meadow"]]);
});

test("each shot is labelled apart: its own title kept, a title shared by several told apart by its place among them", () => {
  /* The run's shot list, version 3: every shot's title was its scene's. */
  const titles = ["Spring Farmhouse Arrival", "Spring Farmhouse Arrival", "Spring Farmhouse Arrival", "Summer Wheat and Lake", "Summer Wheat and Lake", "Summer Wheat and Lake"];
  const labels = filmShotLabels(titles.map((title, slot) => ({ slot, title })));
  assert.deepEqual([...labels.values()], ["Spring Farmhouse Arrival · 1 of 3", "Spring Farmhouse Arrival · 2 of 3", "Spring Farmhouse Arrival · 3 of 3",
    "Summer Wheat and Lake · 1 of 3", "Summer Wheat and Lake · 2 of 3", "Summer Wheat and Lake · 3 of 3"]);
  assert.deepEqual([...filmShotLabels([{ slot: 0, title: "She leaves the farmhouse" }, { slot: 1, title: "The meadow opens" }]).values()], ["She leaves the farmhouse", "The meadow opens"],
    "a title of its own is the label, word for word");
  assert.ok([...filmShotLabels([{ slot: 0, title: "x".repeat(118) }, { slot: 1, title: "x".repeat(118) }]).values()].every((label) => label.length <= 120), "within a beat's length");
});
