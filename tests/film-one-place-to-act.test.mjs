/**
 * ONE PLACE TO ACT, WHAT RUNS NOW, AND A CAST REVIEW ON HOLD (owner, 2026-11-17, a new-user test at step 3: "i feel
 * like we lose the user here... I just selected a char... why am I waiting.. what rendering? am I being asked for more
 * information? ... also request changes... do I click that... do I need to? UX is bad... and its hard to follow chat").
 *
 * Held here:
 *   1. while the film's next-step card holds the cast's making, the Director's panel shows no second copy of the
 *      candidates or of the card's presses: one line (the card step's own `panelNote`), the places one disclosure
 *      away. The same panel without the card on the page (another tab, Advanced's Edit companion) is as before;
 *   2. the card says what of the film is on the GPU now, read from the asset reading, and whether its own press waits;
 *   3. a cast draft the server cannot take while the look still needs someone reads as one calm line with no question
 *      and no Request changes; once the look carries her, the cast review reads exactly as before;
 *   4. before she is drawn, the card says what the look means for her and names a photographic look of the same set
 *      only as a way to the Look tab: nothing is sent, nothing changes the look;
 *   5. the panel's place card leads with plain words; the budget's arithmetic is one disclosure away, the GPU budget
 *      still on its button.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmCastCandidatesNote, filmCastHoldLine, filmChosenPitch, filmLookMeaning, filmNextStep, filmNow } from "@/lib/director/film-next-step";
import { directorProgram } from "@/lib/director/program";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const SHA = "b".repeat(64), VSHA = "c".repeat(64), RSHA = "d".repeat(64);
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, fields = {}) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: stage === "film-look", keysError: null, keys, ...fields });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const rest = ["film-design-place", "film-design-props", "film-scenes", "film-shots"].map((stage) => row(stage, [key({ status: "waiting-upstream" })]));
const stages = (presence = key({ status: "ready" })) => [row("film-notes", [accepted("notes-1")]), row("film-look", [accepted("look-2", { chosen: "B" })]), row("film-design-style", [accepted("style-2")]), row("film-design-presence", [presence]), ...rest];
const binding = { projectId: "film-p", storyMessageId: "story", storyContentSha: SHA, sourceSha: SHA, lookArtifactId: "look-2", lookContentSha: SHA, lookInputsSha: SHA, styleArtifactId: "style-2", styleContentSha: SHA, styleInputsSha: SHA };
const NEED = { index: 0, needs: "human (a woman)", why: "Source requires Bandwidth's recorded human form; drawn medium does not support it." };
const lane = (offered) => ({ offered, label: "FLUX.2 klein base 4B", packageId: offered ? "flux2-klein-base-4b-edit" : null, refusal: null });
const candidate = (index, fields = {}) => ({ index, label: ["Facing you", "Looking aside", "Looking up"][index], instruction: `Redraw the woman as Cel Animation. Pose ${index}. The background is plain and even.`,
  motion: `She moves ${index}.`, runId: null, status: "idle", ref: null, artSha256: null, error: null, clip: null, ...fields });
const done = (index, fields = {}) => candidate(index, { runId: `run-${index}`, status: "completed", ref: { filename: `run-${index}.png`, subfolder: "lab", type: "output" }, artSha256: String(index).repeat(64), ...fields });
const clip = (status) => ({ runId: `clip-${status}-${Math.random().toString(36).slice(2, 8)}`, status, error: null });
const variant = (fields = {}) => ({ variantId: "variant-1", variantSha: VSHA, redrawSha: null, needIndex: 0, needs: NEED.needs, why: NEED.why, name: "Bandwidth (drawn)", sourceName: "Bandwidth", sourceCharacterId: "bw-1",
  letter: "B", family: "drawn", medium: "Cel Animation, Glow Cel, Limited Palette", castForm: { embodiment: "drawn", form: "a woman", pronoun: "she" },
  source: { view: "body", authority: "upload", sha256: SHA, ref: { filename: "body.png", subfolder: "character-library/bw-1", type: "output" } },
  stills: lane(true), clips: { offered: true, label: "LTX 2.5 two-stage", packageId: "ltx25-i2v-two-stage", refusal: null },
  candidates: [0, 1, 2].map((index) => candidate(index)), selectedRunId: null, officialId: null, error: null, ...fields });
const option = (index, fields = {}) => ({ conceptId: `concept-${index}`, index, runId: null, status: "idle", ref: null, sourceSha: SHA, artSha256: null, byteLength: null, error: null, ...fields });
const place = (fields = {}) => ({ cardId: "place-1", cardSha: SHA, kind: "place", name: "LTX 2.5 Chamber", role: "Story location", description: "A sealed chamber deep in the Underworld.", picture: "The sealed chamber, wide.",
  officialId: null, selectedConceptId: null, reviewed: false, sourceArtifactSha256: null, candidates: [0, 1, 2].map((index) => option(index)), ...fields });
const grant = (fields = {}) => ({ authorizationId: "grant-1", cardId: "place-1", cards: [{ cardId: "place-1", candidateCount: 1 }], status: "completed", maxNewRuns: 1, usedRuns: 1, effectiveMaxNewRuns: 1,
  completedImages: 1, reusedImages: 0, activeRunIds: [], error: null, ...fields });
const assets = (fields = {}) => ({ binding, phaseId: "phase-1", cards: [], castNeeds: [{ ...NEED, embodiment: "drawn", linkedTo: null }], authorizations: [], carryForwardArtifactId: null, error: null, variants: [variant()], ...fields });
const at = (reading, needs = [NEED]) => filmNextStep({ stages: stages(), question: null, tab: "references", cast: { letter: "B", needs, assets: reading } });

/* The owner's film as the panel read it: she is picked and every clip is made; the place has one finished option. */
const picked = () => variant({ selectedRunId: "run-1", candidates: [0, 1, 2].map((index) => done(index, { clip: clip("completed") })) });
const ownersFilm = () => assets({ variants: [picked()], cards: [place({ candidates: [option(0, { runId: "p-0", status: "completed", ref: { filename: "p0.png", subfolder: "concepts", type: "output" }, artSha256: "e".repeat(64) }), option(1), option(2)] })],
  authorizations: [grant()] });

