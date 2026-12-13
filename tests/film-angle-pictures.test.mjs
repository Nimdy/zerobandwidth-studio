/**
 * EACH PLANNED PLACE'S VIEWS ARE DRAWN AND PICKED IN REFERENCES (owner, 2026-11-17: "make sure locations are settled
 * before hand ... completed in the references step"; 2026-11-18: "keep this one? what if I want them all... and maybe
 * more?"). After the locations plan is accepted the card holds the Board back until every planned place has at least
 * one view in the film beyond its wide picture, kept or picked; the Director's count is a suggestion shown as progress,
 * never a floor. The card's one press draws the Director's suggestions, one still each, the cost on the button; the
 * places' views studios do the rest. A place this machine cannot draw never holds it back.
 *
 * Break-tested 2026-11-18 on the Spark: with a pick waiting for the GPU not counted as in the film, "satisfied after
 * one view per planned place" fails; with every suggestion drawn whatever its place's state, the first-press test fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedButton, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmAngleLocationIds, filmPlaceViews, filmPlaceViewsDrawing, locationViewsInFilm } from "@/lib/director/film-angle-pictures";
import { filmAngleStep, filmNextStep, filmQuestionOnPage } from "@/lib/director/film-next-step";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const SHA = "d".repeat(64);
const PLAN = { version: 1, places: [
  { placeId: "matrix-underworld", angles: [] },
  { placeId: "ltx-2-5-chamber", recommended: { shots: 7, views: 3, why: "she crosses the room twice" }, angles: [
    { id: "ltx-2-5-chamber:1", kind: "side", toward: "dead terminal array", from: "left", facetId: null, why: "She edges along the wall.", instruction: "…" },
    { id: "ltx-2-5-chamber:2", kind: "closer", toward: "cracked console screen", from: null, facetId: "plinth", why: "The light first moves here.", instruction: "…" },
  ] },
] };
/* Both places planned: the underworld's one suggestion as well as the chamber's two. */
const PLAN_TWO = { version: 1, places: [
  { placeId: "matrix-underworld", angles: [{ id: "matrix-underworld:1", kind: "side", toward: "concrete ruins", from: "left", facetId: null, why: "Her descent.", instruction: "…" }] },
  PLAN.places[1],
] };
const artifacts = (plan = PLAN) => [
  { id: "angles-1", kind: "film.design.angles", key: "", status: "accepted", stale: false, version: 1, content: plan },
  { id: "pa", kind: "film.design.place", key: "ltx-2-5-chamber", status: "accepted", stale: false, version: 7, content: { locationId: "loc-vault" } },
  { id: "pb", kind: "film.design.place", key: "matrix-underworld", status: "accepted", stale: false, version: 2, content: { locationId: "loc-mu" } },
];
const lane = (offered = true) => ({ offered, label: "", packageId: null, revisionId: null, refusal: offered ? null : "This machine does not draw edits." });
const ref = (name) => ({ filename: name, subfolder: "location-library", type: "output" });
const drawing = (runId, fields = {}) => ({ runId, kind: "side", toward: "dead terminal array", from: "left", view: "medium", method: "edit", prompt: "p", seed: 1, packageId: "p",
  width: 1344, height: 768, createdAt: "2026-11-18T01:00:00.000Z", status: "drawn", runStatus: "succeeded", error: null, output: { ref: ref(`${runId}.png`), sha256: SHA, byteLength: 10 },
  picked: false, inCoverage: false, pickWaiting: false, pickRefusal: null, stale: null, receiptPath: `/runs/${runId}`, labHref: "", ...fields });
const kept = (runId, fields = {}) => ({ id: runId, legacy: false, kind: "side", view: "medium", method: "edit", toward: "dead terminal array", from: "left", ref: ref(`kept-${runId}.png`),
  artifactSha256: SHA, byteLength: 10, keptAt: "2026-11-18T02:00:00.000Z", runId, stale: null, provenance: null, receiptPath: `/runs/${runId}`, ...fields });
const reading = (fields = {}, id = "loc-vault") => ({ locationId: id, name: id === "loc-vault" ? "Circuit Vault" : "Matrix Underworld", wide: ref("wide.png"),
  words: ["dead terminal array", "cracked console screen"], coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0, waitingForGpu: false, progress: null, angles: [],
  lanes: { edit: lane(), draw: lane() }, ...fields });
const NAMES = { "ltx-2-5-chamber": "LTX 2.5 Chamber", "matrix-underworld": "Matrix Underworld" };
const states = (rows) => rows.map((row) => [row.placeName, row.state, row.inFilm]);

test("each planned place reads where its views stand on its library location", () => {
  assert.deepEqual(filmAngleLocationIds(artifacts()), ["loc-vault"], "only places with planned views are read");
  assert.equal(filmPlaceViews({ artifacts: artifacts(), readings: {} }), null, "nothing is offered until the location is read");
  const at = (fields, extra = {}) => filmPlaceViews({ artifacts: artifacts(), placeNames: NAMES, readings: { "loc-vault": reading(fields) }, ...extra });
  const fresh = at({});
  assert.deepEqual(states(fresh), [["LTX 2.5 Chamber", "draw", 0]]);
  assert.deepEqual([fresh[0].recommended, fresh[0].suggested, fresh[0].suggestions.map((angle) => [angle.label, angle.toward, angle.drawn])],
    [{ shots: 7, views: 3, why: "she crosses the room twice" }, 2, [["Side", "dead terminal array", 0], ["Closer", "cracked console screen", 0]]], "the Director's count less the wide, and its suggestions");
  assert.deepEqual(states(at({ drawings: [drawing("run-2", { status: "drawing", output: null }), drawing("run-0", { status: "failed", output: null })] })), [["LTX 2.5 Chamber", "drawing", 0]]);
  const drawn = at({ drawings: [drawing("run-1"), drawing("run-0")] });
  assert.deepEqual([states(drawn), drawn[0].toPick, drawn[0].suggestions[0].drawn], [[["LTX 2.5 Chamber", "pick", 0]], 2, 2], "two drawings of the suggested side to pick from");
  assert.deepEqual(states(at({ coverage: [kept("run-1")], drawings: [drawing("run-1", { inCoverage: true })] })), [["LTX 2.5 Chamber", "done", 1]]);
  assert.deepEqual(states(at({ drawings: [drawing("run-1", { picked: true, pickWaiting: true })], pendingPicks: 1, waitingForGpu: true })), [["LTX 2.5 Chamber", "done", 1]],
    "a pick waiting for the GPU is in the film");
  assert.deepEqual(states(at({ coverage: [kept("run-1", { stale: "Drawn from an earlier picture of this place." })] })), [["LTX 2.5 Chamber", "draw", 0]], "a view kept from an earlier picture does not count");
  assert.deepEqual(states(at({ wide: null, lanes: { edit: lane(), draw: lane(false) } })).map((row) => row[1]), ["unavailable"]);
  const unbound = filmPlaceViews({ artifacts: artifacts().filter((row) => row.id !== "pa"), readings: {} });
  assert.deepEqual(unbound.map((row) => row.state), ["no-location"]);
  assert.equal(locationViewsInFilm(reading({ coverage: [kept("a"), kept("b")], drawings: [drawing("c", { picked: true, pickWaiting: true })], pendingUnpicks: 1 })), 2,
    "kept, plus picked and waiting, less un-picks waiting to leave");
});

