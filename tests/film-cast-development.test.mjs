/**
 * THE CAST THE LOOK STILL NEEDS, ON THE FILM'S NEXT STEP (lib/director/film-next-step.ts, components/director/
 * film-next-step.tsx; owner, 2026-11-16: "if there is no cast... the generation of examples should happen... then the
 * user can select... a character needs to be officially created into canvas... that handoff needs to be … smooth").
 *
 * Held here:
 *   1. while the accepted look's chosen pitch has an open need, NO state of the card offers a Run of the cast
 *      (ready, failed, out of date, a blocked draft): the Director's own continuation waits in exactly this case;
 *   2. the card leads the making instead, one press per state through the Director's own commands: get started,
 *      draw 3 candidates (its GPU budget on the button), pick (with "Bring them to life"), make official, carry the
 *      cast into the look, keep the look; then "Start the cast";
 *   3. a lane this machine does not offer is said plainly, and nothing substitutes it;
 *   4. mounted, each press sends exactly the command it shows, and a candidate's pick is the artist's own press.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmCastNeeds, filmNextStep } from "@/lib/director/film-next-step";
import { directorProgram } from "@/lib/director/program";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const SHA = "b".repeat(64), VSHA = "c".repeat(64), RSHA = "d".repeat(64);
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, fields = {}) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: stage === "film-look", keysError: null, keys, ...fields });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const rest = ["film-design-place", "film-design-props", "film-scenes", "film-shots"].map((stage) => row(stage, [key({ status: "waiting-upstream" })]));
const stages = (presence, look = accepted("look-2", { chosen: "B" }), style = accepted("style-2")) => [row("film-notes", [accepted("notes-1")]), row("film-look", [look]), row("film-design-style", [style]), row("film-design-presence", [presence]), ...rest];
const binding = { projectId: "film-p", storyMessageId: "story", storyContentSha: SHA, sourceSha: SHA, lookArtifactId: "look-2", lookContentSha: SHA, lookInputsSha: SHA, styleArtifactId: "style-2", styleContentSha: SHA, styleInputsSha: SHA };
const NEED = { index: 0, needs: "human (a woman)", why: "Source requires Bandwidth's recorded human form; drawn medium does not support it." };
const lane = (offered, refusal = null) => ({ offered, label: offered ? "FLUX.2 klein base 4B" : "FLUX.2 klein base image edit", packageId: offered ? "flux2-klein-base-4b-edit" : null, refusal });
const candidate = (index, fields = {}) => ({ index, label: ["Facing you", "Looking aside", "Looking up"][index], instruction: `Redraw the woman as Cel Animation, Glow Cel, Limited Palette. Pose ${index}.`,
  motion: `She moves ${index}.`, runId: null, status: "idle", ref: null, artSha256: null, error: null, clip: null, ...fields });
const done = (index, fields = {}) => candidate(index, { runId: `run-${index}`, status: "completed", ref: { filename: `run-${index}.png`, subfolder: "lab", type: "output" }, artSha256: String(index).repeat(64), ...fields });
const variant = (fields = {}) => ({ variantId: "variant-1", variantSha: VSHA, redrawSha: null, needIndex: 0, needs: NEED.needs, why: NEED.why, name: "Bandwidth (drawn)", sourceName: "Bandwidth", sourceCharacterId: "bw-1",
  letter: "B", family: "drawn", medium: "Cel Animation, Glow Cel, Limited Palette", castForm: { embodiment: "drawn", form: "a woman", pronoun: "she" },
  source: { view: "body", authority: "upload", sha256: SHA, ref: { filename: "body.png", subfolder: "character-library/bw-1", type: "output" } },
  stills: lane(true), clips: { offered: true, label: "LTX 2.5 two-stage · INT8 (production)", packageId: "ltx25-i2v-two-stage", refusal: null },
  candidates: [0, 1, 2].map((index) => candidate(index)), selectedRunId: null, officialId: null, error: null, ...fields });
const assets = (fields = {}) => ({ binding, phaseId: "phase-1", cards: [], castNeeds: [{ ...NEED, embodiment: "drawn", linkedTo: null }], authorizations: [], carryForwardArtifactId: null, error: null, variants: [variant()], ...fields });
const cast = (assetReading, needs = [NEED]) => ({ letter: "B", needs, assets: assetReading });
const step = (presence, assetReading, extra = {}) => filmNextStep({ stages: stages(presence), question: null, tab: "references", cast: cast(assetReading), ...extra });

test("while the look needs a character, no state of the card offers the cast Run: ready, failed, out of date or a blocked draft", () => {
  const unprepared = assets({ phaseId: null, variants: [variant({ variantSha: null })] });
  const blockedQuestion = { binding: { messageId: "q", projectId: "film-p", stage: "film-design-presence", key: "", artifactId: "cast-1", artifactVersion: 1, contentSha: SHA, inputsSha: SHA },
    options: [{ value: "accept", label: "Accept Film cast", detail: "", blockers: ["Film presence must name exactly the chosen pitch's cast; it cannot substitute a character for an unmet need."] }],
    blocked: true, status: "draft", allowedCommands: ["request-correction"] };
  const states = {
    ready: key({ status: "ready" }),
    failed: key({ status: "failed", jobs: [{ id: "j", status: "failed", error: "The planner stopped.", createdAt: "2026-11-16T10:00:00.000Z" }] }),
    stale: key({ status: "stale", acceptedId: "cast-0", acceptedVersion: 1, stale: true, staleCause: "other" }),
    draft: key({ status: "draft", draftIds: ["cast-1"] }),
  };
  for (const [name, presence] of Object.entries(states)) {
    for (const reading of [unprepared, assets(), assets({ variants: [variant({ candidates: [done(0), done(1), done(2)] })] })]) {
      const view = step(presence, reading, { question: name === "draft" ? blockedQuestion : null });
      assert.equal(view.stage, "film-design-presence", name);
      assert.notEqual(view.primary?.action.kind, "run", `${name}: a cast Run is never offered while a need is open`);
      assert.notEqual(view.primary?.action.kind, "director-fix", `${name}: "Fix these" would queue the same Run`);
      assert.equal(view.canChange, false, `${name}: no correction that would queue the cast`);
      assert.doesNotMatch(view.primary?.label ?? "", /Start the cast|Try again|Update the cast|Fix/);
    }
  }
  /* Without a need the same table starts the cast as before. */
  const normal = filmNextStep({ stages: stages(states.ready), question: null, tab: "references", cast: { letter: "B", needs: [], assets: null } });
  assert.deepEqual(normal.primary, { label: "Start the cast", action: { kind: "run", stage: "film-design-presence", key: "", fresh: false } });
});

