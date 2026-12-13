/**
 * REFERENCES, READ AS ONE MAP (owner, 2026-11-17: "the whole flow for References is very confusing for NEW users... its
 * feel all over the place! What did you do? cause it seems like nothing changed"). The stage showed the next-step card,
 * then a planning dock with its own Run and Accept, then a design panel offering three place drawings made for a look
 * the artist had since changed, then a roster saying "No one yet" for a film whose story casts Bandwidth. The board
 * under the card now says the four things References makes and where each one is, and every person and place the
 * story names with its own state; everything else folds under one closed "Hand controls".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmLookFixture } from "./film-design-fixture.mjs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmPlaceKey, filmReferencesView } from "@/lib/director/film-references";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const SHA = "b".repeat(64);
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: stage === "film-design-place", choosable: false, keysError: null, keys });
const accepted = (id) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1 });

/* The owner's film on 2026-11-17: Bandwidth from the library, Matrix Underworld from the library, LTX 2.5 Chamber new. */
const STORY = {
  title: "Bandwidth and the LTX 2.5 Pulse", outline: "She finds the artifact.",
  characters: [{ name: "Bandwidth", role: "A navigator of the Matrix Underworld", design: "A woman who moves through darkness.", libraryId: "bw-1" }],
  locations: [
    { name: "Matrix Underworld", description: "A deep, shifting network of data tunnels.", libraryId: "mu-1" },
    { name: "LTX 2.5 Chamber", description: "A sealed, frozen data chamber behind a fractal gate." },
  ],
};
const presence = (id, status, stale = false) => ({ id, kind: "film.design.presence", status, stale, version: 1,
  content: { embodiment: "photographic", people: [{ characterId: "bw-1", form: "a woman", pronoun: "she" }], nonPerson: [{ name: "LTX 2.5 Artifact", renderedAs: "smooth obsidian cylinder" }] } });
const tables = ({ cast, places = [key({ key: "ltx-2-5-chamber", status: "ready" }), key({ key: "matrix-underworld", status: "ready" })], props = key({ status: "waiting-upstream" }), angles = key({ status: "waiting-upstream" }) }) =>
  [row("film-design-style", [accepted("style-3")]), row("film-design-presence", [cast]), row("film-design-place", places), row("film-design-props", [props]), row("film-design-angles", [angles])];
const option = (index, status = "completed") => ({ conceptId: `c-${index}`, index, runId: `r-${index}`, status, ref: { filename: `p${index}.png`, subfolder: "concepts", type: "output" }, sourceSha: SHA, artSha256: null, byteLength: null, error: null });
const chamber = (fields = {}) => ({ cardId: "place-1", cardSha: SHA, kind: "place", name: "LTX 2.5 Chamber", role: "Story location", description: "", picture: "", officialId: null, selectedConceptId: null,
  reviewed: false, sourceArtifactSha256: null, candidates: [0, 1, 2].map((index) => option(index)), ...fields });
const reading = (fields = {}) => ({ binding: null, phaseId: "phase-1", cards: [chamber()], castNeeds: [], authorizations: [], carryForwardArtifactId: null, error: null, variants: [], ...fields });
const EARLIER = "Review and accept this exact Film direction and style before developing its assets.";

test("the owner's film after the look switch: the cast is out of date and leads, everything after it waits on it, and the old look's drawings are not offered", () => {
  const view = filmReferencesView({ story: STORY, stages: tables({ cast: key({ status: "draft", draftIds: ["cast-1"] }) }), artifacts: [presence("cast-1", "draft", true)], assets: reading({ error: EARLIER }) });
  assert.deepEqual(view.parts.map((part) => [part.name, part.tone, part.words]), [
    ["Cast", "attention", "Out of date: written before a change"],
    ["Places", "later", "After the cast"],
    ["Props", "later", "After the places"],
    ["New angles", "later", "After the props"],
    ["Pictures", "later", "After the new angles"],
  ]);
  assert.deepEqual(view.people.map((item) => [item.name, item.libraryId, item.state.words]), [["Bandwidth", "bw-1", "The cast is out of date: write it again above"]]);
  assert.deepEqual(view.places.map((item) => [item.name, item.key, item.libraryId, item.state.words]), [
    ["Matrix Underworld", "matrix-underworld", "mu-1", "From your library; written after the cast"],
    ["LTX 2.5 Chamber", "ltx-2-5-chamber", null, "New to this film; written after the cast"],
  ], "the chamber's three drawings were made for the earlier look, so the board never says to pick one");
  assert.deepEqual(view.things, [{ name: "LTX 2.5 Artifact", line: "Drawn as a smooth obsidian cylinder" }]);
});

