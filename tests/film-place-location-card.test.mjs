/**
 * A PLACE'S LOCATION IS CHOSEN ON THE CARD (owner, 2026-11-17, a screenshot of the References card: "The places in your
 * film · Continue when they read right" with only Change something, while the choice it was waiting on, Reuse Circuit
 * Vault or Create new location, sat in the Director's panel beside a second Request changes). Every Film place is bound
 * to a Canvas location before it can be accepted; the card now offers that choice itself, names the place as the story
 * does, and the panel folds its own copy of a question the card holds under one line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmNextStep } from "@/lib/director/film-next-step";
import { directorProgram } from "@/lib/director/program";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const STAGES = [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("cast-6")]),
  row("film-design-place", [key({ key: "ltx-2-5-chamber", status: "draft", draftIds: ["place-1"] }), key({ key: "matrix-underworld" })], true), row("film-design-props", [key({ status: "waiting-upstream" })])];
const VAULT = { id: "loc-vault", name: "Circuit Vault", parentId: null, description: "A vault of humming server racks.", image: { filename: "vault.png", subfolder: "location-library/loc-vault", type: "output" },
  sourceSha: "v".repeat(64), imageSha256: "i".repeat(64), byteLength: 100, reason: "shared words" };
const HALL = { ...VAULT, id: "loc-hall", name: "Data Hall", image: null, sourceSha: "h".repeat(64) };
const WORLD = { id: "loc-mu", name: "Matrix Underworld", sourceSha: "w".repeat(64) };
const PARAGRAPH = "A sealed, frozen data chamber behind a fractal gate, its walls of frozen logic.";
const question = (fields = {}) => ({ binding: { messageId: "q-place", projectId: "film-p", stage: "film-design-place", key: "ltx-2-5-chamber", artifactId: "place-1", artifactVersion: 1, contentSha: "c", inputsSha: "i" },
  options: [{ value: "accept", label: "Accept Film places", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["request-correction", "select-location", "create-location"],
  title: "Film places · version 1 · your review", locationChoice: { placeId: "ltx-2-5-chamber", name: "ltx-2-5-chamber", paragraph: PARAGRAPH, selected: null, candidates: [VAULT, HALL], worlds: [WORLD] }, ...fields });
const NAMES = { "ltx-2-5-chamber": "LTX 2.5 Chamber", "matrix-underworld": "Matrix Underworld" };
const at = (asked, fields = {}) => filmNextStep({ stages: STAGES, question: asked, tab: "references", placeNames: NAMES, ...fields });

test("a place reads as one sentence with one press that keeps it and goes on; a library location is chosen with the Director's own commands", () => {
  const view = at(question());
  assert.deepEqual([view.phase, view.title, view.primary.label, view.holdsQuestion], ["review", "LTX 2.5 Chamber", "Yes, next place", true]);
  assert.deepEqual(view.primary.action.command, { kind: "create-location", binding: question().binding, continueTextPlanning: true });
  const linked = question({ locationChoice: { ...question().locationChoice, worlds: [{ ...WORLD, connected: true }] } });
  assert.deepEqual(at(linked, { questionContent: { setting: "exterior" } }).primary.action.command, { kind: "create-location", binding: question().binding, continueTextPlanning: true }, "a path between two places outdoors puts neither inside the other");
  assert.deepEqual(at(linked, { questionContent: { setting: "interior" } }).primary.action.command,
    { kind: "create-location", binding: question().binding, continueTextPlanning: true, parentId: "loc-mu", parentSourceSha: WORLD.sourceSha }, "in the world its door leads to");
  assert.equal(view.body, `${PARAGRAPH} It is saved as a location in your library, so it looks the same in every shot.`);
  assert.deepEqual(view.lines, [PARAGRAPH]);
  assert.deepEqual(view.location.candidates.map((candidate) => candidate.name), ["Circuit Vault", "Data Hall"]);
  assert.deepEqual(view.location.select(VAULT), { kind: "director-command", text: "Use Circuit Vault for LTX 2.5 Chamber; save a new unaccepted draft.",
    command: { kind: "select-location", binding: question().binding, locationId: "loc-vault", sourceSha: VAULT.sourceSha } });
  assert.deepEqual(view.location.create(WORLD).command, { kind: "create-location", binding: question().binding, parentId: "loc-mu", parentSourceSha: WORLD.sourceSha });
  assert.deepEqual(view.location.create(null).command, { kind: "create-location", binding: question().binding });
  assert.equal(at(question({ allowedCommands: ["request-correction"] })).location.select, null, "a choice the question does not allow is not offered");
});

test("once chosen, the place is accepted from the card with the ordinary accept", () => {
  const view = at(question({ allowedCommands: ["accept-planning", "request-correction", "select-location"], locationChoice: { ...question().locationChoice, selected: VAULT } }));
  assert.deepEqual([view.phase, view.title, view.holdsQuestion], ["review", "LTX 2.5 Chamber", true]);
  assert.equal(view.body, "Kept as Circuit Vault in your library.");
  assert.deepEqual(view.primary, { label: "Yes, next place", action: { kind: "director-accept" } });
  const bare = at(question({ allowedCommands: ["accept-planning"], locationChoice: { ...question().locationChoice, selected: HALL } }));
  assert.match(bare.body, /its picture is drawn later, after the props/);
});

/* ------------------------------------------------------------------ mounted */