test("the card's step says in one line where the cast's making is, whenever the card holds its presses, and only then", () => {
  const notes = {
    start: at(assets({ phaseId: null, variants: [variant({ variantSha: null })] })).panelNote,
    draw: at(assets()).panelNote,
    drawing: at(assets({ variants: [variant({ candidates: [done(0), candidate(1, { runId: "run-1", status: "rendering" }), candidate(2, { runId: "run-2", status: "queued" })] })] })).panelNote,
    choose: at(assets({ variants: [variant({ redrawSha: RSHA, candidates: [done(0), done(1), done(2)] })] })).panelNote,
    picked: at(assets({ variants: [picked()] })).panelNote,
  };
  assert.deepEqual(notes, {
    start: "Bandwidth (drawn) is on the page: get started, then draw her ↑",
    draw: "Bandwidth (drawn) is on the page: draw her, then pick one ↑",
    drawing: "Bandwidth (drawn) is being drawn on the page · 1 of 3 done ↑",
    choose: "Bandwidth (drawn) is on the page: pick, then make her official ↑",
    picked: "Bandwidth (drawn) is on the page: make her official ↑",
  });
  const official = assets({ castNeeds: [{ ...NEED, embodiment: "drawn", linkedTo: "drawn-1" }], variants: [variant({ officialId: "drawn-1", selectedRunId: "run-1", candidates: [done(0)] })] });
  assert.equal(at(official).panelNote, "Next, on the page: carry Bandwidth (drawn) into look B ↑");
  assert.equal(at({ ...official, carryForwardArtifactId: "look-3" }).panelNote, "Next, on the page: keep look B with Bandwidth (drawn) ↑");
  /* Where the card sends the artist to the panel (a need with no library character to draw), the panel keeps its controls. */
  const orphan = at(assets({ variants: [] }));
  assert.match(orphan.body, /Director's panel/); assert.equal(orphan.panelNote, undefined);
  /* Without a need the cast is an ordinary planning step: nothing for the panel to step aside for. */
  assert.equal(filmNextStep({ stages: stages(), question: null, tab: "references", cast: { letter: "B", needs: [], assets: null } }).panelNote, undefined);
});

test("now: what of the film is on the GPU, in plain words, and the step's own press is offered meanwhile only when it does not wait on it", () => {
  const clipsRunning = variant({ selectedRunId: "run-1", candidates: [done(0, { clip: clip("completed") }), done(1, { clip: clip("rendering") }), done(2, { clip: clip("queued") })] });
  const placeQueued = place({ candidates: [option(0, { runId: "p-0", status: "queued" }), option(1), option(2)] });
  const both = assets({ variants: [clipsRunning], cards: [placeQueued] });
  const official = at(both);
  assert.equal(official.title, "Make Bandwidth (drawn) official");
  assert.deepEqual(filmNow(official, both), { lines: ["Bringing Bandwidth (drawn) to life · 1 of 3 clips done", "Queued to draw LTX 2.5 Chamber · 1 option"],
    free: "Nothing needs you while these run — you can make Bandwidth (drawn) official now." });
  /* Picking never waits for the clips. */
  const choosing = assets({ variants: [variant({ candidates: [done(0, { clip: clip("rendering") }), done(1, { clip: clip("queued") }), done(2, { clip: clip("queued") })] })] });
  assert.deepEqual(filmNow(at(choosing), choosing), { lines: ["Bringing Bandwidth (drawn) to life · 0 of 3 clips done"], free: "Nothing needs you while this runs — you can pick one now." });
  /* While she is being drawn, the step is that drawing: nothing is offered meanwhile, and no progress is claimed beyond the reading. */
  const drawing = assets({ variants: [variant({ candidates: [done(0), candidate(1, { runId: "run-1", status: "rendering" }), candidate(2, { runId: "run-2", status: "queued" })] })] });
  assert.deepEqual(filmNow(at(drawing), drawing), { lines: ["Drawing Bandwidth (drawn) · 1 of 3 done"], free: null });
  /* A place drawing does not hold up drawing her. */
  const placeDrawing = assets({ cards: [place({ candidates: [option(0, { runId: "p-0", status: "rendering" }), option(1), option(2)] })] });
  assert.deepEqual(filmNow(at(placeDrawing), placeDrawing), { lines: ["Drawing LTX 2.5 Chamber · 1 option"], free: "Nothing needs you while this runs — you can draw 3 candidates now." });
  /* Nothing on the GPU, nothing said. */
  assert.equal(filmNow(at(ownersFilm()), ownersFilm()), null);
  assert.equal(filmNow(at(assets()), null), null);
});

test("the cast review is on hold, in one calm line, exactly while the accepted look still needs someone", () => {
  assert.equal(filmCastHoldLine({ letter: "B", needs: [NEED], assets: assets() }), "Film cast · on hold until Bandwidth (drawn) is in look B. Nothing to do here.");
  assert.equal(filmCastHoldLine({ letter: "B", needs: [NEED], assets: null }), "Film cast · on hold until “human (a woman)” is in look B. Nothing to do here.");
  assert.equal(filmCastHoldLine({ letter: "B", needs: [], assets: assets() }), null);
  assert.equal(filmCastHoldLine(null), null);
});

/* A real Film look the strict parser accepts: B (chosen) drawn and needing Bandwidth, A photographic, C painted. */
async function acceptedLook() {
  const { filmLookFixture } = await import("./film-design-fixture.mjs");
  const content = filmLookFixture();
  const media = { A: { family: "photographic", phrase: "digital sensor recording" }, B: { family: "drawn", phrase: "Cel Animation, Glow Cel, Limited Palette" }, C: { family: "painted", phrase: "Gouache Painting" } };
  content.pitches = content.pitches.map((pitch) => ({ ...pitch, medium: media[pitch.letter], ...(pitch.letter === "B" ? { cast: [{ needs: NEED.needs, why: NEED.why }],
    keyFrames: pitch.keyFrames.map((frame) => ({ ...frame, presence: "anonymous", characterId: null })) } : {}) }));
  content.chosen = "B";
  return { id: "look-2", kind: "film.look", status: "accepted", version: 2, content };
}

test("what the look means: she is redrawn in a drawn look, and only a photographic look of the same set is named as the way to keep her as she is", async () => {
  const look = await acceptedLook();
  const chosen = filmChosenPitch([look]);
  assert.equal(chosen.letter, "B"); assert.equal(chosen.photographic, "A");
  assert.deepEqual(filmLookMeaning(variant(), chosen.photographic), { said: "Look B is drawn, so Bandwidth is redrawn in its style.", instead: { letter: "A", words: "Want her as she is? Look A is photographic." } });
  const painted = structuredClone(look); painted.content.pitches[0].medium = { family: "painted", phrase: "gouache" };
  assert.equal(filmChosenPitch([painted]).photographic, null, "no photographic look in the set, no alternative");
  assert.equal(filmLookMeaning(variant(), null).instead, null);
  assert.equal(filmChosenPitch([{ ...look, status: "draft" }]), null, "a draft look is not the accepted one");
  assert.equal(filmCastCandidatesNote(variant()), "Reference pictures on a plain background, so the film can hold her face. In the film's shots she is in look B's world.");
  assert.equal(filmCastCandidatesNote(variant({ castForm: { embodiment: "drawn", form: "a pair", pronoun: "they" } })), "Reference pictures on a plain background, so the film can hold their face. In the film's shots they are in look B's world.");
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

const filmProject = () => ({ ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", song: null, targetDurationSeconds: 120, treatment: "Bandwidth walks the tunnels.", brief: "",
  directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: SHA, sourceSha: SHA, userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-16T09:00:00.000Z", planningJobId: "j" } });

/** The Director's routes as the panel and the card read them; any write is recorded, and nothing here expects one. */
function routes(context, snapshot) {
  const project = filmProject(), posts = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    if ((init.method ?? "GET") !== "GET") { posts.push({ path: parsed.pathname, body: init.body ? JSON.parse(init.body) : null }); return Response.json({ error: "no writes here" }, { status: 409 }); }
    if (parsed.pathname === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (parsed.pathname === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (parsed.pathname === "/api/projects/film-p") return Response.json({ project });
    assert.fail(`unexpected GET ${parsed.pathname}`);
  });
  return { project, posts };
}

const snapshotOf = (reading, artifacts, question = null) => ({ messages: [], question, summary: "", state: { planningStages: [], artifacts, proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: reading } });

/** The Director's panel, as the sidebar mounts it, with or without the film's next-step card on the page. */
async function panel(context, { reading, artifacts, question = null, card = true }) {
  browser(context);
  const { project, posts } = routes(context, snapshotOf(reading, artifacts, question));
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/asset-review",
    "@/components/director/film-cast-gallery", "@/components/director/pitch-look-board", "@/components/director/character-reference-review"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const table = stages();
  const filmCard = card ? { stages: table, program: directorProgram(project, [], { planningStages: table }), tab: "references" } : null;
  const draw = () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {}, showHeader: false, filmCard } }), {});
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); }
  return { draw, posts };
}