test("one press per state: get started, draw 3 with the budget shown, pick, make official, carry the cast, keep the look", () => {
  /* Not prepared: the plain reason and a no-GPU start. */
  const start = step(key({ status: "ready" }), assets({ phaseId: null, variants: [variant({ variantSha: null })] }));
  assert.equal(start.title, "Look B needs a drawn version of Bandwidth");
  assert.equal(start.body, "Bandwidth's references are photographs and look B is drawn. Make her: the Director draws 3 candidates in B's style from her photos; you pick one and she becomes Bandwidth (drawn), an official character in Canvas.");
  assert.deepEqual(start.primary, { label: "Get started · no GPU", action: { kind: "director-asset", text: "Prepare the new characters and locations from this exact story and direction.", command: { kind: "prepare-assets", binding } } });
  assert.equal(start.step.name, "Cast and places");

  /* Prepared: draw, an explicit GPU press with its budget, bound to the words and picture shown. */
  const draw = step(key({ status: "ready" }), assets());
  assert.equal(draw.phase, "start");
  assert.equal(draw.primary.label, "Draw 3 candidates · 3 images · GPU");
  assert.deepEqual(draw.primary.action.command, { kind: "draw-asset-variant", binding, variantId: "variant-1", variantSha: VSHA, maxNewRuns: 3 });
  assert.equal(draw.cast.pick, false);
  assert.match(draw.body, /from her own Full Body photo/);

  /* Drawing: the work, no press. */
  const drawing = step(key({ status: "ready" }), assets({ variants: [variant({ candidates: [done(0), candidate(1, { runId: "run-1", status: "rendering" }), candidate(2, { runId: "run-2", status: "queued" })] })] }));
  assert.equal(drawing.phase, "working"); assert.equal(drawing.primary, null);
  assert.equal(drawing.title, "Drawing Bandwidth (drawn)…"); assert.match(drawing.body, /^1 of 3 done/);

  /* Drawn: the artist picks; bring them to life is beside it with its own budget. */
  const choose = step(key({ status: "ready" }), assets({ variants: [variant({ redrawSha: RSHA, candidates: [done(0), done(1), done(2)] })] }));
  assert.equal(choose.phase, "choose"); assert.equal(choose.primary, null, "picking is the candidates' own buttons");
  assert.equal(choose.title, "Pick your Bandwidth"); assert.equal(choose.cast.pick, true);
  assert.deepEqual(choose.cast.more.map((entry) => entry.label), ["Bring them to life · 3 clips · GPU", "Draw again · 3 images · GPU"]);
  assert.deepEqual(choose.cast.more[0].action.command, { kind: "animate-asset-variant", binding, variantId: "variant-1", variantSha: VSHA, maxNewRuns: 3 });
  assert.deepEqual(choose.cast.more[1].action.command, { kind: "draw-asset-variant", binding, variantId: "variant-1", variantSha: RSHA, maxNewRuns: 3 });

  /* Picked: make official, bound to that exact candidate. */
  const picked = step(key({ status: "ready" }), assets({ variants: [variant({ selectedRunId: "run-1", candidates: [done(0), done(1), done(2)] })] }));
  assert.equal(picked.title, "Make Bandwidth (drawn) official");
  assert.deepEqual(picked.primary.action.command, { kind: "make-asset-variant-official", binding, variantId: "variant-1", variantSha: VSHA, runId: "run-1", artSha256: "1".repeat(64) });
  assert.match(picked.body, /Bandwidth stays exactly as she is\./);

  /* Official: carry her into the look, no GPU. */
  const official = assets({ castNeeds: [{ ...NEED, embodiment: "drawn", linkedTo: "drawn-1" }], variants: [variant({ officialId: "drawn-1", selectedRunId: "run-1", candidates: [done(0), done(1), done(2)] })] });
  const carry = step(key({ status: "ready" }), official);
  assert.equal(carry.title, "Carry Bandwidth (drawn) into look B");
  assert.deepEqual(carry.primary.action.command, { kind: "carry-forward-asset-cast", binding });
  assert.equal(carry.primary.label, "Carry Bandwidth (drawn) into look B · no GPU");

  /* Carried: keep the look with its letter, the ordinary accept. */
  const keep = step(key({ status: "ready" }), { ...official, carryForwardArtifactId: "look-3" });
  assert.deepEqual(keep.primary, { label: "Keep look B with Bandwidth (drawn)", action: { kind: "accept-carried", stage: "film-look", artifactId: "look-3", choice: "B" } });
});