test("once the cast is accepted the places lead, one place at a time, and the chamber's own drawings are offered only while they are current", () => {
  const cast = accepted("cast-2");
  const half = filmReferencesView({ story: STORY, stages: tables({ cast, places: [key({ key: "ltx-2-5-chamber", status: "draft", draftIds: ["place-1"] }), accepted("place-2")].map((entry, index) => ({ ...entry, key: ["ltx-2-5-chamber", "matrix-underworld"][index] })) }),
    artifacts: [presence("cast-2", "accepted")], assets: null });
  assert.deepEqual(half.parts.map((part) => [part.name, part.tone]), [["Cast", "done"], ["Places", "now"], ["Props", "later"], ["New angles", "later"], ["Pictures", "later"]]);
  assert.equal(half.parts[1].words, "1 of 2 accepted · the next waits for you to read it");
  assert.equal(half.people[0].state.words, "In the cast, as in your library");
  assert.deepEqual(half.places.map((item) => item.state.words), ["Written, on your library place", "Written, waiting for you to read it"]);

  const written = tables({ cast, places: [{ ...accepted("place-1"), key: "ltx-2-5-chamber" }, { ...accepted("place-2"), key: "matrix-underworld" }], props: accepted("props-1"), angles: accepted("angles-1") });
  const drawn = filmReferencesView({ story: STORY, stages: written, artifacts: [], assets: reading() });
  assert.deepEqual(drawn.parts.map((part) => [part.name, part.tone, part.words]).slice(4), [["Pictures", "now", "Drawn: pick one of each"]]);
  assert.equal(drawn.places[1].state.words, "Drawn: pick one");
  const drawing = filmReferencesView({ story: STORY, stages: written, artifacts: [], assets: reading({ cards: [chamber({ candidates: [option(0, "rendering"), option(1, "queued"), option(2, "queued")] })] }) });
  assert.equal(drawing.places[1].state.words, "Being drawn");
  const kept = filmReferencesView({ story: STORY, stages: written, artifacts: [], assets: reading({ cards: [chamber({ officialId: "loc-9" })], carryForwardArtifactId: "carry-1" }) });
  assert.deepEqual(kept.parts.map((part) => part.tone), ["done", "done", "done", "done", "done"]);
  assert.equal(kept.places[1].state.words, "Picture picked");
});

test("a part the Director is writing says so and is marked working, and a place key is its story name's slug", () => {
  const view = filmReferencesView({ story: STORY, stages: tables({ cast: key({ status: "running", jobs: [{ status: "running" }] }) }), artifacts: [], assets: null });
  assert.deepEqual([view.parts[0].tone, view.parts[0].words, view.parts[0].working], ["now", "The Director is writing it", true]);
  assert.equal(view.parts[1].working, undefined);
  assert.equal(view.people[0].state.words, "The Director is writing the cast");
  assert.equal(filmPlaceKey("LTX 2.5 Chamber"), "ltx-2-5-chamber");
  assert.equal(filmPlaceKey("  Matrix  Underworld! "), "matrix-underworld");
  assert.equal(filmReferencesView({ story: null, stages: [], artifacts: [], assets: null }), null, "no adopted story, no board");
});

/* ------------------------------------------------------------------ mounted */