test("mounted, while the card holds her making the panel says so in one line, with no second copy of her candidates or the card's presses", async (context) => {
  const look = await acceptedLook();
  const view = await panel(context, { reading: ownersFilm(), artifacts: [look] });
  const tree = view.draw();
  const line = renderedNodes(tree, (node) => node.props?.["aria-label"] === "New people and places, on the page");
  assert.equal(line.length, 1, "one quiet line in place of the asset cards");
  assert.match(flat(line[0]), /^Bandwidth \(drawn\) is on the page: make her official ↑/, "the card step's own words");
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Bandwidth (drawn) candidates").length, 0, "no second gallery");
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-director-asset-variant"] !== undefined).length, 0);
  /* The card's one press is the strip's too (owner, 2026-12-04: "the user should be able to click action the AI director brings up"), once. */
  const presses = renderedNodes(tree, (node) => node.type === "button" && flat(node) === "Make Bandwidth (drawn) official");
  assert.equal(presses.length, 1);
  assert.ok(renderedNodes(renderedNodes(tree, (node) => node.props?.["data-director-now"] === "needs-you")[0], (node) => node === presses[0]).length);
  for (const label of ["Pick this one", "Picked", "Prepare new assets · no GPU", "Prepare updated cast draft"]) {
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && flat(node) === label).length, 0, `no "${label}" in the panel`);
  }
  /* The place the Director prepared stays one disclosure away, in plain words, its budget arithmetic one more press in. */
  const kept = renderedNodes(line[0], (node) => node.type === "details")[0];
  assert.equal(flat(renderedNodes(kept, (node) => node.type === "summary")[0]), "Also prepared: LTX 2.5 Chamber");
  assert.ok(renderedNodes(kept, (node) => node.type === "button" && flat(node) === "Select").length === 1, "its option is picked inside the disclosure");
  assert.match(flat(kept), /A new place the story needs/);
  assert.match(flat(kept), /Done · LTX 2.5 Chamber · 1 picture drawn/);
  const record = renderedNodes(kept, (node) => node.type === "details" && /^The budget record/.test(flat(node)))[0];
  assert.match(flat(record), /completed · 1 images complete · 0 reused · 1 ?\/ ?1 new-Run budget committed/, "the exact accounting is kept, under its disclosure");
  assert.match(flat(kept), /Draw options for LTX 2\.5 Chamber: you pick one of each, and nothing becomes official until you say so\./);
  assert.ok(renderedButton(kept, "Draw 1 option · 1 image · GPU"), "the GPU press still carries its budget");
  assert.doesNotMatch(flat(kept), /Candidates per unfinished asset|Authorize \d+ asset images/);
  const how = renderedNodes(kept, (node) => node.type === "details" && /^How the budget works/.test(flat(node)))[0];
  assert.match(flat(how), /1 assets × 1 candidate · at most 1 new images/);
  assert.equal(view.posts.length, 0, "reading the panel writes nothing");
});