const row = (state, fields = {}) => ({ placeKey: "ltx-2-5-chamber", placeName: "LTX 2.5 Chamber", locationId: "loc-vault", recommended: null, suggested: 2, inFilm: 0, drawing: 0, toPick: 0, note: null,
  suggestions: [{ id: "s1", kind: "side", label: "Side", toward: "dead terminal array", from: "left", why: "", drawn: 0 }, { id: "s2", kind: "closer", label: "Closer", toward: "cracked console screen", from: null, why: "", drawn: 0 }],
  state, ...fields });

test("the card's one press draws the Director's suggestions with its cost, then says it is drawing, then asks to pick", () => {
  const draw = filmAngleStep([row("draw")], "references");
  assert.deepEqual([draw.phase, draw.tab, draw.title, draw.primary.label], ["start", "references", "Draw more angles of your places", "Yes, draw them · GPU · 2 stills · about 4 min"]);
  assert.deepEqual(draw.primary.action, { kind: "draw-angles", draws: [{ locationId: "loc-vault", kind: "side", toward: "dead terminal array", from: "left" },
    { locationId: "loc-vault", kind: "closer", toward: "cracked console screen", from: null }] });
  assert.equal(filmAngleStep([row("pick", { toPick: 2 }), row("draw", { placeKey: "mu", placeName: "Matrix Underworld", locationId: "loc-mu", suggestions: [row("draw").suggestions[0]] })], "references").primary.label,
    "Yes, draw them · GPU · 1 still · about 2 min", "only a place with nothing drawn is drawn by the card");
  const working = filmAngleStep([row("drawing", { drawing: 3 })], "references");
  assert.deepEqual([working.phase, working.title, working.primary], ["working", "Drawing more angles of your places…", null]);
  assert.match(working.body, /^3 drawings on the way\. Pick any as they land; a pick is saved at once, even while the GPU works\. LTX 2\.5 Chamber has no angle picked yet\.$/);
  const choose = filmAngleStep([row("pick", { toPick: 2 }), row("done", { placeKey: "mu", inFilm: 1 })], "references");
  assert.deepEqual([choose.phase, choose.title, choose.primary], ["choose", "Pick the pictures for your film", null]);
  assert.equal(filmAngleStep([row("unavailable"), row("no-location")], "references"), null, "a place that cannot be drawn here never holds the Board back");
  assert.deepEqual(filmAngleStep([row("draw")], "board").primary, { label: "Open References", action: { kind: "open", tab: "references" } });
});

/*
 * Four Seasons take 5, 2026-11-20: Snowy Hill and Cabin were both kept as one library location (Snowy Hill Cabin), the
 * press drew 7 stills, and the card said "9 drawings on the way": each place's row counts every drawing at its location.
 * Break-tested on the Spark: with the card summing `row.drawing` over the rows again, this fails with 4.
 */
test("two places kept as one library location count that location's drawings once", () => {
  const SHARED = { version: 1, places: [
    { placeId: "snowy-hill", angles: [{ id: "snowy-hill:1", kind: "closer", toward: "wooden railing", from: null, facetId: null, why: "", instruction: "…" }] },
    { placeId: "cabin", angles: [{ id: "cabin:1", kind: "reverse", toward: "glowing window", from: null, facetId: null, why: "", instruction: "…" }] },
  ] };
  const shared = [{ id: "angles-1", kind: "film.design.angles", key: "", status: "accepted", stale: false, version: 1, content: SHARED },
    { id: "ps", kind: "film.design.place", key: "snowy-hill", status: "accepted", stale: false, version: 1, content: { locationId: "loc-cabin" } },
    { id: "pc", kind: "film.design.place", key: "cabin", status: "accepted", stale: false, version: 1, content: { locationId: "loc-cabin" } }];
  const rows = filmPlaceViews({ artifacts: shared, placeNames: { "snowy-hill": "Snowy Hill", cabin: "Cabin" }, readings: { "loc-cabin": reading({ drawings: [
    drawing("run-1", { kind: "closer", toward: "wooden railing", from: null, status: "drawing", output: null }),
    drawing("run-2", { kind: "reverse", toward: "glowing window", from: null, method: "draw", status: "drawing", output: null })] }, "loc-cabin") } });
  assert.deepEqual(rows.map((entry) => [entry.placeName, entry.locationId, entry.state, entry.drawing]), [["Snowy Hill", "loc-cabin", "drawing", 2], ["Cabin", "loc-cabin", "drawing", 2]],
    "each place reads its location's two drawings");
  assert.equal(filmPlaceViewsDrawing(rows), 2);
  assert.match(filmAngleStep(rows, "references").body, /^2 drawings on the way\./, "never 4: the location's two drawings are counted once");
});

test("the References step is satisfied after one view per planned place", () => {
  const views = (vault, mu) => filmPlaceViews({ artifacts: artifacts(PLAN_TWO), placeNames: NAMES, readings: { "loc-vault": reading(vault), "loc-mu": reading(mu, "loc-mu") } });
  assert.deepEqual(filmAngleLocationIds(artifacts(PLAN_TWO)), ["loc-mu", "loc-vault"]);
  const picked = { drawings: [drawing("run-1", { picked: true, pickWaiting: true }), drawing("run-2")], pendingPicks: 1, waitingForGpu: true };
  const oneOfTwo = filmAngleStep(views(picked, { drawings: [drawing("run-9", { toward: "concrete ruins" })] }), "references");
  assert.equal(oneOfTwo.phase, "choose", "one place has its view; the other still needs one");
  assert.match(oneOfTwo.body, /Matrix Underworld has no angle picked yet\.$/);
  const both = views(picked, { coverage: [kept("run-9", { toward: "concrete ruins" })], drawings: [drawing("run-9", { toward: "concrete ruins", inCoverage: true })] });
  assert.deepEqual(both.map((entry) => [entry.placeName, entry.state, entry.inFilm, entry.suggested]), [["Matrix Underworld", "done", 1, 1], ["LTX 2.5 Chamber", "done", 1, 2]],
    "the chamber is done with one of the Director's two suggested: a suggestion, never a floor");
  assert.equal(filmAngleStep(both, "references"), null);
  assert.equal(filmNextStep({ stages: STAGES, question: null, tab: "references", placeViews: both }).stage, "film-scenes", "the card goes on to the timing");
});

/* Owner, 2026-11-20: a place reused from the library "should get a views step". Four Seasons takes 3 and 4 reused places
   an earlier film had kept views of, so each read done at once and the plan's own suggestions were never offered. */