function browser(context) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
}
const project = () => ({ ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", targetDurationSeconds: 180, brief: "", treatment: "She finds it.",
  directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: "s".repeat(64), sourceSha: "s".repeat(64), userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-17T09:00:00.000Z", planningJobId: "j" } });
const snapshot = { messages: [], question: question(), summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null,
  artifacts: [{ id: "place-1", kind: "film.design.place", key: "ltx-2-5-chamber", status: "draft", version: 1, stale: false, content: { id: "ltx-2-5-chamber", paragraph: PARAGRAPH }, findings: [] }],
  story: { sourceSha: "s".repeat(64), proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null,
    content: { title: "T", outline: "O", characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "", libraryId: "loc-mu" }] } } } } };
function routes(context, film, read = snapshot) {
  const posts = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") { posts.push({ path, body: JSON.parse(init.body) }); return Response.json({ error: "recorded" }, { status: 409 }); }
    if (path === "/api/projects/film-p/director") return Response.json({ ...read, project: film });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (path === "/api/projects/film-p") return Response.json({ project: film });
    assert.fail(`unexpected GET ${path}`);
  });
  return posts;
}
const settle = async (runtime, draw) => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };

test("mounted, the card shows the library location with its picture; Use this location and Make it a new location send the Director's own commands for that exact draft", async (context) => {
  browser(context);
  const film = project(), posts = routes(context, film);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project: film, table, program: directorProgram(film, [], { planningStages: STAGES }), tab: "references", onNavigate() {} } }), {});
  const tree = await settle(runtime, draw);
  const choice = renderedNodes(tree, (node) => node.props?.["data-film-location-choice"] !== undefined)[0];
  assert.ok(choice, "the location choice is on the card");
  assert.match(flat(tree), /LTX 2\.5 Chamber A sealed, frozen data chamber/);
  assert.ok(renderedNodes(renderedNodes(tree, (node) => node.props?.["data-film-step-more"] !== undefined)[0], (node) => node === choice).length, "the library choice is one press away, under the one button");
  assert.ok(renderedNodes(choice, (node) => node.type === "img").some((node) => String(node.props.src).includes("vault.png")));
  const fold = renderedNodes(choice, (node) => node.type === "details")[0];
  const folded = renderedNodes(fold, (node) => node.type === "button");
  const use = renderedNodes(choice, (node) => node.type === "button" && flat(node) === "Use this location").filter((button) => !folded.includes(button));
  assert.equal(use.length, 1, "only the recommended location is in view; the others are folded");
  assert.match(flat(renderedNodes(fold, (node) => node.type === "summary")[0]), /Other locations in your library · 1/);
  use[0].props.onClick();
  let tree2 = await settle(runtime, draw);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, "/api/projects/film-p/director");
  assert.deepEqual(posts[0].body.command, { kind: "select-location", binding: question().binding, locationId: "loc-vault", sourceSha: VAULT.sourceSha });
  assert.equal(posts[0].body.replyToMessageId, "q-place");
  const world = renderedNodes(tree2, (node) => node.type === "select" && /World for the new LTX 2\.5 Chamber location/.test(String(node.props["aria-label"])))[0];
  world.props.onChange({ target: { value: "loc-mu" } });
  tree2 = await settle(runtime, draw);
  renderedNodes(tree2, (node) => node.type === "button" && flat(node) === "Make it a new location · no GPU")[0].props.onClick();
  await settle(runtime, draw);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1].body.command, { kind: "create-location", binding: question().binding, parentId: "loc-mu", parentSourceSha: WORLD.sourceSha });
});

/* Owner decision C (2026-11-23): an inside starts in its building's world, and the card says what its picture is drawn from. */
test("mounted, a new location starts in the world its door leads to, marked, and says when that world has no look", async (context) => {
  browser(context);
  const FARM = { id: "loc-farm", name: "Stone Farmhouse", sourceSha: "f".repeat(64), look: false, connected: true };
  const film = project(), asked = question({ locationChoice: { ...question().locationChoice, candidates: [], worlds: [FARM, { ...WORLD, look: true }] } });
  const posts = routes(context, film, { ...snapshot, question: asked });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project: film, table, program: directorProgram(film, [], { planningStages: STAGES }), tab: "references", onNavigate() {} } }), {});
  let tree = await settle(runtime, draw);
  const select = renderedNodes(tree, (node) => node.type === "select" && /World for the new LTX 2\.5 Chamber location/.test(String(node.props["aria-label"])))[0];
  assert.equal(select.props.value, "loc-farm", "the world its door leads to is chosen");
  assert.deepEqual(renderedNodes(select, (node) => node.type === "option").map(flat), ["no world", "Stone Farmhouse · where its door leads", "Matrix Underworld"]);
  const note = () => flat(renderedNodes(tree, (node) => node.props?.["data-film-location-world-note"] !== undefined)[0]);
  assert.equal(note(), "Its picture is drawn later, after the props, from its own words only: Stone Farmhouse has no world look to share its material and light.");
  renderedNodes(tree, (node) => node.type === "button" && flat(node) === "Make it a new location · no GPU")[0].props.onClick();
  tree = await settle(runtime, draw);
  assert.deepEqual(posts.at(-1).body.command, { kind: "create-location", binding: asked.binding, parentId: "loc-farm", parentSourceSha: FARM.sourceSha }, "the Director's own create-location, in that world");
  select.props.onChange({ target: { value: "loc-mu" } });
  tree = await settle(runtime, draw);
  assert.equal(note(), "Its picture is drawn later, after the props, from its own words and Matrix Underworld's look.");
});