test("mounted, the same panel without the card on the page shows her candidates and presses as before", async (context) => {
  const look = await acceptedLook();
  const view = await panel(context, { reading: ownersFilm(), artifacts: [look], card: false });
  const tree = view.draw();
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "New people and places, on the page").length, 0);
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Bandwidth (drawn) candidates").length, 1);
  assert.ok(renderedButton(tree, "Make Bandwidth (drawn) official"));
});

const castQuestion = { binding: { messageId: "q-cast", projectId: "film-p", stage: "film-design-presence", key: "", artifactId: "cast-1", artifactVersion: 1, contentSha: SHA, inputsSha: SHA },
  options: [{ value: "accept", label: "Accept Film cast", detail: "Accept this exact recorded proposal through the existing artist gate.", blockers: ["Film presence must name exactly the chosen pitch's cast; it cannot substitute a character for an unmet need."] }],
  blocked: true, status: "draft", allowedCommands: ["request-correction"], title: "Film cast · version 1 · your review", reviewSummary: [], nextStep: "Next: the Planner develops the chosen direction's places for your review." };
const castDraft = { id: "cast-1", kind: "film.design.presence", status: "draft", version: 1, content: { embodiment: "drawn", people: [], nonPerson: [] }, findings: [], stale: false };

test("mounted, a cast draft the server cannot take while look B needs her reads as one calm line, with no question and no Request changes", async (context) => {
  const look = await acceptedLook();
  const view = await panel(context, { reading: ownersFilm(), artifacts: [look, castDraft], question: castQuestion });
  const tree = view.draw();
  const hold = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Film cast on hold");
  assert.equal(hold.length, 1);
  assert.equal(flat(hold[0]), "Film cast · on hold until Bandwidth (drawn) is in look B. Nothing to do here.");
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && flat(node) === "Request changes").length, 0);
  assert.doesNotMatch(flat(tree), /needs your guidance before acceptance|What should change\?|Film cast · version 1 · your review/);
  assert.equal(view.posts.length, 0);
});