test("a place reused from the library gets this film's views step: an earlier film's views stay kept but do not settle it", () => {
  const PLANNED = "2026-11-20T14:17:45.818Z", BEFORE = "2026-11-19T09:00:00.000Z", AFTER = "2026-11-20T15:00:00.000Z";
  const timed = [{ ...artifacts()[0], createdAt: "2026-11-20T14:31:01.051Z" }, { id: "angles-0", kind: "film.design.angles", key: "", status: "draft", stale: false, version: 1, createdAt: PLANNED, content: PLAN }, ...artifacts().slice(1)];
  const at = (fields) => filmPlaceViews({ artifacts: timed, placeNames: NAMES, readings: { "loc-vault": reading(fields) } });
  const earlier = { coverage: [kept("old-1", { toward: "rusted pipe wall", keptAt: BEFORE })], drawings: [drawing("old-1", { toward: "rusted pipe wall", inCoverage: true, createdAt: BEFORE }),
    drawing("old-2", { toward: "rusted pipe wall", createdAt: BEFORE })] };
  const reused = at(earlier);
  assert.deepEqual(reused.map((entry) => [entry.state, entry.inFilm, entry.forFilm, entry.toPick]), [["draw", 1, 0, 0]],
    "an earlier film's view is still in the film, but this film's step opens on the Director's suggestions; its old unpicked drawing is the studio's to pick, not the card's");
  const step = filmAngleStep(reused, "references");
  assert.equal(step.primary.label, "Yes, draw them · GPU · 2 stills · about 4 min");
  assert.match(step.body, /LTX 2\.5 Chamber has no angle picked yet\. LTX 2\.5 Chamber has views from an earlier film; they stay kept, and this film's own come from the Director's suggestions\.$/);
  const drawn = at({ ...earlier, drawings: [...earlier.drawings, drawing("new-1", { createdAt: AFTER })] });
  assert.deepEqual(drawn.map((entry) => [entry.state, entry.toPick]), [["pick", 1]], "this film's drawing of a suggestion waits for the artist's pick");
  assert.deepEqual(at({ ...earlier, drawings: [...earlier.drawings, drawing("new-1", { createdAt: AFTER, picked: true, pickWaiting: true })] }).map((entry) => [entry.state, entry.forFilm]), [["done", 1]]);
  assert.deepEqual(at({ coverage: [...earlier.coverage, kept("new-2", { toward: "rusted pipe wall", keptAt: AFTER })] }).map((entry) => [entry.state, entry.forFilm]), [["done", 1]],
    "any view kept for this film settles it, suggested or not");
  assert.deepEqual(at({ coverage: [kept("old-3", { keptAt: BEFORE })] }).map((entry) => [entry.state, entry.forFilm]), [["done", 1]],
    "an earlier film's view that is exactly a suggested one (side, toward the dead terminal array, from the left) is not drawn again");
  assert.deepEqual(at({ coverage: [kept("old-3", { keptAt: BEFORE })], drawings: [drawing("old-3", { inCoverage: true, unpickWaiting: true, createdAt: BEFORE })], pendingUnpicks: 1 })
    .map((entry) => [entry.state, entry.forFilm]), [["draw", 0]], "an un-pick waiting to leave does not settle it");
  const counted = filmPlaceViews({ artifacts: timed.map((row) => row.kind === "film.design.angles" ? { ...row, content: { version: 1, places: [{ placeId: "ltx-2-5-chamber", recommended: { shots: 7, views: 3, why: "" }, angles: [] }] } } : row),
    placeNames: NAMES, readings: { "loc-vault": reading(earlier) } });
  assert.deepEqual(counted.map((entry) => [entry.state, entry.forFilm]), [["done", 1]], "a plan that only counts views and names none takes any kept view, as before");
});

const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const stageRow = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const STAGES = [stageRow("film-notes", [accepted("n")]), stageRow("film-look", [accepted("l")]), stageRow("film-design-style", [accepted("s")]), stageRow("film-design-presence", [accepted("c")]),
  stageRow("film-design-place", [accepted("pa", { key: "ltx-2-5-chamber" }), accepted("pb", { key: "matrix-underworld" })], true), stageRow("film-design-props", [accepted("props")]),
  stageRow("film-design-angles", [accepted("angles-1")]), stageRow("film-scenes", [key({ status: "ready" })])];

test("the views come after the locations plan and before the scene timing", () => {
  const views = filmPlaceViews({ artifacts: artifacts(), readings: { "loc-vault": reading() }, placeNames: NAMES });
  assert.equal(filmNextStep({ stages: STAGES, question: null, tab: "references", placeViews: views }).title, "Draw more angles of your places");
  assert.equal(filmNextStep({ stages: STAGES, question: null, tab: "references", placeViews: null }).stage, "film-scenes", "unread views never hold the timing");
});

/* UI review, 2026-12-12 (The Last Relay): 25 board panels built into Shots and every clip rendered, the places' views drawn and never
   picked, and the header said "Step 3 of 7 · Cast and places" while the Motion card and the reel said Edit. */
test("unpicked views lead only until the board is built into Shots: a built film's step is its own, not References", () => {
  const views = filmPlaceViews({ artifacts: artifacts(), readings: { "loc-vault": reading() }, placeNames: NAMES });
  const planned = STAGES.map((entry) => entry.stage === "film-scenes" ? stageRow("film-scenes", [accepted("scenes")]) : entry);
  const later = { id: "edit", label: "Cut the film", ask: "Put the clips in order.", stage: "edit" };
  const builtBoard = { approved: true, panels: 25, unbuilt: 0, undrawn: 0, drawing: 0 };
  assert.equal(filmNextStep({ stages: planned, question: null, tab: "motion", placeViews: views, later }).tab, "references", "before the build, the views lead");
  const built = filmNextStep({ stages: planned, question: null, tab: "motion", placeViews: views, later, built: true, board: builtBoard });
  assert.equal(built.tab, "edit");
  assert.deepEqual(built.step, { number: 7, of: 7, name: "Edit" });
  assert.equal(built.angles ?? null, null, "no views block on a built film's card");
  /* Whatever the program names next (The Last Relay's could still be a planning step), a built board ends the views' lead. */
  for (const stage of ["references", "board", "still", "motion"]) {
    assert.equal(filmNextStep({ stages: planned, question: null, tab: "edit", placeViews: views, later: { ...later, stage }, built: true, board: builtBoard }).angles ?? null, null, `program on ${stage}, board built: no views block`);
  }
  /* A film being planned with a Shot added by hand keeps its views step (the second review): no board is built. */
  const onBoard = { id: "shots", label: "Build the shot list", ask: "Approve the board.", stage: "board" };
  assert.equal(filmNextStep({ stages: planned, question: null, tab: "motion", placeViews: views, later: onBoard, built: true }).tab, "references", "a Shot added by hand keeps the views leading");
  assert.equal(filmNextStep({ stages: planned, question: null, tab: "motion", placeViews: views, later: onBoard, built: true, board: { ...builtBoard, unbuilt: 3 } }).tab, "references", "a board with panels still to build keeps the views leading");
});

