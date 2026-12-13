/**
 * THE DRAFT IS READ ON THE CARD (owner, 2026-11-17, "i pressed it...": the props card said "The objects the story
 * needs. Continue when the list reads right." and showed no list). References folds the Director's version view under
 * Hand controls, so the card itself carries a plain reading of the props draft (each object, how big, where it
 * belongs, and the exact words it is drawn with) and of the cast draft, named as the story and the cast name them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmCastPlainLines, filmNextStep, filmPropsPlainLines } from "@/lib/director/film-next-step";
import { directorProgram } from "@/lib/director/program";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const STAGES = [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("cast-6")]),
  row("film-design-place", [accepted("place-a", { key: "ltx-2-5-chamber" }), accepted("place-b", { key: "matrix-underworld" })], true),
  row("film-design-props", [key({ status: "draft", draftIds: ["props-1"] })]), row("film-scenes", [key({ status: "waiting-upstream" })])];
/* The owner's props draft, as the Director wrote it (2026-11-17), shortened. */
const PROPS = { props: [
  { id: "ltx-2-5-artifact", kind: "object", phrase: "smooth obsidian cylinder resting on a stone base", sizeAnchor: "waist-high", allowedPlaceIds: ["ltx-2-5-chamber"], maxShare: 0.4, nearHead: "allowed" },
  { id: "fractal-gate", kind: "object", phrase: "interlocking charcoal stone panels with ice blue metallic seams", sizeAnchor: "head-high", allowedPlaceIds: ["matrix-underworld"], maxShare: 0.3, nearHead: "never" },
  { id: "loose-cable", kind: "object", phrase: "a frayed cable", sizeAnchor: "", allowedPlaceIds: ["ltx-2-5-chamber", "matrix-underworld"], maxShare: 0.1, nearHead: "never" }] };
const CAST = { embodiment: "human", people: [{ characterId: "char-bw", form: "a woman", pronoun: "she", relativeScale: "human", wardrobe: null }],
  nonPerson: [{ name: "LTX 2.5 Artifact", phrases: ["glowing with internal light"], renderedAs: "a smooth, obsidian cylinder" }] };