test("mounted, once the kept look casts her the same cast draft is a real review again and reads as before", async (context) => {
  const look = await acceptedLook();
  const kept = structuredClone(look); kept.id = "look-3"; kept.version = 3;
  kept.content.pitches = kept.content.pitches.map((pitch) => pitch.letter === "B" ? { ...pitch, cast: [{ characterId: "drawn-1", form: "a woman", why: NEED.why }] } : pitch);
  const reading = assets({ castNeeds: [{ ...NEED, embodiment: "drawn", linkedTo: "drawn-1" }], variants: [variant({ officialId: "drawn-1", selectedRunId: "run-1", candidates: [done(0)] })] });
  const view = await panel(context, { reading, artifacts: [look, kept, castDraft], question: castQuestion });
  const tree = view.draw();
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Film cast on hold").length, 0);
  const question = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Current Director question")[0];
  assert.match(flat(renderedNodes(tree, (node) => node.props?.["data-director-now"])[0]), /^Your turn /);
  assert.match(flat(question), /What should I change\?.*Film cast · version 1 · your review/);
  assert.ok(renderedButton(question, "Ask for this change"));
});

/** The film's next-step card, mounted with the real conversation hook and its own reading. */
async function card(context, reading, look, onNavigate = () => {}) {
  browser(context);
  const { project, posts } = routes(context, snapshotOf(reading, [look]));
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const table = { current: true, stages: stages(), error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: table.stages }), tab: "references", onNavigate } }), {});
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); }
  return { draw, posts };
}