test("mounted, the card draws the Director's suggestions with exactly the planned words, shows each place's studio, and a pick there finishes the step", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", targetDurationSeconds: 180 };
  const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "" }] } } };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, story, assets: null, artifacts: artifacts() } };
  let current = reading();
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    const method = init.method ?? "GET";
    if (method !== "GET") {
      const body = JSON.parse(init.body);
      writes.push({ method, path, body });
      if (method === "PUT") {
        current = reading({ drawings: [drawing("run-1"), drawing("run-2", { kind: "closer", toward: "cracked console screen", from: null, picked: true, pickWaiting: true, output: { ref: ref("run-2.png"), sha256: "e".repeat(64), byteLength: 9 } })],
          pendingPicks: 1, waitingForGpu: true });
        return Response.json({ outcome: "picked", runId: body.runId, picked: true, inCoverage: false, waitingForGpu: true, reading: current });
      }
      return Response.json({ location: { id: "loc-vault" }, draw: drawing("new", { status: "drawing", output: null }), draws: [], refused: null }, { status: 202 });
    }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/locations/loc-vault/angles") return Response.json(current);
    /* Every place's location is read, for the scene cards' own pictures; this one plans no views. */
    if (path === "/api/locations/loc-mu/angles") return Response.json(reading({ coverage: [] }, "loc-mu"));
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/use-location-angles",
    "@/components/director/film-next-step", "@/components/director/film-cast-gallery", "@/components/locations/location-studio"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const { directorProgram } = await import("@/lib/director/program");
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: STAGES }), tab: "references", onNavigate(stage) { navigated.push(stage); } } }), {});
  const navigated = [];
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  let tree = await settle();
  const button = (label) => renderedNodes(tree, (node) => node.type === "button" && flat(node) === label)[0];
  assert.ok(button("Yes, draw them · GPU · 2 stills · about 4 min"), flat(tree).slice(0, 400));
  const studio = renderedNodes(tree, (node) => node.props?.["data-location-studio"] === "loc-vault")[0];
  assert.ok(studio, "the place's views studio is on the card");
  assert.match(flat(studio), /^LTX 2\.5 Chamber · kept as Circuit Vault About 7 shots happen here\. Use the pictures you like/);
  assert.match(flat(studio), /From the left toward the dead terminal array Draw 4 pictures/);
  button("Yes, draw them · GPU · 2 stills · about 4 min").props.onClick();
  current = reading({ drawings: [drawing("run-1"), drawing("run-2", { kind: "closer", toward: "cracked console screen", from: null, output: { ref: ref("run-2.png"), sha256: "e".repeat(64), byteLength: 9 } })] });
  tree = await settle();
  assert.deepEqual(writes, [
    { method: "POST", path: "/api/locations/loc-vault/angles", body: { kind: "side", toward: "dead terminal array", from: "left" } },
    { method: "POST", path: "/api/locations/loc-vault/angles", body: { kind: "closer", toward: "cracked console screen", from: null } },
  ], "one admission per suggested view, with exactly the planned kind, thing and wall");
  assert.equal(renderedNodes(tree, (node) => node.type === "h2" && flat(node) === "Pick the pictures for your film").length, 1);
  const picks = renderedNodes(tree, (node) => node.props?.["data-location-pick"]);
  assert.equal(picks.length, 2);
  picks[1].props.onClick();
  tree = await settle();
  assert.deepEqual(writes.at(-1), { method: "PUT", path: "/api/locations/loc-vault/angles/picks", body: { runId: "run-2", sha256: "e".repeat(64), picked: true } });
  assert.equal(renderedNodes(tree, (node) => node.type === "h2" && /views/.test(flat(node))).length, 0, "with a view in the film the card goes on to the timing");
  const later = renderedNodes(tree, (node) => node.props?.["data-film-place-views-later"] === "")[0];
  assert.match(flat(later), /Your locations' views LTX 2\.5 Chamber · 1 in the film/, "the studio stays one press away");
  /* Owner's film, 2026-12-06: the last view kept jumped to the Board with its studios folded. References stays, says what is next, studios open. */
  assert.equal(later.props.open, true, "the studios stay open where they are drawn");
  const ahead = renderedNodes(tree, (node) => node.props?.["data-film-step-ahead"])[0];
  assert.equal(ahead?.props["data-film-step-ahead"], "board", flat(tree).slice(0, 300));
  assert.match(flat(ahead), /^Your places are ready\. Draw or pick more of them here whenever you like\. Next, on Shot list: scene timing\. Go to Shot list →/);
  button("Go to Shot list →").props.onClick();
  assert.deepEqual(navigated, ["board"], "one press goes on");
});

test("a pass the Director runs after the plan never takes the card from the views, and Pictures counts them", async () => {
  const views = filmPlaceViews({ artifacts: artifacts(), readings: { "loc-vault": reading() }, placeNames: NAMES });
  /* The owner's film, 2026-11-18: accepting the plan queued the timing, and the card said "Timing the scenes… · Open Shot list". */
  const timing = STAGES.map((entry) => entry.stage === "film-scenes" ? { ...entry, keys: [key({ status: "running", jobs: [{ id: "j", status: "running", createdAt: "2026-11-18T02:30:00.000Z" }] })] } : entry);
  const view = filmNextStep({ stages: timing, question: null, tab: "references", placeViews: views });
  assert.equal(view.title, "Draw more angles of your places");
  assert.match(view.body, /The Director is writing the scene timing meanwhile; nothing here waits on it\.$/);
  assert.equal(filmNextStep({ stages: timing, question: null, tab: "references", placeViews: null }).phase, "working", "unread views leave the pass on the card");
  /* A pass before the plan (a place being rewritten) still leads. */
  const place = STAGES.map((entry) => entry.stage === "film-design-place" ? { ...entry, keys: [key({ key: "ltx-2-5-chamber", status: "running", jobs: [{ id: "p", status: "running", createdAt: "2026-11-18T02:30:00.000Z" }] })] } : entry);
  assert.equal(filmNextStep({ stages: place, question: null, tab: "references", placeViews: views }).phase, "working");
  const { filmReferencesView } = await import("@/lib/director/film-references");
  const story = { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "", libraryId: "loc-vault" }, { name: "Matrix Underworld", description: "", libraryId: "loc-mu" }] };
  const refs = (rows) => filmReferencesView({ story, stages: STAGES, artifacts: artifacts(), assets: null, placeViews: rows }).parts.find((part) => part.id === "pictures");
  assert.deepEqual([refs(views).tone, refs(views).words], ["now", "1 place needs views drawn"], "never 'nothing new to draw' while planned places wait");
  assert.equal(refs(null).words, "Nothing new to draw: all from your library", "with nothing planned to draw, as before");
});