test("once the making began the card leads it even while the look reads out of date because a character joined the library", () => {
  const official = assets({ castNeeds: [{ ...NEED, embodiment: "drawn", linkedTo: "drawn-1" }], variants: [variant({ officialId: "drawn-1", selectedRunId: "run-1", candidates: [done(0)] })], carryForwardArtifactId: "look-3" });
  const look = key({ status: "draft", acceptedId: "look-2", acceptedVersion: 2, stale: true, staleCause: "library", update: "pass", draftIds: ["look-3"] });
  const view = filmNextStep({ stages: stages(key({ status: "ready" }), look, accepted("style-2", { stale: true })), question: null, tab: "look", cast: cast(official) });
  assert.equal(view.primary.action.kind, "accept-carried", "not \"Update the look\", which would rewrite it");
  /* A phase whose sources changed for any other reason does not lead: the walk shows what moved. */
  const broken = filmNextStep({ stages: stages(key({ status: "ready" }), look), question: null, tab: "look", cast: cast({ ...official, error: "The adopted story is not the one this asset request reviewed." }) });
  assert.equal(broken.stage, "film-look");
});

test("a lane this machine does not offer is said plainly and nothing is substituted", () => {
  const refusal = "This machine has no image-edit lane that can draw her from her own pictures: FLUX.2 klein base runs only on the DGX Spark. Nothing was substituted.";
  const noStills = step(key({ status: "ready" }), assets({ variants: [variant({ stills: lane(false, refusal) })] }));
  assert.equal(noStills.primary, null); assert.equal(noStills.phase, "waiting"); assert.ok(noStills.body.endsWith(refusal));
  const clipRefusal = "This machine offers no Image → Video lane, so she can only be seen in stills here.";
  const noClips = step(key({ status: "ready" }), assets({ variants: [variant({ clips: { offered: false, label: "LTX 2.5 Image → Video", packageId: null, refusal: clipRefusal }, candidates: [done(0), done(1), done(2)] })] }));
  assert.deepEqual(noClips.cast.more.map((entry) => entry.label), [], "no Bring them to life where it cannot run");
  assert.ok(noClips.body.endsWith(clipRefusal));
  /* A need nothing in the story or library is: the Director's panel, never a Run. */
  const orphan = step(key({ status: "ready" }), assets({ variants: [] }));
  assert.equal(orphan.primary, null); assert.match(orphan.body, /Director's panel/);
  /* Nothing to prepare from yet: the reason. */
  const unread = step(key({ status: "ready" }), { ...assets({ phaseId: null, binding: null, variants: [] }), unavailable: "Review and accept this exact Film direction and style before developing its assets." });
  assert.equal(unread.primary, null); assert.match(unread.body, /^Review and accept this exact Film direction/);
});

test("the needs are read from the newest accepted look's chosen pitch", async () => {
  const look = await acceptedLook();
  assert.deepEqual(filmCastNeeds([look], null), { letter: look.content.chosen, needs: [NEED], assets: null });
  /* A newer accepted version that casts her (the carried look, kept) has no need. */
  const kept = structuredClone(look); kept.version = 3; kept.content.pitches[1].cast = [{ characterId: "drawn-1", form: "a woman", why: NEED.why }];
  assert.deepEqual(filmCastNeeds([look, kept], null).needs, []);
  /* A draft is not the accepted look; an unreadable look reads as no needs, never as needs. */
  assert.equal(filmCastNeeds([{ ...look, status: "draft" }], null), null);
  assert.equal(filmCastNeeds([{ ...look, content: { version: 1, chosen: "B", pitches: [] } }], null), null);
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

async function mounted(context, reading, look) {
  browser(context);
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", song: null, targetDurationSeconds: 120, treatment: "Bandwidth walks the tunnels.", brief: "",
    directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: SHA, sourceSha: SHA, userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-16T09:00:00.000Z", planningJobId: "j" } };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [look], proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: reading } };
  const posts = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    if (parsed.pathname === "/api/projects/film-p/director") {
      if ((init.method ?? "GET") === "GET") return Response.json({ ...snapshot, project });
      const body = JSON.parse(init.body); posts.push(body);
      const message = (id, role, text) => ({ id, ts: "2026-11-16T10:00:01.000Z", role, shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: role === "user" ? "artist" : "system" } });
      return Response.json({ userMessage: message("u2", "user", body.text), assistantMessage: message("a2", "assistant", "Recorded."), conversation: snapshot });
    }
    assert.fail(`unexpected ${init.method ?? "GET"} ${parsed.pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const table = { current: true, stages: stages(key({ status: "ready" })), error: null, build: null, refresh: async () => {} };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: table.stages }), tab: "references", onNavigate: () => {} } }), {});
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  await settle();
  return { draw, settle, posts };
}

/* The look as the conversation holds it: a real Film look the strict parser accepts, its chosen pitch needing Bandwidth. */
async function acceptedLook() {
  const { filmLookFixture } = await import("./film-design-fixture.mjs");
  const content = filmLookFixture();
  content.pitches = content.pitches.map((pitch) => ({ ...pitch, cast: [{ needs: NEED.needs, why: NEED.why }], keyFrames: pitch.keyFrames.map((frame) => ({ ...frame, presence: "anonymous", characterId: null })) }));
  content.chosen = content.pitches[1].letter;
  return { id: "look-2", kind: "film.look", status: "accepted", version: 2, content };
}

test("mounted, the card draws on the artist's press with exactly the command it shows, and a candidate's pick is its own press", async (context) => {
  const look = await acceptedLook();
  assert.equal(filmCastNeeds([look], null).needs.length, 1, "the fixture look needs one character");
  const card = await mounted(context, assets(), look);
  const tree = card.draw();
  assert.match(flat(tree), /Draw Bandwidth \(drawn\)/);
  assert.match(flat(tree), /The exact words/);
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Bandwidth (drawn) candidates").length, 1);
  await clickRendered(renderedButton(tree, "Draw 3 candidates · 3 images · GPU"));
  await card.settle();
  assert.equal(card.posts.length, 1);
  assert.deepEqual(card.posts[0].command, { kind: "draw-asset-variant", binding, variantId: "variant-1", variantSha: VSHA, maxNewRuns: 3 });
  assert.match(card.posts[0].text, /^Draw 3 candidates of Bandwidth \(drawn\) from Bandwidth's own Full Body picture, at most 3 new images\.$/);
  assert.ok(card.posts[0].requestId, "a stable request id, so a reconnect cannot draw twice");
});

test("mounted, picking a finished candidate sends the pick for that exact picture and nothing official", async (context) => {
  const look = await acceptedLook();
  const card = await mounted(context, assets({ variants: [variant({ candidates: [done(0), done(1), done(2)] })] }), look);
  const tree = card.draw();
  const picks = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === "Pick this one");
  assert.equal(picks.length, 3);
  await clickRendered(picks[2]);
  await card.settle();
  assert.equal(card.posts.length, 1);
  assert.deepEqual(card.posts[0].command, { kind: "pick-asset-variant", binding, variantId: "variant-1", variantSha: VSHA, runId: "run-2", artSha256: "2".repeat(64) });
  assert.equal(card.posts[0].text, "I pick candidate 3 of Bandwidth (drawn).");
});

/* The press stays in view (owner, 2026-11-16, a screenshot of the card: three empty portrait frames filled the screen and
   the button that draws them sat under them, below the fold). The button comes before the candidates, an empty frame is
   a short slot, and a frame takes a portrait's height once its drawing is on the way or here. */
test("mounted, the card's button comes before the candidates, and an empty frame stays short until its drawing is on the way", async (context) => {
  const look = await acceptedLook();
  const card = await mounted(context, assets(), look);
  const tree = card.draw();
  const order = renderedNodes(tree, (node) => (node.type === "button" && flat(node) === "Draw 3 candidates · 3 images · GPU") || node.props?.["aria-label"] === "Bandwidth (drawn) candidates");
  assert.deepEqual(order.map((node) => node.type), ["button", "section"], "the press, then the candidates");
  const frame = (tree, index) => renderedNodes(renderedNodes(tree, (node) => node.props?.["data-cast-candidate"] === index)[0], (node) => node.type === "div")[0].props.className;
  assert.match(frame(tree, 0), /\bh-20\b/, "an empty frame is a short slot");
  assert.doesNotMatch(frame(tree, 0), /aspect-/);

  const drawing = await mounted(context, assets({ variants: [variant({ candidates: [done(0), candidate(1, { runId: "run-1", status: "rendering" }), candidate(2, { runId: "run-2", status: "queued" })] })] }), look);
  const filling = drawing.draw();
  for (const index of [0, 1, 2]) assert.match(frame(filling, index), /aspect-\[3\/4\]/, `candidate ${index + 1} holds a portrait's place once drawn or on the way`);
});