test("mounted, the board shows her library portrait and both places, marks the part in hand, and has no button that runs or accepts anything", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual" };
  const stages = tables({ cast: key({ status: "draft", draftIds: ["cast-1"] }) });
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: stages, artifacts: [presence("cast-1", "draft", true)], proofs: [], proofAuthorizations: [], preference: null, error: null,
    story: { sourceSha: SHA, proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, content: STORY, roomPassId: null } }, assets: reading({ error: EARLIER }) } };
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") { writes.push(path); return Response.json({ error: "no writes" }, { status: 409 }); }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-references-board"] });
  context.after(() => runtime.dispose());
  const { FilmReferencesBoard } = await runtime.load("@/components/director/film-references-board");
  const went = [];
  const characters = [{ id: "bw-1", name: "Bandwidth", image: null, views: { headshot: { filename: "bw-head.png", subfolder: "character-library/bw-1", type: "output" } } }];
  const locations = [{ id: "mu-1", name: "Matrix Underworld", image: { filename: "mu.png", subfolder: "location-library/mu-1", type: "output" } }];
  const draw = () => runtime.render(() => ({ type: FilmReferencesBoard, props: { project, table: { current: true, stages, error: null, build: null, refresh: async () => {} }, characters, locations, onNavigate: (tab) => went.push(tab) } }), {});
  let tree;
  for (let i = 0; i < 6; i++) { tree = draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); }
  tree = draw();

  const parts = renderedNodes(tree, (node) => node.type === "li" && node.props?.["data-part"]);
  assert.deepEqual(parts.map((node) => node.props["data-part"]), ["cast", "places", "props", "angles", "pictures"]);
  assert.deepEqual(parts.filter((node) => node.props["aria-current"] === "step").map((node) => node.props["data-part"]), ["cast"]);
  assert.match(flat(parts[0]), /Its button is on the card above/);
  const images = renderedNodes(tree, (node) => node.type === "img").map((node) => String(node.props.src));
  assert.equal(images.length, 2, "her portrait and the library place; the new chamber has no picture yet");
  assert.ok(images.some((src) => src.includes("bw-head.png")) && images.some((src) => src.includes("mu.png")));
  const places = renderedNodes(tree, (node) => node.type === "li" && node.props?.["data-reference"] === "place");
  assert.equal(places.length, 2);
  assert.match(flat(places[1]), /Drawn in your look once it is written.*LTX 2\.5 Chamber.*New to this film.*New to this film; written after the cast/);
  const buttons = renderedNodes(tree, (node) => node.type === "button").map((node) => flat(node));
  assert.deepEqual(buttons, ["Swap someone or somewhere on Look →"], "the board runs and accepts nothing; its one button only opens Look");
  renderedNodes(tree, (node) => node.type === "button")[0].props.onClick();
  assert.deepEqual(went, ["look"]);
  assert.deepEqual(writes, []);
});

test("a written place says the library location it is kept as, the one the artist chose; and a thing already named with its article is not given a second", () => {
  const places = [{ ...accepted("place-2"), key: "ltx-2-5-chamber" }, { ...key({ key: "matrix-underworld", status: "running", jobs: [{ status: "running" }] }) }];
  const artifacts = [presence("cast-2", "accepted"), { id: "place-2", kind: "film.design.place", status: "accepted", version: 2, content: { id: "ltx-2-5-chamber", locationId: "loc-vault" } }];
  artifacts[0].content.nonPerson[0].renderedAs = "a smooth, obsidian cylinder";
  const view = filmReferencesView({ story: STORY, stages: tables({ cast: accepted("cast-2"), places }), artifacts, assets: null, locationNames: { "loc-vault": "Circuit Vault" } });
  const chamber = view.places.find((item) => item.name === "LTX 2.5 Chamber");
  assert.deepEqual([chamber.locationId, chamber.state.tone, chamber.state.words], ["loc-vault", "done", "Written · kept as Circuit Vault"]);
  assert.deepEqual([view.places[0].locationId, view.places[0].state.words], [null, "The Director is writing it"]);
  assert.deepEqual([view.parts[1].words, view.parts[1].working], ["1 of 2 accepted · the Director is writing the next", true]);
  assert.deepEqual(view.things, [{ name: "LTX 2.5 Artifact", line: "Drawn as a smooth, obsidian cylinder" }]);
});