/*
 * Four Seasons take 5, 2026-11-20: the scene timing failed ("No usable answer in 3 attempts and 3 repairs") while the views
 * were open, and the card showed only the views; the failure was found only under Board › Review. The views stay the step
 * (owner, 2026-11-17: they are settled in References), and the failed pass is one line beside them with its own Try again.
 * Break-tested on the Spark: with the views step returned without `alsoFailed`, both tests below fail.
 */
const FAILED = "No usable answer in 3 attempts and 3 repairs. attempt 1: invalid (The Film scene proposal: placeId is not one of the film's places).";
const timingFailed = STAGES.map((entry) => entry.stage === "film-scenes" ? { ...entry, keys: [key({ status: "failed", jobs: [{ id: "j1", status: "failed", createdAt: "2026-11-20T22:10:00.000Z", error: FAILED }] })] } : entry);
test("a later pass that did not finish is said beside the views, with its own Try again, while the views stay the step", () => {
  const views = filmPlaceViews({ artifacts: artifacts(), readings: { "loc-vault": reading() }, placeNames: NAMES });
  const step = filmNextStep({ stages: timingFailed, question: null, tab: "references", placeViews: views });
  assert.deepEqual([step.stage, step.title, step.primary.action.kind], ["film-design-angles", "Draw more angles of your places", "draw-angles"], "the views stay the step");
  assert.deepEqual(step.alsoFailed, [{ line: "Scene timing didn't finish: No usable answer in 3 attempts and 3 repairs.",
    press: { label: "Try again", action: { kind: "run", stage: "film-scenes", key: "", fresh: true } } }]);
  const locked = timingFailed.map((entry) => entry.stage === "film-scenes" ? { ...entry, keys: [{ ...entry.keys[0], locked: true }] } : entry);
  assert.equal(filmNextStep({ stages: locked, question: null, tab: "references", placeViews: views }).alsoFailed[0].press, null, "a locked stage is said, not pressed");
  /* While another pass runs meanwhile, the line stays. */
  const running = [...timingFailed.filter((entry) => entry.stage !== "film-blocking"), stageRow("film-blocking", [key({ status: "running", jobs: [{ id: "b", status: "running", createdAt: "2026-11-20T22:11:00.000Z" }] })])];
  assert.equal(filmNextStep({ stages: running, question: null, tab: "references", placeViews: views }).alsoFailed.length, 1);
  /* With the views done, the failure is the step itself, as before. */
  assert.equal(filmNextStep({ stages: timingFailed, question: null, tab: "references", placeViews: null }).title, "Scene timing didn't finish");
  assert.equal(filmNextStep({ stages: STAGES, question: null, tab: "references", placeViews: views }).alsoFailed, undefined, "nothing failed, nothing said");
});

test("mounted, a failed later pass beside the views is retried with its own press, and the views stay the step", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth: Four Seasons", kind: "visual", targetDurationSeconds: 180 };
  const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "" }] } } };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: timingFailed, proofs: [], proofAuthorizations: [], preference: null, error: null, story, assets: null, artifacts: artifacts() } };
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    const method = init.method ?? "GET";
    if (method !== "GET") { writes.push({ method, path, body: JSON.parse(init.body) }); return Response.json({ planningJobId: "j2" }, { status: 202 }); }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/locations/loc-vault/angles") return Response.json(reading());
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/use-location-angles",
    "@/components/director/film-next-step", "@/components/director/film-cast-gallery", "@/components/locations/location-studio"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const { directorProgram } = await import("@/lib/director/program");
  let refreshes = 0;
  const table = { current: true, stages: timingFailed, error: null, build: null, refresh: async () => { refreshes++; } };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: timingFailed }), tab: "references", onNavigate() {} } }), {});
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  let tree = await settle();
  assert.equal(renderedNodes(tree, (node) => node.type === "h2" && flat(node) === "Draw more angles of your places").length, 1, "the views are the step");
  const aside = renderedNodes(tree, (node) => node.props?.["data-film-step-also-failed"] === "")[0];
  assert.ok(aside, flat(tree).slice(0, 400));
  assert.equal(flat(aside), "Scene timing didn't finish: No usable answer in 3 attempts and 3 repairs. Try again");
  await clickRendered(renderedNodes(aside, (node) => node.type === "button" && flat(node) === "Try again")[0]);
  tree = await settle();
  assert.deepEqual(writes, [{ method: "POST", path: "/api/projects/film-p/planning/film-scenes/run", body: { key: "", fresh: true } }], "one Run of exactly the failed pass, a fresh take");
  assert.ok(refreshes >= 1, "the stage table is read again after the press");
});

/*
 * A PLACE WITH NO PICTURE DRAWS ITS PICTURE FIRST (owner's film, 2026-11-19). Every Film place is kept as a library
 * location made without an image, and the Director's suggested side and closer views are edits of that image. The place
 * read as "draw" because this machine could draw a reverse, the press sent the edits, and the route refused each with
 * "stone-farmhouse has no picture to edit yet"; the only way on was Canvas › Locations. Now the card's first press draws
 * the picture through the same establishing route with the exact request its Canvas studio sends, then the views.
 *
 * Break-tested 2026-11-19 on the Spark: with `filmPlaceViews` reading a place with no picture as "draw" whenever a lane is
 * offered (the old rule), both tests below fail: the state is "draw" and the press is the refused "draw-angles".
 */
const NEED = { drawing: false, request: { prompt: "sealed concrete room, wide cinematic establishing shot of the completely empty location", width: 1344, height: 768 }, refusal: null, error: null };