test("mounted, the card says what runs now above the candidates, and that its own press need not wait for it", async (context) => {
  const look = await acceptedLook();
  const reading = assets({ variants: [variant({ selectedRunId: "run-1", candidates: [done(0, { clip: clip("completed") }), done(1, { clip: clip("rendering") }), done(2, { clip: clip("queued") })] })],
    cards: [place({ candidates: [option(0, { runId: "p-0", status: "rendering" }), option(1), option(2)] })] });
  const view = await card(context, reading, look);
  const tree = view.draw();
  const now = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Running now");
  assert.equal(now.length, 1);
  assert.deepEqual(renderedNodes(now[0], (node) => node.type === "li").map(flat), ["Bringing Bandwidth (drawn) to life · 1 of 3 clips done", "Drawing LTX 2.5 Chamber · 1 option"]);
  assert.match(flat(now[0]), /Nothing needs you while these run — you can make Bandwidth \(drawn\) official now\./);
  const order = renderedNodes(tree, (node) => ["Running now", "Bandwidth (drawn) candidates"].includes(node.props?.["aria-label"]));
  assert.deepEqual(order.map((node) => node.props["aria-label"]), ["Running now", "Bandwidth (drawn) candidates"], "now, then the candidates");
  assert.ok(renderedButton(tree, "Make Bandwidth (drawn) official"), "the step's own press is right there");
  /* Nothing on the GPU: no line. */
  const idle = await card(context, ownersFilm(), look);
  assert.equal(renderedNodes(idle.draw(), (node) => node.props?.["aria-label"] === "Running now").length, 0);
  assert.equal(view.posts.length + idle.posts.length, 0, "reading what runs sends nothing");
});