test("mounted, the Director's panel folds a question the card holds under one line, with its presses only inside the fold", async (context) => {
  browser(context);
  const film = project();
  routes(context, film);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/asset-review",
    "@/components/director/film-cast-gallery", "@/components/director/pitch-look-board", "@/components/director/character-reference-review"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const filmCard = { stages: STAGES, program: directorProgram(film, [], { planningStages: STAGES }), tab: "references" };
  const draw = (card) => () => runtime.render(() => ({ type: DirectorChat, props: { project: film, selectedShot: null, onClearSelection() {}, onProjectUpdated() {}, showHeader: false, filmCard: card } }), {});
  const tree = await settle(runtime, draw(filmCard));
  /* The strip asks the card's own question, with one answer; every other answer waits, closed, under its No. */
  const strip = renderedNodes(tree, (node) => node.props?.["data-director-now"] !== undefined)[0];
  assert.match(flat(strip), /^Your turn Is this how you picture LTX 2\.5 Chamber\? Read it on the page first\. Yes, next place No, show me my options/);
  const options = renderedNodes(tree, (node) => node.props?.["data-director-options"] !== undefined)[0];
  assert.equal(options.props.hidden, true, "closed");
  assert.ok(renderedButton(options, "Ask for this change"));
  const outside = renderedNodes(tree, (node) => node.type === "button" && /Ask for this change|Accept and continue|Create new location/.test(flat(node)))
    .filter((button) => !renderedNodes(options, (node) => node === button).length);
  assert.deepEqual(outside.map(flat), [], "no second set of the same presses in view");
  const without = await settle(runtime, draw(null));
  assert.match(flat(renderedNodes(without, (node) => node.props?.["data-director-now"] !== undefined)[0]), /^Needs your help|^Your turn/, "without the card on the page the panel asks by itself");
  assert.equal(renderedNodes(without, (node) => node.type === "button" && flat(node) === "Ask for this change").length, 1);
});

/* Owner, 2026-12-04: "I cannot select the other looks to see what its reads". */
test("mounted, any place can be read before this one is approved, and reading another never offers to approve it", async (context) => {
  browser(context);
  const look = { chosen: "A", pitches: [{ letter: "A", keyFrames: [], places: [{ id: "ltx-2-5-chamber", name: "LTX 2.5 Chamber" }, { id: "matrix-underworld", name: "Matrix Underworld" }] }] };
  const film = project(), posts = routes(context, film, { ...snapshot, state: { ...snapshot.state, artifacts: [...snapshot.state.artifacts, { id: "look", kind: "film.look", key: "", status: "accepted", content: look },
    { id: "place-2", kind: "film.design.place", key: "matrix-underworld", status: "draft", version: 1, stale: false, findings: [], content: { paragraph: "Tunnels of data run under the city.", furniture: ["iron stair"] } }] } });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project: film, table, program: directorProgram(film, [], { planningStages: STAGES }), tab: "references", onNavigate() {} } }), {});
  let tree = await settle(runtime, draw);
  const button = (label) => renderedNodes(tree, (node) => node.type === "button" && flat(node) === label)[0];
  assert.ok(button("Yes, next place"));
  const opened = renderedNodes(tree, (node) => node.props?.["data-film-step-lines"] !== undefined)[0], fold = renderedNodes(tree, (node) => node.props?.["data-film-step-more"] !== undefined)[0];
  assert.match(flat(opened), /A sealed, frozen data chamber/); assert.equal(renderedNodes(fold, (node) => node === opened).length, 0, "the place in hand shows its words too, not behind a link");
  renderedNodes(tree, (node) => node.type === "button" && /^Matrix Underworld/.test(flat(node)))[0].props.onClick();
  tree = await settle(runtime, draw);
  assert.match(flat(tree), /Matrix Underworld You're reading Matrix Underworld\. You approve it when its turn comes\./);
  assert.match(flat(tree), /Place 2 of 2/);
  assert.match(flat(tree), /Tunnels of data run under the city\./); assert.match(flat(tree), /iron stair/);
  assert.equal(button("Yes, next place"), undefined, "nothing here approves the place being read, or another by mistake");
  button("Back to LTX 2.5 Chamber").props.onClick();
  tree = await settle(runtime, draw);
  assert.ok(button("Yes, next place"));
  assert.deepEqual(posts, [], "reading writes nothing");
});