test("a place with no picture and edit views to draw asks for its picture first, with its Canvas studio's own request", () => {
  const at = (fields) => filmPlaceViews({ artifacts: artifacts(), placeNames: NAMES, readings: { "loc-vault": reading({ wide: null, picture: NEED, ...fields }) } });
  const rows = at({});
  assert.deepEqual(states(rows), [["LTX 2.5 Chamber", "picture", 0]], "never 'draw' while every suggested view is an edit of a picture it does not have");
  assert.deepEqual(rows[0].suggestions.map((angle) => angle.drawable), [false, false]);
  const step = filmAngleStep(rows, "references");
  assert.deepEqual([step.phase, step.title, step.primary.label], ["start", "Draw LTX 2.5 Chamber's picture", "Draw its picture · GPU · 1 still · about 2 min"]);
  assert.deepEqual(step.primary.action, { kind: "draw-pictures", pictures: [{ locationId: "loc-vault", placeName: "LTX 2.5 Chamber", ...NEED.request }] });
  const drawing = filmAngleStep(at({ picture: { ...NEED, drawing: true } }), "references");
  assert.deepEqual([drawing.phase, drawing.title, drawing.primary], ["working", "Drawing LTX 2.5 Chamber's picture…", null]);
  assert.equal(at({ picture: { ...NEED, error: "The Run failed on the GPU." } })[0].note, "The Run failed on the GPU.", "a failed picture says why and can be drawn again");
  assert.deepEqual(states(at({ picture: { ...NEED, request: null, refusal: "Its words do not fit." } })).map((row) => row[1]), ["unavailable"], "words that cannot be drawn never hold the Board back");
  /* Once its picture has landed, the views are the press. */
  const pictured = filmPlaceViews({ artifacts: artifacts(), placeNames: NAMES, readings: { "loc-vault": reading({ picture: null }) } });
  assert.equal(filmAngleStep(pictured, "references").primary.action.kind, "draw-angles");
  /* A place planned only for a reverse still gets its own picture first: its stills start from it (Four Seasons take 2:
     the forest path was never given one). Once its picture has landed, the reverse is drawn, by the lane that can. */
  const reverseOnly = { version: 1, places: [{ placeId: "ltx-2-5-chamber", angles: [{ id: "r1", kind: "reverse", toward: "the sealed entrance", from: null, facetId: null, why: "", instruction: "…" }] }] };
  const reverse = filmPlaceViews({ artifacts: artifacts(reverseOnly), placeNames: NAMES, readings: { "loc-vault": reading({ wide: null, picture: NEED }) } });
  assert.deepEqual(filmAngleStep(reverse, "references").primary.action, { kind: "draw-pictures", pictures: [{ locationId: "loc-vault", placeName: "LTX 2.5 Chamber", ...NEED.request }] });
  /* Take 2: with its reverse already picked into the film, the place still had no picture, and read "done". */
  const reverseKept = filmPlaceViews({ artifacts: artifacts(reverseOnly), placeNames: NAMES, readings: { "loc-vault": reading({ wide: null, picture: NEED,
    coverage: [kept("run-r", { kind: "reverse", view: "alternate", method: "draw", toward: "the sealed entrance", from: null })] }) } });
  assert.equal(reverseKept[0].state, "picture", "views in the film do not give the place its picture");
  const reversePictured = filmPlaceViews({ artifacts: artifacts(reverseOnly), placeNames: NAMES, readings: { "loc-vault": reading({ picture: null }) } });
  assert.deepEqual(filmAngleStep(reversePictured, "references").primary.action, { kind: "draw-angles", draws: [{ locationId: "loc-vault", kind: "reverse", toward: "the sealed entrance", from: null }] });
});

test("mounted, the card draws the place's picture through the establishing route, waits for it, then offers its views", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", targetDurationSeconds: 180 };
  const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "" }] } } };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, story, assets: null, artifacts: artifacts() } };
  let current = reading({ wide: null, picture: NEED });
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    const method = init.method ?? "GET";
    if (method !== "GET") {
      writes.push({ method, path, body: JSON.parse(init.body) });
      current = reading({ wide: null, picture: { ...NEED, drawing: true } });
      return Response.json({ location: { id: "loc-vault", promptId: "run-picture" }, promptId: "run-picture" }, { status: 202 });
    }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/locations/loc-vault/angles") return Response.json(current);
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/use-location-angles",
    "@/components/director/film-next-step", "@/components/director/film-cast-gallery", "@/components/locations/location-studio"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const { refreshLocationAngles } = await runtime.load("@/components/director/use-location-angles");
  const { directorProgram } = await import("@/lib/director/program");
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: STAGES }), tab: "references", onNavigate() {} } }), {});
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  let tree = await settle();
  const button = (label) => renderedNodes(tree, (node) => node.type === "button" && flat(node) === label)[0];
  assert.ok(button("Draw its picture · GPU · 1 still · about 2 min"), flat(tree).slice(0, 400));
  const words = renderedNodes(tree, (node) => node.props?.["data-location-picture-words"] === "")[0];
  assert.match(flat(words), /The words its picture is drawn from sealed concrete room, wide cinematic establishing shot/, "the exact words are on the page before the press");
  assert.equal(button("Yes, draw them · GPU · 2 stills · about 4 min"), undefined, "no views press while the picture they edit is missing");
  button("Draw its picture · GPU · 1 still · about 2 min").props.onClick();
  tree = await settle();
  assert.deepEqual(writes, [{ method: "POST", path: "/api/locations/loc-vault/render", body: NEED.request }],
    "one establishing Run with exactly its studio's request, and nothing sent to the views route");
  assert.equal(renderedNodes(tree, (node) => node.type === "h2" && flat(node) === "Drawing LTX 2.5 Chamber's picture…").length, 1);
  current = reading({ picture: null });
  await refreshLocationAngles(["loc-vault"]);
  tree = await settle();
  assert.ok(button("Yes, draw them · GPU · 2 stills · about 4 min"), "with its picture landed, its views are the next press");
});

/* film-design-place@5 (2026-11-19): an open meadow's side view was drawn with the room wording and grew a wall. */
test("a place designed as exterior has its suggested views drawn with the outdoor words; one that states none is drawn as before", () => {
  const outdoors = artifacts().map((entry) => entry.id === "pa" ? { ...entry, content: { ...entry.content, setting: "exterior" } } : entry);
  const rows = filmPlaceViews({ artifacts: outdoors, placeNames: NAMES, readings: { "loc-vault": reading({ picture: null }) } });
  assert.ok(rows[0].suggestions.length > 0 && rows[0].suggestions.every((angle) => angle.setting === "exterior"));
  assert.equal(rows[0].setting, "exterior", "the row carries it, and its studio's own angles start there (take 5)");
  const press = filmAngleStep(rows, "references").primary.action;
  assert.equal(press.kind, "draw-angles");
  assert.ok(press.draws.every((draw) => draw.setting === "exterior"), JSON.stringify(press.draws));
  const unstated = filmPlaceViews({ artifacts: artifacts(), placeNames: NAMES, readings: { "loc-vault": reading({ picture: null }) } });
  assert.ok(filmAngleStep(unstated, "references").primary.action.draws.every((draw) => !Object.hasOwn(draw, "setting")), "a place designed before reads as it did");
  assert.equal(Object.hasOwn(unstated[0], "setting"), false);
});

/*
 * A LATER REVIEW HELD BESIDE THE VIEWS (wave 2 PT3; the evaluation's F11: with the views open the card showed only them,
 * the panel offered the timing's Accept for the same draft, and a blocked shot list's "Accept anyway…" sat behind drawing
 * the views on the GPU). The views stay the step and its press; the question's own review is held beside them.
 * Break-test: with the views returned without `alsoReview`, the first, the fourth and the fifth tests below fail.
 */
const SHOTS = "scene-1";
const PT3_STAGES = (shots = { status: "draft", draftIds: ["shots-2"] }, extra = []) => [...STAGES.filter((entry) => entry.stage !== "film-scenes"),
  stageRow("film-scenes", [accepted("scenes-1")]), stageRow("film-blocking", [accepted("blocking-1", { key: SHOTS })], true), stageRow("film-shots", [key({ key: SHOTS, ...shots })], true), ...extra];