test("with every person and place from the library there is nothing new to draw, and an earlier look's drawings never ask for a pick", () => {
  const cast = accepted("cast-2");
  const written = tables({ cast, places: [{ ...accepted("place-1"), key: "ltx-2-5-chamber" }, { ...accepted("place-2"), key: "matrix-underworld" }], props: accepted("props-1"), angles: accepted("angles-1") });
  const keptAs = [presence("cast-2", "accepted"), { id: "place-1", kind: "film.design.place", status: "accepted", stale: false, version: 2, content: { locationId: "loc-vault" } }];
  /* The owner's film, 2026-11-17: the chamber kept as Circuit Vault, the drawings from look B behind an asset error. */
  const owner = filmReferencesView({ story: STORY, stages: written, artifacts: keptAs, assets: reading({ error: EARLIER }) });
  assert.deepEqual(owner.parts.map((part) => [part.name, part.tone, part.words]).slice(4), [["Pictures", "done", "Nothing new to draw: all from your library"]]);
  assert.equal(owner.parts.some((part) => part.tone !== "done"), false, "no part points at the card while the card is on the Board");
  const stale = filmReferencesView({ story: STORY, stages: written, artifacts: [], assets: reading({ error: EARLIER }) });
  assert.deepEqual(stale.parts.map((part) => [part.name, part.words]).slice(4), [["Pictures", "Ready to draw"]], "a new place still needs its picture; the earlier look's drawings are not offered");
  const needsVariant = filmReferencesView({ story: STORY, stages: written, artifacts: keptAs, assets: reading({ variants: [{ variantId: "v", officialId: null, candidates: [option(0)] }] }) });
  assert.equal(needsVariant.parts[4].tone, "now", "a library person the look redraws still has a drawing to pick");
});

/* Owner, 2026-12-04: "shouldnt there be 4 spring summer fall winter places". The story names two spots; the look makes four places. */
test("the places of a film told in seasons are the look's own, in its order, each with its own state", async () => {
  const look = filmLookFixture();
  look.chosen = "A";
  const base = look.pitches[0];
  const places = ["Fjord in spring", "Crag in summer", "Fjord in fall", "Crag in winter"].map((name) => ({ ...base.places[0], id: name.toLowerCase().replaceAll(" ", "-"), name, oneLine: `${name}.` }));
  const ids = ["fjord-in-spring", "crag-in-summer", "fjord-in-fall", "crag-in-winter"];
  look.pitches = look.pitches.map((pitch) => ({ ...pitch, places, story: pitch.story.map((row) => ({ ...row, placeIds: ids })), keyFrames: pitch.keyFrames.map((frame) => ({ ...frame, placeId: ids[0] })) }));
  const story = { ...STORY, locations: [{ name: "Fjord", description: "" }, { name: "Crag", description: "" }] };
  const view = filmReferencesView({ story, stages: tables({ cast: accepted("cast-1"), places: ids.map((id, at) => key({ key: id, ...(at === 2 ? { status: "draft", draftIds: ["p"] } : { status: "ready" }) })) }),
    artifacts: [{ id: "look", kind: "film.look", status: "accepted", content: look }], assets: null });
  assert.deepEqual(view.places.map((item) => [item.name, item.state.words]), [["Fjord in spring", "New to this film; ready to write"], ["Crag in summer", "New to this film; ready to write"],
    ["Fjord in fall", "Written, waiting for you to read it"], ["Crag in winter", "New to this film; ready to write"]]);
});

