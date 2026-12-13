/**
 * THE PROJECT ROSTER (#148): people and places for the whole piece, brought in
 * from the library through the existing from-library owner, and put in scenes
 * through the existing scene-cast owner, one explicit action at a time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";

const headshot = { filename: "proof-headshot-1.png", subfolder: "character-library/zero", type: "output" };
const zero = {
  id: "zero", name: "Zero", description: "a wisp", image: headshot, views: { headshot },
  sourceArtifact: { ref: headshot, artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64), byteLength: 1, provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-04T00:00:00.000Z" },
};
const bandwidth = { id: "bw", name: "Bandwidth", description: "a signal", image: null, views: {}, sourceArtifact: null };
const beach = { id: "beach", name: "Neon Beach", description: "night sand", image: { filename: "beach.png", subfolder: "location-library/beach", type: "output" }, promptId: null };
const card = (o) => ({ id: `card-${o.officialId}`, role: "", description: "", picture: "", status: "kept", proofConceptId: null, createdAt: "", updatedAt: "", ...o });
const panel = (id, sceneNumber) => ({ id, order: 0, sceneNumber, beat: "b", sketchPrompt: "p", seed: 1, camera: "static", subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "" });
const board = (o = {}) => ({ version: 1, id: "board", title: "Board", panels: [], casting: [], createdAt: "", updatedAt: "", ...o });

async function roster(context, project, handler, { mountEffects = false } = {}) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return handler(call);
  });
  const runtime = await componentRuntime({ mountEffects, clientModules: ["@/components/references/project-roster"] });
  context.after(() => runtime.dispose());
  const { ProjectRoster } = await runtime.load("@/components/references/project-roster");
  const state = { project, updates: [], planningStamp: 0 };
  const draw = () => runtime.render(ProjectRoster, { project: state.project, characters: [zero, bandwidth], locations: [beach], planningStamp: state.planningStamp, onProjectUpdated: next => { state.updates.push(next); state.project = next; } });
  /* Draw, run the effects (the Director's places are read in one), and draw what they set. */
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  return { draw, settle, requests, state };
}
const control = (tree, label) => renderedNodes(tree, n => n.props["aria-label"] === label)[0];