const shotsQuestion = (fields = {}) => ({ binding: { messageId: "q-shots", projectId: "film-p", stage: "film-shots", key: SHOTS, artifactId: "shots-2", artifactVersion: 2, contentSha: SHA, inputsSha: SHA },
  options: [{ value: "accept", label: "Accept Film shots", detail: "", blockers: ["In shot 5, Bandwidth is in frame at “path”, which set-up 2C does not see."] }],
  blocked: true, status: "draft", allowedCommands: ["request-correction"], ...fields });
const CONT = [{ severity: "block", code: "CONT-PRESENT", path: "shots[4].continuity.cast[0]", message: "In shot 5, Bandwidth is in frame at “path”, which set-up 2C does not see." }];
const viewsOpen = () => filmPlaceViews({ artifacts: artifacts(), readings: { "loc-vault": reading() }, placeNames: NAMES });

test("with the views open, a blocked shot list is held beside them with its Fix and Accept anyway, and the views stay the step", () => {
  const step = filmNextStep({ stages: PT3_STAGES(), question: shotsQuestion(), questionFindings: CONT, tab: "references", placeViews: viewsOpen() });
  assert.deepEqual([step.stage, step.title, step.primary.action.kind], ["film-design-angles", "Draw more angles of your places", "draw-angles"], "the views stay the step and its press");
  assert.deepEqual([step.alsoReview.stage, step.alsoReview.phase, step.alsoReview.holdsQuestion, step.alsoReview.acceptAnyway],
    ["film-shots", "needs-change", true, { stage: "film-shots", artifactId: "shots-2", blocks: 1 }]);
  assert.equal(step.alsoReview.primary.action.kind, "director-fix");
  assert.match(step.alsoReview.body, /Pick your pictures above first; this can wait/);
});

test("with the views open, an unblocked scene timing is held beside them with its own accept", () => {
  const stages = [...STAGES.filter((entry) => entry.stage !== "film-scenes"), stageRow("film-scenes", [key({ status: "draft", draftIds: ["scenes-2"] })])];
  const question = { binding: { messageId: "q-scenes", projectId: "film-p", stage: "film-scenes", key: "", artifactId: "scenes-2", artifactVersion: 2, contentSha: SHA, inputsSha: SHA },
    options: [{ value: "accept", label: "Accept", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"] };
  const step = filmNextStep({ stages, question, questionContent: { version: 1, scenes: [] }, tab: "references", placeViews: viewsOpen() });
  assert.equal(step.title, "Draw more angles of your places");
  assert.equal(step.alsoReview?.primary.action.kind, "director-accept");
});

test("with the views open and a correction of the blocking running, no stale review is held; the body says it is being written", () => {
  const running = [...STAGES.filter((entry) => entry.stage !== "film-scenes"), stageRow("film-scenes", [accepted("scenes-1")]),
    stageRow("film-blocking", [key({ key: SHOTS, status: "running", draftIds: ["blocking-2"], jobs: [{ id: "b", status: "running", createdAt: "2026-11-23T13:50:00.000Z" }] })], true)];
  const question = { ...shotsQuestion(), binding: { ...shotsQuestion().binding, stage: "film-blocking", artifactId: "blocking-2" } };
  const step = filmNextStep({ stages: running, question, tab: "references", placeViews: viewsOpen() });
  assert.equal(step.alsoReview, undefined, "nothing offered for a draft the Director is rewriting");
  assert.match(step.body, /The Director is writing the blocking meanwhile/);
});

test("the panel finds the card's question in its held review, and only for the question's own stage", () => {
  const step = filmNextStep({ stages: PT3_STAGES(), question: shotsQuestion(), questionFindings: CONT, tab: "references", placeViews: viewsOpen() });
  assert.equal(filmQuestionOnPage(step, shotsQuestion()), "Shot list needs a small fix");
  assert.equal(filmQuestionOnPage(step, { binding: { ...shotsQuestion().binding, stage: "film-blocking" } }), null);
  assert.equal(filmQuestionOnPage(null, shotsQuestion()), null);
});

test("mounted, Accept anyway on the held shot list sends exactly the planning accept with the artist's reason, and the views stay the step", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth: Four Seasons", kind: "visual", targetDurationSeconds: 180 };
  const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "" }] } } };
  const stages = PT3_STAGES();
  const shots = { id: "shots-2", kind: "film.shots", key: SHOTS, status: "draft", stale: false, version: 2, content: { version: 1, plan: { shots: [] } }, findings: CONT };
  const snapshot = { messages: [], question: shotsQuestion(), summary: "", state: { planningStages: stages, proofs: [], proofAuthorizations: [], preference: null, error: null, story, assets: null,
    artifacts: [...artifacts(), shots] } };
  const writes = [], DROPPED = "The refresh you asked for, waiting for its pictures, was dropped: you accepted version 2.";
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    const method = init.method ?? "GET";
    if (method !== "GET") { writes.push({ method, path, body: JSON.parse(init.body) }); return Response.json({ artifact: { id: "shots-2" }, droppedKept: DROPPED }); }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/locations/loc-vault/angles") return Response.json(reading());
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/use-location-angles",
    "@/components/director/film-next-step", "@/components/director/film-cast-gallery", "@/components/locations/location-studio"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const { directorProgram } = await import("@/lib/director/program");
  const table = { current: true, stages, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: stages }), tab: "references", onNavigate() {} } }), {});
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  let tree = await settle();
  assert.equal(renderedNodes(tree, (node) => node.type === "h2" && flat(node) === "Draw more angles of your places").length, 1, "the views are the step");
  const held = renderedNodes(tree, (node) => node.props?.["data-film-step-also-review"] === "film-shots")[0];
  assert.ok(held, flat(tree).slice(0, 400));
  assert.match(flat(held), /^Also waiting for your review Shot list needs a small fix/);
  await clickRendered(renderedNodes(held, (node) => node.type === "button" && flat(node) === "Accept anyway…")[0]);
  tree = await settle();
  const box = renderedNodes(tree, (node) => node.type === "textarea" && node.props["aria-label"] === "Why these findings can stand")[0];
  box.props.onChange({ target: { value: "The path is visible from 2C in the drawn view." } });
  tree = await settle();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && flat(node) === "Accept with this reason")[0]);
  tree = await settle();
  assert.deepEqual(writes, [{ method: "POST", path: "/api/projects/film-p/planning/film-shots/accept", body: { artifactId: "shots-2", acknowledge: "The path is visible from 2C in the drawn view." } }]);
  /* The accept dropped a press kept for its picture: the card says so in the accept's own words (fix round 3, part 2 D). */
  const notice = renderedNodes(tree, (node) => node.props?.["data-film-step-notice"] !== undefined)[0];
  assert.equal(notice && flat(notice), DROPPED, "the accept's own sentence for the press it dropped");
});