const PLACES = { "ltx-2-5-chamber": "LTX 2.5 Chamber", "matrix-underworld": "Matrix Underworld" };
const THINGS = { "ltx-2-5-artifact": "LTX 2.5 Artifact" };
const question = (fields = {}) => ({ binding: { messageId: "q-props", projectId: "film-p", stage: "film-design-props", key: "", artifactId: "props-1", artifactVersion: 1, contentSha: "c", inputsSha: "i" },
  options: [{ value: "accept", label: "Accept Film props", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"],
  title: "Film props · version 1 · your review", ...fields });

test("the props draft reads as each object, how big, where it belongs and its exact words, named as the story names it", () => {
  assert.deepEqual(filmPropsPlainLines(PROPS, { places: PLACES, things: THINGS }), [
    "LTX 2.5 Artifact (waist-high, in LTX 2.5 Chamber): “smooth obsidian cylinder resting on a stone base”",
    "Fractal gate (head-high, in Matrix Underworld): “interlocking charcoal stone panels with ice blue metallic seams”",
    "Loose cable (in LTX 2.5 Chamber and Matrix Underworld): “a frayed cable”",
  ]);
  assert.deepEqual(filmPropsPlainLines({ props: [] }), ["No props: nothing in the story recurs that needs its own design."]);
  assert.deepEqual(filmPropsPlainLines({ props: [{ id: "x", phrase: "a box", allowedPlaceIds: [] }] }), ["X (in no place yet): “a box”"]);
  assert.deepEqual(filmPropsPlainLines(null), []);
  assert.deepEqual(filmPropsPlainLines({ props: [{ id: 3 }, null] }), [], "a malformed entry is left out, never shown as words it does not have");
});

test("the cast draft reads as each person's form and wardrobe and each thing with what it is drawn as", () => {
  assert.deepEqual(filmCastPlainLines(CAST, { "char-bw": "Bandwidth" }), ["Bandwidth: a woman", "LTX 2.5 Artifact: drawn as a smooth, obsidian cylinder, glowing with internal light"]);
  assert.deepEqual(filmCastPlainLines({ people: [{ characterId: "char-x", form: "a man", wardrobe: "a grey coat" }], nonPerson: [{ name: "Lamp", renderedAs: "brass lamp" }] }),
    ["Someone in the cast: a man, wearing a grey coat", "Lamp: drawn as a brass lamp"]);
});

test("the props review on the card carries the list it asks the artist to read, with the ordinary accept", () => {
  const view = filmNextStep({ stages: STAGES, question: question(), questionContent: PROPS, tab: "references", placeNames: PLACES, thingNames: THINGS });
  assert.deepEqual([view.phase, view.title, view.linesLabel], ["review", "The props in your film", "What the Director wrote"]);
  assert.equal(view.lines.length, 3);
  assert.match(view.lines[0], /^LTX 2\.5 Artifact \(waist-high, in LTX 2\.5 Chamber\)/);
  assert.deepEqual(view.primary, { label: "Yes, divide my film into scenes", action: { kind: "director-accept" } });
  const elsewhere = filmNextStep({ stages: STAGES, question: question({ binding: { ...question().binding, artifactId: "other", stage: "film-scenes" } }), questionContent: PROPS, tab: "references" });
  assert.deepEqual(elsewhere.lines, [], "content bound to another stage's question is never read as the props");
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
  artifacts: [
    { id: "cast-6", kind: "film.design.presence", key: "", status: "accepted", version: 6, stale: false, content: CAST, findings: [] },
    { id: "props-1", kind: "film.design.props", key: "", status: "draft", version: 1, stale: false, content: PROPS, findings: [] }],
  story: { sourceSha: "s".repeat(64), proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null,
    content: { title: "T", outline: "O", characters: [{ name: "Bandwidth", role: "lead", design: "", libraryId: "char-bw" }],
      locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "", libraryId: "loc-mu" }] } } } } };
const settle = async (runtime, draw) => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };

test("mounted, the props card shows what the Director wrote, by name, above the question it asks", async (context) => {
  browser(context);
  const film = project();
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") assert.fail(`no write: ${path}`);
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project: film });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (path === "/api/projects/film-p") return Response.json({ project: film });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project: film, table, program: directorProgram(film, [], { planningStages: STAGES }), tab: "references", onNavigate() {} } }), {});
  const tree = await settle(runtime, draw);
  assert.match(flat(tree), /The props in your film/);
  const list = renderedNodes(tree, (node) => node.props?.["data-film-step-lines"] !== undefined)[0];
  assert.ok(list, "the list is on the card");
  assert.equal(list.props["aria-label"], "What the Director wrote");
  assert.deepEqual(renderedNodes(list, (node) => node.type === "li").map(flat), [
    "LTX 2.5 Artifact (waist-high, in LTX 2.5 Chamber): “smooth obsidian cylinder resting on a stone base”",
    "Fractal gate (head-high, in Matrix Underworld): “interlocking charcoal stone panels with ice blue metallic seams”",
    "Loose cable (in LTX 2.5 Chamber and Matrix Underworld): “a frayed cable”",
  ]);
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && flat(node) === "Yes, divide my film into scenes").length, 1);
});

/* Owner's film, 2026-12-04: "Prop satchel 01 (shoulder-height, in …)". */
test("a prop with only a record's name reads as the thing itself, and where it is", () => {
  const places = { a: "Fjord in spring", b: "Crag in summer", c: "Fjord in fall" };
  assert.deepEqual(filmPropsPlainLines({ props: [{ id: "prop-satchel-01", phrase: "weathered leather satchel", sizeAnchor: "shoulder-height", allowedPlaceIds: ["a", "b", "c"] }, { id: "prop-ice-01", phrase: "glacial ice chunks", sizeAnchor: "knee-level", allowedPlaceIds: ["a"] }] }, { places }),
    ["Weathered leather satchel · in every place", "Glacial ice chunks · in Fjord in spring"]);
});