test("mounted, before she is drawn the card shows her photo beside look B, says why she is redrawn, and offers look A only as the way to the Look tab", async (context) => {
  const look = await acceptedLook();
  const navigated = [];
  const view = await card(context, assets(), look, (tab) => navigated.push(tab));
  const tree = view.draw();
  const meaning = renderedNodes(tree, (node) => node.props?.["aria-label"] === "What look B means for Bandwidth");
  assert.equal(meaning.length, 1);
  assert.match(flat(meaning[0]), /Look B is drawn, so Bandwidth is redrawn in its style\. Want her as she is\? Look A is photographic\./);
  assert.equal(renderedNodes(meaning[0], (node) => node.type === "img" && node.props.alt === "Bandwidth's Full Body photo").length, 1, "her own photo");
  assert.match(flat(meaning[0]), /Look B · Cel Animation, Glow Cel, Limited Palette · its colours; no preview drawn yet/, "no preview was drawn, and it says so");
  const photos = renderedNodes(tree, (node) => node.type === "img" && /Bandwidth's Full Body/.test(node.props.alt ?? ""));
  assert.equal(photos.length, 1, "her photo is shown once, beside the look, not again above the candidates");
  const gallery = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Bandwidth (drawn) candidates")[0];
  assert.match(flat(gallery), /Reference pictures on a plain background, so the film can hold her face\. In the film's shots she is in look B's world\./);
  await clickRendered(renderedButton(tree, "See look A on the Look tab →"));
  assert.deepEqual(navigated, ["look"]);
  assert.equal(view.posts.length, 0, "nothing is sent: the look stays as accepted");
  /* Once she is drawn, the card shows the candidates and the explanation steps aside. */
  const drawn = await card(context, assets({ variants: [variant({ candidates: [done(0), done(1), done(2)] })] }), look);
  assert.equal(renderedNodes(drawn.draw(), (node) => node.props?.["data-film-look-meaning"] !== undefined).length, 0);
});

/* ---------------------------------------------------- after the look changes (owner, 2026-11-17: B → A) */

const ASSET_STYLE_ERROR = "Review and accept this exact Film direction and style before developing its assets.";

test("a cast draft written for an earlier look is written again, named by what changed, never a review without a button", () => {
  const presence = key({ status: "draft", draftIds: ["cast-1"] });
  const step = filmNextStep({ stages: stages(presence), question: null, tab: "references", staleDrafts: [{ id: "cast-1", changed: ["film.look:"] }] });
  assert.equal(step.phase, "out-of-date");
  assert.equal(step.title, "Write the cast again");
  assert.match(step.body, /^The cast was written before you changed the look, so it no longer matches\./);
  assert.deepEqual(step.primary, { label: "Write the cast again · no GPU", action: { kind: "run", stage: "film-design-presence", key: "", fresh: true } });
  /* A current draft is still the review it was; an accepted key with an old stale draft is not reopened. */
  assert.equal(filmNextStep({ stages: stages(presence), question: null, tab: "references", staleDrafts: [] }).phase, "review");
  const kept = filmNextStep({ stages: stages(accepted("cast-2", { draftIds: ["cast-1"] })), question: null, tab: "references", staleDrafts: [{ id: "cast-1", changed: ["film.look:"] }] });
  assert.notEqual(kept?.stage, "film-design-presence");
});

test("mounted, asset work bound to a look the artist has since changed folds into one closed, inert record", async (context) => {
  const look = await acceptedLook();
  const now = { ...look, id: "look-3", key: "", version: 3, content: { ...look.content, chosen: "A" } };
  const view = await panel(context, { reading: assets({ error: ASSET_STYLE_ERROR, variants: [picked()] }), artifacts: [now], card: false });
  const tree = view.draw();
  const earlier = renderedNodes(tree, (node) => node.type === "details" && node.props?.["data-assets-earlier"] !== undefined);
  assert.equal(earlier.length, 1, "one record");
  assert.ok(!earlier[0].props.open, "closed");
  assert.equal(flat(renderedNodes(earlier[0], (node) => node.type === "summary")[0]), "Earlier drawings, for a look or style you have since changed · kept");
  assert.ok(renderedNodes(earlier[0], (node) => node.type === "button").every((node) => node.props.disabled), "nothing inside can be pressed");
  assert.match(flat(earlier[0]), /Review and accept this exact Film direction and style/, "the record keeps what it said");
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Next asset step").length, 0, "no next asset step for work that cannot continue");
  assert.equal(view.posts.length, 0);
});

test("mounted, the same asset error on the look that is still accepted is shown as before, not folded", async (context) => {
  const look = await acceptedLook();
  const view = await panel(context, { reading: assets({ error: ASSET_STYLE_ERROR, variants: [picked()] }), artifacts: [{ ...look, key: "" }], card: false });
  const tree = view.draw();
  assert.equal(renderedNodes(tree, (node) => node.type === "details" && node.props?.["data-assets-earlier"] !== undefined).length, 0);
});