test("mounted, the Director's panel beside that card folds its copy of the held review, so the two never show the same presses twice", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth: Four Seasons", kind: "visual", targetDurationSeconds: 180 };
  const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "" }] } } };
  const stages = PT3_STAGES();
  const shots = { id: "shots-2", kind: "film.shots", key: SHOTS, status: "draft", stale: false, version: 2, content: { version: 1, plan: { shots: [] } }, findings: CONT };
  const snapshot = { messages: [], question: shotsQuestion(), summary: "", state: { planningStages: stages, proofs: [], proofAuthorizations: [], preference: null, error: null, story, assets: null,
    artifacts: [...artifacts(), shots] } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    assert.equal(init.method ?? "GET", "GET", "the panel writes nothing here");
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (path === "/api/locations/loc-vault/angles") return Response.json(reading());
    if (path === "/api/projects/film-p") return Response.json({ project });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/use-location-angles",
    "@/components/director/asset-review", "@/components/director/film-cast-gallery", "@/components/director/character-reference-review"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const { directorProgram } = await import("@/lib/director/program");
  const filmCard = { stages, program: directorProgram(project, [], { planningStages: stages }), tab: "references" };
  const draw = (card) => () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {}, showHeader: false, filmCard: card } }), {});
  const settle = async (render) => { for (let i = 0; i < 10; i++) { render(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return render(); };
  const tree = await settle(draw(filmCard));
  /* The strip names the card's own title, with one button; every other answer waits, closed, under Other options. */
  const strip = renderedNodes(tree, (node) => node.props?.["data-director-now"] !== undefined)[0];
  assert.match(flat(strip), / Also under way|^(?:Your turn|Needs your help) /);
  const options = renderedNodes(tree, (node) => node.props?.["data-director-options"] !== undefined)[0];
  assert.equal(options.props.hidden, true, "closed");
  assert.ok(renderedButton(options, "Ask for this change"));
  const outside = renderedNodes(tree, (node) => node.type === "button" && /Ask for this change|Accept and continue|Create new location/.test(flat(node)))
    .filter((button) => !renderedNodes(options, (node) => node === button).length);
  assert.deepEqual(outside.map(flat), [], "no second set of the same presses in view");
});

/* Owner, 2026-12-04, on Canvas › Locations with "no image yet" on every place: "are they being created correctly?" */
test("a place's own picture is offered as soon as every place is accepted, before the props and the locations plan", () => {
  const rowsOf = artifacts().filter((row) => row.kind === "film.design.place"), both = { "loc-vault": reading({ wide: null, picture: NEED }), "loc-mu": reading({ wide: null, picture: NEED }, "loc-mu") };
  assert.deepEqual(filmAngleLocationIds(rowsOf), ["loc-mu", "loc-vault"]);
  const views = filmPlaceViews({ artifacts: rowsOf, placeNames: NAMES, readings: both });
  assert.deepEqual(views.map((row) => [row.placeName, row.state, row.early]), [["LTX 2.5 Chamber", "picture", true], ["Matrix Underworld", "picture", true]]);
  assert.equal(filmPlaceViews({ artifacts: rowsOf, placeNames: NAMES, readings: { "loc-vault": reading({ picture: null }), "loc-mu": reading({ picture: null }, "loc-mu") } }), null, "with pictures, nothing is asked until the plan");
  const stages = (props, place = accepted("pb", { key: "matrix-underworld" })) => [...STAGES.slice(0, 4), stageRow("film-design-place", [accepted("pa", { key: "ltx-2-5-chamber" }), place], true),
    stageRow("film-design-props", [key(props)]), stageRow("film-design-angles", [key({ status: "waiting-upstream" })]), stageRow("film-scenes", [key({ status: "waiting-upstream" })])];
  const at = (rows) => filmNextStep({ stages: rows, question: null, placeViews: views, tab: "references", placeNames: NAMES });
  const step = at(stages({ status: "ready" }));
  assert.deepEqual([step.title, step.primary.label, step.primary.action.kind], ["Draw your places", "Draw 2 pictures · GPU · 2 stills · about 4 min", "draw-pictures"]);
  assert.match(step.body, /^Your 2 places are saved in Canvas without a picture\./);
  const writing = at(stages({ status: "running", jobs: [{ id: "j", status: "running", createdAt: "2026-12-04T12:00:00Z" }] }));
  /* Owner, 2026-12-04: "if its generating why is draw 4 pictures showing". One thing at a time. */
  assert.deepEqual([writing.phase, writing.primary], ["working", null], "no draw press while the Director is at work");
  const asked = filmNextStep({ stages: stages({ status: "draft", draftIds: ["props-1"] }), placeViews: views, tab: "references", placeNames: NAMES,
    question: { binding: { messageId: "q", stage: "film-design-props", key: "", artifactId: "props-1" }, options: [], blocked: false, status: "draft", allowedCommands: ["accept-planning"] } });
  assert.deepEqual([asked.title, asked.alsoReview ?? null], ["Draw your places", null], "one thing to press");
  const drawing = filmPlaceViews({ artifacts: rowsOf, placeNames: NAMES, readings: { "loc-vault": reading({ wide: null, picture: { ...NEED, drawing: true } }), "loc-mu": reading({ wide: null, picture: { ...NEED, drawing: true } }, "loc-mu") } });
  const under = filmNextStep({ stages: stages({ status: "running", jobs: [{ id: "j", status: "running", createdAt: "2026-12-04T12:00:00Z" }] }), question: null, placeViews: drawing, tab: "references", placeNames: NAMES });
  assert.match(under.title, /^Drawing your places/); assert.equal(under.primary, null);
  assert.notEqual(at(stages({ status: "waiting-upstream" }, key({ key: "matrix-underworld", status: "ready" }))).title, "Draw your places", "a place still to write comes first");
});

/* Owner's film, 2026-12-04, all 16 pictures looked at: every side view held up; most close-ups did not. */
test("with the pictures drawn, one press puts the side views in the film and leaves every close-up to be chosen by looking", () => {
  const picks = [{ kind: "side", runId: "a", sha256: "1" }, { kind: "closer", runId: "b", sha256: "2" }, { kind: "side", runId: "c", sha256: "3" }];
  const step = filmAngleStep([row("pick", { toPick: 3, picks })], "references");
  assert.deepEqual([step.ask, step.primary.label], ["Shall I put the side views in your film?", "Yes, use the 2 side views"]);
  assert.deepEqual(step.primary.action, { kind: "pick-angles", picks: [{ locationId: "loc-vault", runId: "a", sha256: "1" }, { locationId: "loc-vault", runId: "c", sha256: "3" }] });
  const closeUps = filmAngleStep([row("pick", { toPick: 1, picks: [picks[1]] })], "references");
  assert.deepEqual([closeUps.ask, closeUps.primary], [undefined, null], "a close-up is never taken by one press");
});