/* Owner's film, 2026-12-04: three of four places were drawn as somewhere else than the look they were chosen by. */
test("places drawn as something else offer the look's own pictures in one press, once", async (context) => {
  const { filmPitchProofBlocks } = await import("@/lib/projects/planning/film-look-proofs");
  const look = filmLookFixture(); look.chosen = "A";
  const pitch = look.pitches.find((entry) => entry.letter === "A"), at = 0, place = { ...pitch.places[0], id: pitch.keyFrames[0].placeId };
  pitch.places = [place];
  const ref = { filename: "look.png", subfolder: "concepts", type: "output" };
  const project = { ...mkProject([]), id: "film-p", kind: "visual", storyboardBoard: { version: 1, id: "b", panels: [], concepts: [{ ...filmPitchProofBlocks(pitch, at), id: "c-1", role: "film-pitch", pitchLetter: "A", pitchFrameIndex: at, artRunId: null, updatedAt: "2026-12-04T00:00:00Z", art: { ref } }] } };
  const stages = tables({ cast: accepted("cast-1"), places: [{ ...accepted("place-1"), key: place.id }] });
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: stages, proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null,
    artifacts: [{ id: "look", kind: "film.look", key: "", status: "accepted", content: look }, { id: "place-1", kind: "film.design.place", key: place.id, status: "accepted", version: 1, content: { locationId: "loc-1" } }],
    story: { sourceSha: SHA, proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, content: { ...STORY, locations: [{ name: place.name, description: "" }] }, roomPassId: null } } } };
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class { constructor(url) { this.url = url; } close() {} } });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1); context.mock.method(globalThis, "clearInterval", () => {});
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") { writes.push(`${init.method} ${path}`); return Response.json({ places: [place.id], failed: null }); }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    return Response.json({ locationId: "loc-1", name: place.name, wide: null, words: [], coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0, waitingForGpu: false, progress: null, angles: [], lanes: { edit: { offered: false }, draw: { offered: false } }, picture: null });
  });
  const board = async (locations) => {
    const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-references-board", "@/components/director/use-location-angles"] });
    context.after(() => runtime.dispose());
    const { FilmReferencesBoard } = await runtime.load("@/components/director/film-references-board");
    const draw = () => runtime.render(() => ({ type: FilmReferencesBoard, props: { project, table: { current: true, stages, error: null, build: null, refresh: async () => {} }, characters: [], locations, onNavigate() {} } }), {});
    const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
    return { settle, tree: await settle() };
  };
  const drawnFromWords = { id: "loc-1", name: place.name, image: ref }, find = (tree) => renderedNodes(tree, (node) => node.type === "button" && /Use my look/.test(flat(node)));
  const view = await board([drawnFromWords]);
  assert.equal(flat(find(view.tree)[0]), "Use my look's pictures · writes 1 place again");
  find(view.tree)[0].props.onClick();
  const after = await view.settle();
  assert.deepEqual(writes, ["POST /api/projects/film-p/film-library/look-pictures"]);
  assert.equal(find(after).length, 0, "pressed once, it is gone");
  assert.match(flat(after), /Your places have your look's pictures\./);
  const own = await board([{ ...drawnFromWords, filmPlace: { projectId: "film-p", placeId: place.id, conceptId: "c-1", pictureSha256: SHA } }]);
  assert.equal(find(own.tree).length, 0, "a place already written from its look's picture is never offered");
  /* Owner, 2026-12-04: "nothing is in the queue... nothing is helping or easily regenerating". */
  const tile = renderedNodes(own.tree, (node) => node.type === "li" && node.props?.["data-reference"] === "place")[0];
  assert.match(flat(tile), /Its words don.t match its picture yet.*Write it again/);
  writes.length = 0; renderedNodes(tile, (node) => node.type === "button" && flat(node) === "Write it again")[0].props.onClick(); await own.settle();
  assert.deepEqual(writes, ["POST /api/projects/film-p/planning/film-design-place/run"]);
  assert.match(flat(own.tree), /One place still has old words that don.t match its picture\./);
});

/* Owner's film, 2026-12-04: "two have errors now?" of two places written again and waiting to be read. */
test("a place written again beside its accepted version waits to be read; it is not out of date", () => {
  const places = [key({ key: "ltx-2-5-chamber", status: "draft", acceptedId: "place-1", acceptedVersion: 1, draftIds: ["place-2"] }), { ...accepted("place-9"), key: "matrix-underworld" }];
  const view = filmReferencesView({ story: STORY, stages: tables({ cast: accepted("cast-1"), places }), artifacts: [], assets: null });
  assert.equal(view.places.find((item) => item.key === "ltx-2-5-chamber").state.words, "Written, waiting for you to read it");
  assert.match(view.parts.find((part) => part.name === "Places").words, /the next waits for you to read it/);
});