test("adding a library person opens the board if needed, uses the from-library owner, and shows the stored project", async context => {
  const project = { ...mkProject([]), castPolicy: "single" };
  const stored = { ...project, storyboardBoard: board({ casting: [card({ kind: "character", name: "Zero", officialId: "zero" })] }) };
  const client = await roster(context, project, call => {
    if (call.url.endsWith("/storyboard-board") && call.method === "POST") return Response.json({ board: board() }, { status: 201 });
    if (call.url.endsWith("/casting/from-library")) return Response.json({ outcome: "added", board: stored.storyboardBoard });
    if (call.url === "/api/projects/p") return Response.json({ project: stored });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = client.draw();
  const options = renderedNodes(control(tree, "Person from the library"), n => n.type === "option").map(renderedText);
  assert.ok(options.some(text => /Bandwidth\s*·\s*needs a confirmed identity/.test(text)), "an unready character is marked before it is chosen");
  control(tree, "Person from the library").props.onChange({ target: { value: "zero" } });
  await clickRendered(renderedButton(client.draw(), "Add person"));
  assert.deepEqual(client.requests.map(r => `${r.method} ${r.url}`), ["POST /api/projects/p/storyboard-board", "POST /api/projects/p/storyboard-board/casting/from-library", "GET /api/projects/p"]);
  assert.deepEqual(client.requests[1].body, { characterId: "zero" });
  tree = client.draw();
  assert.match(renderedText(control(tree, "People")), /Zero\s+identity confirmed/);
});

test("scene toggles and In every scene write only through the scene-cast owner, skipping scenes already cast", async context => {
  const casting = [card({ kind: "character", name: "Zero", officialId: "zero" })];
  const project = { ...mkProject([]), castPolicy: "single", storyboardBoard: board({ casting, panels: [panel("a", 1), panel("b", 2), panel("c", 3)], sceneCast: { "1": ["bw"], "2": ["zero"] } }) };
  const client = await roster(context, project, call => {
    assert.equal(call.url, "/api/projects/p/storyboard-board");
    assert.equal(call.method, "PATCH");
    const { sceneNumber, characterIds } = call.body.sceneCast;
    const current = client.state.project.storyboardBoard;
    return Response.json({ board: { ...current, sceneCast: { ...(current.sceneCast ?? {}), [String(sceneNumber)]: characterIds } } });
  });
  let tree = client.draw();
  const scenes = control(tree, "Scenes with Zero");
  assert.deepEqual(renderedNodes(scenes, n => n.type === "button" && /^Scene/.test(renderedText(n).trim())).map(n => n.props["aria-pressed"]), [false, true, false]);
  await clickRendered(renderedButton(scenes, "Scene 1"));
  assert.deepEqual(client.requests.at(-1).body, { sceneCast: { sceneNumber: 1, characterIds: ["bw", "zero"] } }, "adding keeps whoever is already in the scene");
  tree = client.draw();
  await clickRendered(renderedButton(control(tree, "Scenes with Zero"), "In every scene"));
  assert.deepEqual(client.requests.slice(1).map(r => r.body.sceneCast), [{ sceneNumber: 3, characterIds: ["zero"] }], "only the scene without Zero is written");
  tree = client.draw();
  assert.equal(renderedButton(control(tree, "Scenes with Zero"), "In every scene").props.disabled, true);
});

test("a piece where nobody appears offers places only, and a refused add is shown", async context => {
  const project = { ...mkProject([]), castPolicy: "none", storyboardBoard: board() };
  const client = await roster(context, project, call => {
    if (call.url.endsWith("/casting/from-library")) return Response.json({ error: "That record is on the board already." }, { status: 409 });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = client.draw();
  assert.match(renderedText(control(tree, "People")), /Nobody appears in this piece\./);
  assert.equal(control(tree, "Person from the library"), undefined);
  control(tree, "Place from the library").props.onChange({ target: { value: "beach" } });
  await clickRendered(renderedButton(client.draw(), "Add place"));
  assert.deepEqual(client.requests[0].body, { locationId: "beach" });
  tree = client.draw();
  assert.match(renderedText(tree), /on the board already/);
  assert.equal(client.state.updates.length, 0, "a refusal changes nothing shown as saved");
});

/* ------------------------------------------------ a Director board (2026-09-25) */

const { viewUrl } = await import("@/lib/api-client");
const art = (name) => ({ runId: `run-${name}`, ref: { filename: `${name}.png`, subfolder: "storyboard", type: "output" }, width: 1024, height: 576, sourceSha256: "a".repeat(64), settledAt: "" });
const planned = (id, order, sceneNumber, placeId, presence, drawn = null, extra = {}) => ({
  ...panel(id, sceneNumber), order, art: drawn,
  plan: { artifactId: "shots", slot: order, placeId, facetId: null, presence, composerVersion: "c", timing: "bars", composedSha256: "b".repeat(64), ...extra },
});
const castBw = { kind: "cast", characterId: "bw", wardrobe: "upper" };
const nobodyInShot = { kind: "none" };
/* Scenes 1 and 2 are all the Director's; scene 3 holds a hand panel, so its toggle stays. */
const directorPanels = [
  planned("p1", 0, 1, "the-wheel-bay", castBw, art("bay-with-her")),
  planned("p2", 1, 1, "the-wheel-bay", nobodyInShot, art("bay-empty")),
  planned("p3", 2, 2, "the-core-vault", { kind: "cast-distant", characterId: "bw" }),
  planned("p4", 3, 2, "the-core-vault", nobodyInShot, art("vault")),
  { ...panel("p5", 3), order: 4 },
  planned("p6", 5, 3, "the-core-vault", castBw, null, { artistEdits: ["sketchPrompt"] }),
];
const keyRow = (key, acceptedId, o = {}) => ({ key, status: "accepted", acceptedId, acceptedVersion: 1, acceptedOrigin: "brain", draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...o });
const PLACE_TABLE = { projectId: "p", stages: [
  { stage: "design-presence", kind: "design.presence", keys: [keyRow("", "presence-v1")] },
  { stage: "design-place", kind: "design.place", keys: [
    keyRow("the-wheel-bay", "bay-v2"),
    keyRow("the-core-vault", "vault-v1", { stale: true, status: "stale" }),
    keyRow("the-clay-bench", "clay-v1", { orphaned: true, stale: true, status: "stale" }),
  ] },
] };
const place = (name, timeOfDay, paragraph) => ({ id: "x", name, kind: "built", timeOfDay, paragraph, furniture: [], practicalLights: [], surfaces: ["dry"], allowedSections: [], facets: [], paletteGroupId: null });
const PLACE_VERSIONS = {
  "the-wheel-bay": [
    { id: "bay-v2", status: "accepted", content: place("The wheel bay", "night", "A brushed-steel workbench beside a chrome potter's wheel.") },
    { id: "bay-v1", status: "superseded", content: place("An earlier bay", "dawn", "Superseded words.") },
  ],
  "the-core-vault": [{ id: "vault-v1", status: "accepted", content: place("The core vault", "night", "A vault of humming server racks.") }],
  "the-clay-bench": [{ id: "clay-v1", status: "accepted", content: place("The clay bench", "day", "A bench from an earlier look.") }],
};
function planningAnswer(call) {
  if (call.method !== "GET") return null;
  const { pathname, searchParams } = new URL(call.url, "http://sandbox");
  if (pathname === "/api/projects/p/planning") return Response.json(PLACE_TABLE);
  if (pathname === "/api/projects/p/planning/design-place") {
    const key = searchParams.get("key");
    return Response.json({ stage: "design-place", kind: "design.place", key, versions: PLACE_VERSIONS[key] ?? [], jobs: [] });
  }
  return null;
}
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();

test("on a Director board the roster shows the Director's cast by its panels, its scenes as read-only, and the Director's places with the board's own drawing of each", async context => {
  const casting = [card({ kind: "character", name: "Bandwidth", officialId: "bw", role: "Cast by the Director in Presence." })];
  const project = { ...mkProject([]), castPolicy: "single", storyboardBoard: board({ casting, panels: directorPanels, updatedAt: "t1" }) };
  const client = await roster(context, project, call => {
    const answer = planningAnswer(call);
    if (answer) return answer;
    assert.equal(call.method, "PATCH", `unexpected ${call.method} ${call.url}`);
    const { sceneNumber, characterIds } = call.body.sceneCast;
    const current = client.state.project.storyboardBoard;
    return Response.json({ board: { ...current, sceneCast: { ...(current.sceneCast ?? {}), [String(sceneNumber)]: characterIds } } });
  }, { mountEffects: true });
  let tree = await client.settle();

  /* People: her card, counted by the panels the build casts from the plan (the edited p6 is the artist's now). */
  const people = control(tree, "People");
  assert.match(flat(people), /Bandwidth needs a confirmed identity planned in 2 panels/);
  assert.doesNotMatch(flat(people), /No one yet\./);
  assert.match(flat(people), /A person added here is not in the Director's panels until Presence casts them\./);
  const scenes = control(tree, "Scenes with Bandwidth");
  assert.deepEqual(renderedNodes(scenes, n => n.type === "button" && /^Scene/.test(flat(n))).map(flat), ["Scene 3"], "only the scene with a hand panel is a switch");
  const shown = renderedNodes(scenes, n => n.type === "span" && /^Scene \d$/.test(flat(n)));
  assert.deepEqual(shown.map(n => n.props["aria-label"]), ["Scene 1: in it, cast by the Director", "Scene 2: in it, cast by the Director"]);
  for (const chip of shown) {
    assert.equal(chip.props.onClick, undefined, "a Director scene has nothing to press");
    assert.equal(chip.props.title, "The Director casts these panels from Presence; change Presence to change who is in them.");
  }
  await clickRendered(renderedButton(scenes, "In every scene"));
  const patches = client.requests.filter(r => r.method === "PATCH");
  assert.deepEqual(patches.map(r => r.body.sceneCast), [{ sceneNumber: 3, characterIds: ["bw"] }], "In every scene writes only the scene the build reads a list for");
  tree = await client.settle();
  assert.equal(renderedButton(control(tree, "Scenes with Bandwidth"), "In every scene").props.disabled, true);

  /* Places: the two this pitch names, read at their accepted versions; the earlier look's place is not read at all. */
  const places = control(tree, "Places");
  assert.doesNotMatch(flat(places), /No places yet\./);
  const designed = control(tree, "Designed by the Director");
  const rows = renderedNodes(designed, n => n.type === "li");
  assert.equal(rows.length, 2);
  /* The picture leads each place card, and every card has the same rows (the grid lines them up by subgrid), empty or not. */
  for (const row of rows) assert.deepEqual([row.props.children].flat(Infinity).filter(child => child && typeof child === "object").map(child => child.props["data-row"]), ["picture", "name", "meta", "stale", "words"]);
  assert.equal(renderedNodes(designed, n => n.type === "ul")[0].props.style["--rows"], 5);
  assert.match(flat(rows[0]), /as drawn on the board, panel 2 The wheel bay night · 2 panels/);
  assert.match(flat(rows[1]), /as drawn on the board, panel 4 The core vault out of date night · 3 panels/);
  assert.deepEqual(renderedNodes(designed, n => n.type === "img").map(n => n.props.src), [
    viewUrl(directorPanels[1].art.ref, { width: 640 }),
    viewUrl(directorPanels[3].art.ref, { width: 640 }),
  ], "each place is shown by an empty drawing of it from the board, at the width its card now leads with");
  assert.match(flat(designed), /Designed in words\. The panels and stills draw it from these words\. It is not a library location, so a still is not offered its picture\./);
  assert.doesNotMatch(flat(designed), /The clay bench|An earlier bay/, "neither the orphaned place nor a superseded version is shown");
  assert.ok(!client.requests.some(r => r.url.includes("the-clay-bench")), "the orphaned place is not read");
});

test("a Director board whose Presence has not written the roster yet shows who its panels cast; a failed planning read is said and blanks nothing", async context => {
  const project = { ...mkProject([]), castPolicy: "single", storyboardBoard: board({ panels: directorPanels.slice(0, 4) }) };
  const client = await roster(context, project, call => {
    if (call.method === "GET" && call.url.startsWith("/api/projects/p/planning")) return Response.json({ error: "The planner store is being migrated." }, { status: 503 });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  }, { mountEffects: true });
  const tree = await client.settle();
  const people = control(tree, "People");
  assert.match(flat(people), /Bandwidth planned in 2 panels/);
  assert.match(flat(people), /not on this list yet/);
  assert.doesNotMatch(flat(people), /No one yet\./);
  const places = control(tree, "Places");
  assert.match(flat(places), /The Director's places could not be read: The planner store is being migrated\./);
  assert.match(flat(places), /No places yet\./);
  assert.ok(control(tree, "Place from the library"), "the rest of the roster still works");
});

test("the Director's places are read again when planning moves and the board does not: a place accepted beside the roster shows its new words", async context => {
  const table = structuredClone(PLACE_TABLE);
  const versions = structuredClone(PLACE_VERSIONS);
  const project = { ...mkProject([]), castPolicy: "single", storyboardBoard: board({ panels: directorPanels, updatedAt: "t1" }) };
  const client = await roster(context, project, call => {
    if (call.method !== "GET") throw new Error(`unexpected ${call.method} ${call.url}`);
    const { pathname, searchParams } = new URL(call.url, "http://sandbox");
    if (pathname === "/api/projects/p/planning") return Response.json(table);
    const key = searchParams.get("key");
    return Response.json({ stage: "design-place", kind: "design.place", key, versions: versions[key] ?? [], jobs: [] });
  }, { mountEffects: true });
  let tree = await client.settle();
  assert.match(flat(control(tree, "Designed by the Director")), /A brushed-steel workbench beside a chrome potter's wheel\./);

  /* The Places card accepts a new version of the wheel bay: the planning table moves, the project and its board do not. */
  table.stages.find(stage => stage.stage === "design-place").keys[0] = keyRow("the-wheel-bay", "bay-v3");
  versions["the-wheel-bay"] = [
    { id: "bay-v3", status: "accepted", content: place("The wheel bay", "dusk", "A low clay kiln glowing beside the potter's wheel.") },
    ...versions["the-wheel-bay"].map(version => ({ ...version, status: "superseded" })),
  ];
  const reads = client.requests.length;
  tree = await client.settle();
  assert.equal(client.requests.length, reads, "a redraw with nothing moved reads nothing");
  assert.match(flat(control(tree, "Designed by the Director")), /brushed-steel workbench/, "keyed on the board alone, the roster would stay here");

  client.state.planningStamp += 1;
  tree = await client.settle();
  const designed = flat(control(tree, "Designed by the Director"));
  assert.match(designed, /The wheel bay dusk · 2 panels/);
  assert.match(designed, /A low clay kiln glowing beside the potter's wheel\./);
  assert.doesNotMatch(designed, /brushed-steel workbench/);
  assert.equal(client.state.project.storyboardBoard.updatedAt, "t1", "without any board change");
});

test("a person the Director's panels cast, whose name a card on the board already holds, is said to be kept apart rather than offered a write that cannot add them", async context => {
  /* "Design a new one instead" left a proposal under the library's name; Presence adds no one beside it. */
  const redesign = card({ kind: "character", name: "Bandwidth", officialId: null, status: "proposed" });
  const project = { ...mkProject([]), castPolicy: "single", storyboardBoard: board({ casting: [redesign], panels: directorPanels.slice(0, 4) }) };
  const client = await roster(context, project, call => {
    if (call.method === "GET" && call.url.startsWith("/api/projects/p/planning")) return Response.json({ projectId: "p", stages: [] });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  }, { mountEffects: true });
  let people = flat(control(await client.settle(), "People"));
  assert.match(people, /Bandwidth planned in 2 panels/);
  assert.match(people, /A card named Bandwidth is on the board already ?, being designed anew in The cast and the places ?, so Presence does not add the library's Bandwidth beside it\. The Director's panels cast the library's Bandwidth until Presence casts someone else\./);
  assert.doesNotMatch(people, /Write onto the board again/, "pressing it would add no one");

  /* Made official under a new record of the same name: still apart, no longer "being designed". */
  client.state.project = { ...project, storyboardBoard: board({ casting: [{ ...redesign, officialId: "bw-glass", status: "kept" }], panels: directorPanels.slice(0, 4) }) };
  people = flat(control(await client.settle(), "People"));
  assert.match(people, /A card named Bandwidth is on the board already ?, so Presence does not add the library's Bandwidth beside it\./);
});
