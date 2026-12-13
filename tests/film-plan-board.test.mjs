/**
 * THE DIRECTOR'S PLAN IS SEEN, AND IT FILLS THE FILM (owner, 2026-11-17, a screenshot of Board: "the UI UX is bad...
 * they should see stuff the AI Director should have generated placeholders for scenes/shots"). The owner's film had one
 * scene the story gives no length; the Director timed it at 192 frames (0:08) against a 4320-frame (3:00) target, six
 * shots of one to two seconds, offered as "Looks right · continue" with nothing shown and only a report finding.
 *
 * Held here: the Board lays the plan out as placeholders with its length against the target; the card reads the
 * timing and, when the Director chose a length that misses the target, offers the exact correction instead of the
 * accept; the scene check blocks (and so retakes) a Director-timed miss but only reports the artist's declared
 * lengths; and the planner is told the target in frames.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmNextStep } from "@/lib/director/film-next-step";
import { filmPlanPlaceName, filmPlanPreview, filmPlanShotBounds, filmScenesPlainLines, filmScenesTargetNote } from "@/lib/director/film-plan-preview";
import { compileFilmScenePlan, filmDirectorTakeFrameBounds, parseFilmScenePlanV1, validateFilmScenePlanSource } from "@/lib/projects/planning/film-plan";
import { filmScenePlanMessages, filmShotsMessages } from "@/lib/projects/planning/prompts/film-plan";
import { filmPlanFixture, sceneProposal } from "./film-plan-fixture.mjs";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const SLOTS = [[32, "matrix-underworld", "She moves through the corridor."], [32, "matrix-underworld", "She reaches the fractal gate."], [40, "ltx-2-5-chamber", "She enters the chamber."],
  [32, "ltx-2-5-chamber", "She reaches for the artifact."], [32, "ltx-2-5-chamber", "Her fingers press against it."], [24, "ltx-2-5-chamber", "She stands in its light."]];
/* The owner's scene timing v1 (2026-11-17), its words shortened. */
const scenePlan = (fields = {}) => {
  let at = 0;
  const slots = SLOTS.map(([durationFrames, placeId, intention], slot) => { const row = { slot, startFrame: at, durationFrames, placeId, intention }; at += durationFrames; return row; });
  return { version: 1, sourceSha256: "s", clockSha256: "c", castPolicySha256: "p", clock: { version: 1, fps: 24, targetDurationSeconds: 180 }, castPolicy: { version: 1, policy: "ensemble" },
    target: { decimalSeconds: "180", durationFrames: 4320, fps: 24 }, totalFrames: 192, status: "conflict",
    conflicts: ["Scene durations total 192 frames; the explicit project target is 4320 frames. No duration was scaled."],
    scenes: [{ sourceSha256: "s", clockSha256: "c", castPolicySha256: "p", sceneId: "scene-1", sceneNumber: 1, startFrame: 0, durationFrames: 192,
      timing: { origin: "proposed", durationFrames: 192, reason: "Covers the arc." }, intention: "Her descent and her silent discovery of the artifact.", slots }], ...fields };
};
/* The same scene timed under the shot rule (owner, 2026-12-06): every shot 5 to 19 whole seconds, 0:34 in all. */
const WHOLE = [120, 144, 120, 168, 120, 144];
const rulePlan = (fields = {}) => {
  const plan = scenePlan(fields); let at = 0;
  plan.scenes[0].slots = plan.scenes[0].slots.map((slot, i) => { const row = { ...slot, startFrame: at, durationFrames: WHOLE[i] }; at += WHOLE[i]; return row; });
  plan.scenes[0].durationFrames = at; plan.scenes[0].timing = { ...plan.scenes[0].timing, durationFrames: at };
  plan.totalFrames = fields.totalFrames ?? at;
  return plan;
};
const art = (id, kind, key, version, status, content, stale = false) => ({ id, kind, key, version, status, content, stale, findings: [] });
const PLACE_NAMES = ["Matrix Underworld", "LTX 2.5 Chamber"];
const ARTIFACTS = [
  art("scenes-0", "film.scenes", "", 1, "superseded", scenePlan({ totalFrames: 4320 })),
  art("scenes-1", "film.scenes", "", 2, "draft", scenePlan()),
  art("scenes-stale", "film.scenes", "", 3, "draft", scenePlan(), true),
  art("place-a", "film.design.place", "ltx-2-5-chamber", 2, "accepted", { locationId: "loc-vault" }),
  art("place-b", "film.design.place", "matrix-underworld", 2, "accepted", { locationId: "loc-mu" }),
  art("shots-1", "film.shots", "scene-1", 1, "draft", { plan: { shots: [{ slot: 0, title: "Into the corridor" }] } }),
];

test("the plan in hand is the newest current version, laid out as timed shots in their places against the target", () => {
  const preview = filmPlanPreview({ artifacts: ARTIFACTS, placeNames: PLACE_NAMES });
  assert.deepEqual([preview.status, preview.version, preview.fit, preview.directorTimed, preview.scened, preview.shotCount, preview.totalSeconds, preview.targetSeconds], ["draft", 2, "short", true, false, 6, 8, 180]);
  const [first, , third] = preview.scenes[0].shots;
  assert.deepEqual(first, { number: 1, sceneId: "scene-1", slot: 0, startFrame: 0, durationFrames: 32, seconds: 32 / 24, startSeconds: 0, placeKey: "matrix-underworld", placeName: "Matrix Underworld", locationId: "loc-mu", what: "She moves through the corridor.", title: "Into the corridor", plan: null });
  assert.deepEqual([third.placeName, third.locationId, third.title, third.startSeconds], ["LTX 2.5 Chamber", "loc-vault", null, 64 / 24]);
  assert.equal(filmPlanPreview({ artifacts: [ARTIFACTS[3]] }), null, "no scene timing, no plan");
  const fits = filmPlanPreview({ artifacts: [art("s", "film.scenes", "", 1, "accepted", scenePlan({ totalFrames: 4320, status: "ready", conflicts: [] }))] });
  assert.deepEqual([fits.status, fits.fit], ["accepted", "fits"]);
});

test("the browser's shot bounds are the scene check's own", () => {
  for (const fps of [24, 25, 30]) assert.deepEqual(filmPlanShotBounds(fps), filmDirectorTakeFrameBounds(fps), "no shot under 5.6 s (owner, 2026-12-06)");
});

test("the timing reads in minutes and seconds, and the correction names the exact target and hold bounds", () => {
  const preview = filmPlanPreview({ artifacts: ARTIFACTS, placeNames: PLACE_NAMES });
  assert.deepEqual(filmScenesPlainLines(preview), [
    "The scenes run 0:08 in all; your film's target is 3:00.",
    "Scene 1 · 0:08 in 6 shots of 1–1.7 s: “Her descent and her silent discovery of the artifact.”",
  ]);
  const note = filmScenesTargetNote(preview);
  assert.match(note, /^The scenes total 192 frames \(0:08\), but the film's target is 4320 frames \(3:00\) at 24 fps\./);
  assert.match(note, /total exactly 4320 frames\. Each shot holds between 120 and 456 frames/);
  assert.equal(filmScenesTargetNote(filmPlanPreview({ artifacts: [art("s", "film.scenes", "", 1, "draft", scenePlan({ totalFrames: 4320, status: "ready", conflicts: [] }))] })), null);
});

/* ------------------------------------------------------------------ the card */

const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const STAGES = [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("c")]),
  row("film-design-place", [accepted("place-a", { key: "ltx-2-5-chamber" }), accepted("place-b", { key: "matrix-underworld" })], true), row("film-design-props", [accepted("props")]),
  row("film-scenes", [key({ status: "draft", draftIds: ["scenes-1"] })]), row("film-shots", [])];
const question = (fields = {}) => ({ binding: { messageId: "q-scenes", projectId: "film-p", stage: "film-scenes", key: "", artifactId: "scenes-1", artifactVersion: 2, contentSha: "c", inputsSha: "i" },
  options: [{ value: "accept", label: "Accept Film scene timing", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"],
  title: "Film scene timing · version 2 · your review", ...fields });
const NAMES = { "ltx-2-5-chamber": "LTX 2.5 Chamber", "matrix-underworld": "Matrix Underworld" };

test("a plan the Director timed off the target is a change to make, with the exact correction as its one press", () => {
  const view = filmNextStep({ stages: STAGES, question: question(), questionContent: scenePlan(), tab: "board", placeNames: NAMES });
  assert.deepEqual([view.phase, view.title, view.holdsQuestion, view.acceptAnyway], ["needs-change", "The scenes run 0:08, not 3:00", true, null]);
  assert.match(view.body, /the Director chose one, and it does not fill your film's 3:00/);
  assert.equal(view.primary.label, "Time them to 3:00 with the Director");
  assert.equal(view.primary.action.kind, "director-fix");
  /* It revises nothing (wave 2 corr-1): every other Director correction revises its bound version. */
  assert.equal(view.primary.action.revises, null);
  assert.match(view.primary.action.note, /total exactly 4320 frames/);
  assert.equal(view.lines[0], "The scenes run 0:08 in all; your film's target is 3:00.");
  const blockedOn = (content) => filmNextStep({ stages: STAGES, question: question({ blocked: true, options: [{ value: "accept", label: "Accept", detail: "", blockers: ["Scene durations total 192 frames…"] }] }),
    questionContent: content, questionFindings: [{ code: "FILM-TIMING", severity: "block", path: "scenes", message: "…" }], tab: "board", placeNames: NAMES });
  const blocked = blockedOn(rulePlan());
  assert.deepEqual([blocked.title, blocked.acceptAnyway], ["The scenes run 0:34, not 3:00", { stage: "film-scenes", artifactId: "scenes-1", blocks: 1 }], "a blocked miss can still be accepted with a reason");
  /* The accept route refuses shots outside the rule (owner, 2026-12-06), so the card never offers that accept. */
  assert.deepEqual([blockedOn(scenePlan()).title, blockedOn(scenePlan()).acceptAnyway], ["The scenes run 0:08, not 3:00", null]);
});

const SEQUENCES = [{ title: "The descent", intention: "She crosses the Underworld to the gate.", firstSlot: 0, slotCount: 2 }, { title: "The artifact", intention: "She finds it and touches it.", firstSlot: 2, slotCount: 4 }];

test("lengths the story declared are the artist's: shown against the target, never pushed back to the Director", () => {
  const declared = rulePlan();
  declared.scenes[0].timing = { origin: "declared", conversion: { decimalSeconds: "34", durationFrames: 816, fps: 24 } };
  declared.scenes[0].sequences = SEQUENCES;
  const view = filmNextStep({ stages: STAGES, question: question(), questionContent: declared, tab: "board", placeNames: NAMES });
  assert.deepEqual([view.phase, view.title, view.linesLabel], ["review", "Your film, scene by scene", "What the Director wrote"]);
  assert.deepEqual(view.lines, ["The scenes run 0:34 in all; your film's target is 3:00.",
    "Scene 1 · The descent · 0:11 in 2 shots of 5–6 s · Matrix Underworld: “She crosses the Underworld to the gate.”",
    "Scene 2 · The artifact · 0:23 in 4 shots of 5–7 s · LTX 2.5 Chamber: “She finds it and touches it.”"]);
  assert.deepEqual(view.primary, { label: "Yes, write my shot list", action: { kind: "director-accept" } });
});

/* Owner, 2026-12-06: "i should be able to tell it to redo all the shot lengths again?", "they all should be". */
test("a timing whose shots break the 5-to-19-whole-seconds rule is never a Yes: one press times the shots again, keeping each scene's length", () => {
  const old = scenePlan();
  old.scenes[0].timing = { origin: "declared", conversion: { decimalSeconds: "8", durationFrames: 192, fps: 24 } };
  old.scenes[0].sequences = SEQUENCES;
  const view = filmNextStep({ stages: STAGES, question: question(), questionContent: old, tab: "board", placeNames: NAMES });
  assert.deepEqual([view.phase, view.title, view.holdsQuestion, view.acceptAnyway ?? null], ["needs-change", "6 shots need new lengths", true, null]);
  assert.match(view.body, /^Shots 1 \(1\.33 s\), 2 \(1\.33 s\), 3 \(1\.67 s\), 4 \(1\.33 s\), 5 \(1\.33 s\), 6 \(1 s\) play under 5 s\. Every Film shot plays 5 to 19 whole seconds, and its clip is made 0\.6 s longer .* Nothing is drawn\.$/);
  assert.deepEqual([view.primary.label, view.primary.action.kind, view.primary.action.revises], ["Time the shots again with the Director · no GPU", "director-fix", null]);
  assert.match(view.primary.action.note, /keep the same events in the same order and each scene's length\.$/);
  const asks = filmNextStep({ stages: STAGES, question: question({ allowedCommands: ["accept-planning"] }), questionContent: old, tab: "board", placeNames: NAMES });
  assert.equal(asks.primary, null, "no correction allowed: the card says why and offers no press");
});

test("a timing with no scenes set up asks the Director for the scenes first, keeping its length and events", () => {
  const fits = rulePlan({ totalFrames: 4320, status: "ready", conflicts: [] });
  fits.scenes[0].durationFrames = 4320;
  const view = filmNextStep({ stages: STAGES, question: question(), questionContent: fits, tab: "board", placeNames: NAMES });
  assert.deepEqual([view.phase, view.title, view.holdsQuestion], ["review", "Set up the scenes first", true]);
  assert.match(view.body, /one run of 6 shots\. Scenes come first/);
  assert.equal(view.primary.label, "Set up the scenes with the Director · no GPU");
  /* An explicit "revise nothing" (wave 2 corr-1, critic conflict 13): setting the scenes up replaces the single-run timing. */
  assert.equal(view.primary.action.revises, null);
  assert.match(view.primary.action.note, /^Set up the scenes first, then the shots:.* Keep the film at exactly 4320 frames \(3:00\) and the same events in the same order\.$/);
  fits.scenes[0].sequences = SEQUENCES;
  assert.equal(filmNextStep({ stages: STAGES, question: question(), questionContent: fits, tab: "board", placeNames: NAMES }).primary.action.kind, "director-accept", "scenes set up: the ordinary accept");
});

/* ------------------------------------------------------------------ the planner */

test("the scene check blocks a Director-timed miss with the numbers to fix it, and only reports declared lengths", async () => {
  const { filmSceneTimingFinding } = await import("@/lib/projects/planning/stages/film-plan");
  const m = filmPlanFixture(25, 30);
  const plan = compileFilmScenePlan(sceneProposal(m), m);
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.value.status, "conflict");
  const finding = filmSceneTimingFinding(plan.value);
  assert.equal(finding.severity, "block");
  /* The retake is told the Director's take: since film-scenes@5 the model's 20 s, 500 frames at 25 fps (the 6 s cap of @3 made every shot one length). */
  assert.match(finding.message, /Scene 2 has no declared length, so propose its duration to bring all scenes to exactly 750 frames: 449 frames for it, each shot between 125 and 475 frames/);
  const declaredOnly = { ...plan.value, scenes: plan.value.scenes.map((scene) => ({ ...scene, timing: { origin: "declared", conversion: { decimalSeconds: "1", durationFrames: scene.durationFrames, fps: 25 } } })) };
  assert.equal(filmSceneTimingFinding(declaredOnly).severity, "report");
  const tooLong = { ...plan.value, target: { ...plan.value.target, durationFrames: 100 } };
  assert.equal(filmSceneTimingFinding(tooLong).severity, "report", "declared lengths alone past the target leave the Director nothing to fix");
});

test("the scene planner is told the film's target in frames and to fill it", () => {
  const text = filmScenePlanMessages(filmPlanFixture(24, 180), null)[1].content;
  assert.match(text, /^TARGET_FRAMES: 4320$/m);
  assert.match(text, /total exactly TARGET_FRAMES/);
  assert.match(filmScenePlanMessages(filmPlanFixture(24, null), null)[1].content, /^TARGET_FRAMES: null$/m);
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
const settle = async (runtime, draw) => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };

test("mounted, the Board's film timeline shows the plan as placeholders in their places, its length against the target, and writes nothing", async (context) => {
  browser(context);
  const film = { ...mkProject([]), id: "film-p", name: "Pulse", kind: "visual", targetDurationSeconds: 180 };
  const snapshot = { messages: [], question: question(), summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: ARTIFACTS,
    story: { sourceSha: "s", proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null,
      content: { title: "T", outline: "O", characters: [], locations: [{ name: "Matrix Underworld", description: "", libraryId: "loc-mu" }, { name: "LTX 2.5 Chamber", description: "" }] } } } } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") assert.fail(`no write: ${path}`);
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project: film });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-plan-board", "@/components/timeline/film-timeline"] });
  context.after(() => runtime.dispose());
  const { FilmTimeline } = await runtime.load("@/components/timeline/film-timeline");
  const locations = [{ id: "loc-vault", name: "Circuit Vault", image: { filename: "vault.png", subfolder: "location-library/loc-vault", type: "output" } },
    { id: "loc-mu", name: "Matrix Underworld", image: { filename: "mu.png", subfolder: "location-library/loc-mu", type: "output" } }];
  const draw = () => runtime.render(() => ({ type: FilmTimeline, props: { project: film, locations, characters: [], onBoardChanged() {}, onProjectChanged() {} } }), {});
  const tree = await settle(runtime, draw);
  const board = renderedNodes(tree, (node) => node.props?.["data-film-timeline"] !== undefined)[0];
  assert.ok(board, "the plan is on the Board");
  assert.equal(board.props["data-film-timeline"], "plan");
  assert.match(flat(renderedNodes(board, (node) => node.type === "header")[0]), /Draft plan v2 · waiting for you 0:08 of your 3:00/, "its length against the target");
  assert.match(flat(board), /2:52 of your film has no shots yet\. The card above asks the Director to time it to the target\./);
  assert.equal(renderedNodes(board, (node) => node.props?.["data-film-slot"] !== undefined).length, 6, "every shot on the strip");
  const shots = renderedNodes(board, (node) => node.props?.["data-film-plan-shot"] !== undefined);
  assert.equal(shots.length, 6, "and the scene's cards under it");
  assert.match(flat(shots[0]), /^01 1\.3 s Matrix Underworld Into the corridor She moves through the corridor\./);
  assert.match(flat(shots[2]), /^03 1\.7 s LTX 2\.5 Chamber Shot 3 She enters the chamber\./);
  assert.ok(String(renderedNodes(shots[2], (node) => node.type === "img")[0].props.src).includes("vault.png"), "the chamber's shots are framed by the place it is kept as");
});

/* ------------------------------------------------------------------ the shot list's production plan */

const VISUAL = { placeId: "ltx-2-5-chamber", facetId: "facet-artifact", presence: { kind: "cast", characterId: "bw-1", wardrobe: "upper" }, frame: { kind: "size", size: "close" },
  placement: "left", head: "three-quarter-right", gazeTarget: "the artifact", action: "She reaches toward the artifact.", props: ["ltx-2-5-artifact"],
  words: "A woman reaches toward a smooth obsidian cylinder on a stone base.", motion: { subject: "Her hand closes on the cylinder.", envStems: [], move: "push-in", destination: "artifact base" }, lane: "i2v" };
const PLANNED = [
  ...ARTIFACTS.filter((row) => row.kind !== "film.shots"),
  art("cast-6", "film.design.presence", "", 6, "accepted", { people: [], nonPerson: [{ name: "LTX 2.5 Artifact", renderedAs: "a cylinder" }] }),
  art("place-a2", "film.design.place", "ltx-2-5-chamber", 3, "accepted", { locationId: "loc-vault", facets: [{ id: "facet-artifact", subject: "Artifact", paragraph: "…" }] }),
  art("shots-2", "film.shots", "scene-1", 1, "draft", { plan: { shots: [
    { slot: 2, title: "The reach", visual: VISUAL },
    { slot: 3, title: "The chamber", visual: { ...VISUAL, presence: { kind: "none" }, frame: { kind: "open", distance: "extreme-wide" }, placement: "unset", head: null, gazeTarget: null, action: null, props: [], motion: { subject: null, envStems: [], move: "pull-back", destination: null } } },
  ] } }),
];

test("the shot list's plan reads as framing, who stands where, how they look, the camera move, what moves, the props and the picture", () => {
  const preview = filmPlanPreview({ artifacts: PLANNED, placeNames: PLACE_NAMES, castNames: { "bw-1": "Bandwidth" } });
  const [, , reach, chamber] = preview.scenes[0].shots;
  assert.equal(preview.scenes[0].planned, true);
  assert.deepEqual(reach.plan, { frame: "Close-up", scale: "close", placement: "left", part: "Artifact", cast: [{ name: "Bandwidth", libraryId: "bw-1", distant: false }], someone: null,
    look: "turned three-quarters right, looking at the artifact", action: "She reaches toward the artifact.", moves: "Her hand closes on the cylinder.",
    camera: { move: "push-in", words: "pushes in", destination: "artifact base" }, props: ["LTX 2.5 Artifact"], words: VISUAL.words });
  assert.deepEqual([chamber.title, chamber.plan.frame, chamber.plan.scale, chamber.plan.cast, chamber.plan.camera.words, chamber.plan.moves], ["The chamber", "Extreme wide, open", "wide", [], "pulls back", null]);
  assert.equal(filmPlanPreview({ artifacts: ARTIFACTS }).scenes[0].shots[2].plan, null, "before the shot list a shot has no plan to draw");
});

test("mounted, a planned shot is drawn as a storyboard frame: her figure at the planned size and side, the camera's arrows, her motion, and every word in full", async (context) => {
  browser(context);
  const film = { ...mkProject([]), id: "film-p", name: "Pulse", kind: "visual", targetDurationSeconds: 180 };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: PLANNED,
    story: { sourceSha: "s", proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null,
      content: { title: "T", outline: "O", characters: [{ name: "Bandwidth", role: "lead", design: "", libraryId: "bw-1" }], locations: [{ name: "Matrix Underworld", description: "", libraryId: "loc-mu" }, { name: "LTX 2.5 Chamber", description: "" }] } } } } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") assert.fail(`no write: ${path}`);
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project: film });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-plan-board", "@/components/timeline/film-timeline"] });
  context.after(() => runtime.dispose());
  const { FilmTimeline } = await runtime.load("@/components/timeline/film-timeline");
  const locations = [{ id: "loc-vault", name: "Circuit Vault", image: { filename: "vault.png", subfolder: "location-library/loc-vault", type: "output" } }];
  const characters = [{ id: "bw-1", name: "Bandwidth", image: null, views: { headshot: { filename: "bw-head.png", subfolder: "character-library/bw-1", type: "output" } } }];
  const draw = () => runtime.render(() => ({ type: FilmTimeline, props: { project: film, locations, characters, onBoardChanged() {}, onProjectChanged() {} } }), {});
  const tree = await settle(runtime, draw);
  const cardsOf = renderedNodes(tree, (node) => node.props?.["data-film-cards"] !== undefined)[0];
  const shots = renderedNodes(cardsOf, (node) => node.props?.["data-film-plan-shot"] !== undefined);
  const reach = shots[2];
  const marks = renderedNodes(reach, (node) => node.props?.["data-film-plan-marks"] !== undefined)[0];
  assert.equal(marks.props["data-film-plan-marks"], "close");
  assert.equal(renderedNodes(marks, (node) => node.props?.["data-figure"] === "close").length, 1, "one figure, close");
  assert.ok(String(renderedNodes(marks, (node) => node.type === "image")[0].props.href).includes("bw-head.png"), "her headshot is the figure's head");
  assert.equal(renderedNodes(marks, (node) => node.props?.["data-camera-arrow"] === "in").length, 4, "a push-in draws four arrows inward");
  assert.equal(renderedNodes(marks, (node) => node.props?.["data-subject-motion"] !== undefined).length, 3, "what moves is marked beside her");
  const crop = renderedNodes(reach, (node) => node.type === "img")[0];
  assert.deepEqual(crop.props.style, { transform: "scale(2.2)", transformOrigin: "28% 55%" }, "the place is cropped to the close-up, toward her side");
  assert.equal(flat(reach).replace(/ Sketch not yet · .*$/, ""), "03 1.7 s LTX 2.5 Chamber · Artifact The reach Framing Close-up · Bandwidth on the left, turned three-quarters right, looking at the artifact Action She reaches toward the artifact. Camera The camera pushes in, ending on artifact base What moves Her hand closes on the cylinder. Props: LTX 2.5 Artifact The picture A woman reaches toward a smooth obsidian cylinder on a stone base.");
  assert.equal(renderedNodes(cardsOf, (node) => /truncate|line-clamp/.test(String(node.props?.className ?? ""))).length, 0, "no text on the plan's cards is cut off");
  const chamber = shots[3];
  assert.equal(renderedNodes(chamber, (node) => node.props?.["data-figure"] !== undefined).length, 0, "no one in the empty chamber");
  assert.equal(renderedNodes(chamber, (node) => node.props?.["data-camera-arrow"] === "out").length, 4, "a pull-back draws four arrows outward");
  assert.match(flat(chamber), /No one in frame/);
});

/* ------------------------------------------------------------------ scenes, then shots */

test("the timing sets up scenes inside a story unit, then their shots, and the plan reads back, re-validates and reaches the shot list", () => {
  const m = filmPlanFixture(25, null), flatProposal = sceneProposal(m);
  const second = flatProposal.scenes[1];
  const nested = { ...flatProposal, scenes: [flatProposal.scenes[0], { sceneId: second.sceneId, timing: second.timing, intention: second.intention,
    sequences: [{ title: "The wait", intention: "He waits by the door.", slots: [second.slots[0]] }, { title: "The door", intention: "The door gives way.", slots: [second.slots[1]] }] }] };
  const compiled = compileFilmScenePlan(nested, m);
  assert.equal(compiled.ok, true, compiled.error);
  assert.deepEqual(compiled.value.scenes[1].sequences, [{ id: `${second.sceneId}-scene-1`, title: "The wait", intention: "He waits by the door.", firstSlot: 0, slotCount: 1 },
    { id: `${second.sceneId}-scene-2`, title: "The door", intention: "The door gives way.", firstSlot: 1, slotCount: 1 }], "each scene is recorded with its own id (v2)");
  assert.equal(compiled.value.scenes[0].sequences, undefined, "a flat source scene records no scenes");
  assert.deepEqual(compiled.value.scenes[1].slots, compileFilmScenePlan(flatProposal, m).value.scenes[1].slots, "scenes group the same shots; timing is unchanged");
  const stored = JSON.parse(JSON.stringify(compiled.value));
  assert.deepEqual(parseFilmScenePlanV1(stored).value, compiled.value);
  assert.equal(validateFilmScenePlanSource(stored, m).ok, true);
  const moved = JSON.parse(JSON.stringify(stored)); moved.scenes[1].sequences[0].slotCount = 2; moved.scenes[1].sequences[1].slotCount = 0;
  assert.equal(parseFilmScenePlanV1(moved).ok, false, "a scene with no shots is refused");
  const empty = { ...nested, scenes: [nested.scenes[0], { ...nested.scenes[1], sequences: [{ title: "The wait", intention: "x", slots: [] }] }] };
  assert.equal(compileFilmScenePlan(empty, m).ok, false);
  const text = filmScenePlanMessages(m, null)[1].content;
  assert.match(text, /sequences:\[\{title,intention,slots:\[\{durationFrames,placeId,intention\}\]\}\]/);
  assert.match(text, /SET UP THE SCENES, THEN THE SHOTS\./);
  const shots = filmShotsMessages(m, compiled.value, second.sceneId, null)[1].content;
  assert.match(shots, /^SCENES_JSON: \[\{"title":"The wait","intention":"He waits by the door\.","slots":\[0\]\},\{"title":"The door","intention":"The door gives way\.","slots":\[1\]\}\]$/m);
});

test("the Board and card read the Director's scenes as scenes: each titled, timed, placed, with its own shots", () => {
  const scened = scenePlan(); scened.scenes[0].sequences = SEQUENCES;
  const preview = filmPlanPreview({ artifacts: [art("s", "film.scenes", "", 1, "draft", scened)], placeNames: PLACE_NAMES });
  assert.equal(preview.scened, true);
  assert.deepEqual(preview.scenes.map((scene) => [scene.number, scene.title, scene.places, scene.seconds, scene.startSeconds, scene.shots.map((shot) => shot.number)]),
    [[1, "The descent", ["Matrix Underworld"], 64 / 24, 0, [1, 2]], [2, "The artifact", ["LTX 2.5 Chamber"], 128 / 24, 64 / 24, [3, 4, 5, 6]]]);
});

/* Owner's film, 2026-12-04: "hvervargata crag in summer" under a scene at Hvervárgata Crag, in a wall of text. */
test("the scenes are shown as cards by their places, and a place keeps its accents", () => {
  const scenes = rulePlan(); scenes.scenes[0].timing = { origin: "declared", conversion: { decimalSeconds: "34", durationFrames: 816, fps: 24 } }; scenes.scenes[0].sequences = SEQUENCES;
  const view = filmNextStep({ stages: STAGES, question: question(), questionContent: scenes, tab: "board", placeNames: NAMES });
  assert.deepEqual(view.cards.map((card) => [card.placeId, card.name, card.note]), [["matrix-underworld", "1. The descent", "0:11 · 2 shots"], ["ltx-2-5-chamber", "2. The artifact", "0:23 · 4 shots"]]);
  /* Owner's film, 2026-12-06: the cards showed the look's pictures, "these are not what I am using". Each names the location its place is kept as. */
  const kept = filmNextStep({ stages: STAGES, question: question(), questionContent: scenes, tab: "board", placeNames: NAMES, placeLocations: { "ltx-2-5-chamber": "loc-vault" } });
  assert.deepEqual(kept.cards.map((card) => card.locationId), [undefined, "loc-vault"], "a place kept in the library is shown by its own pictures; one not kept yet by the look's");
  assert.equal(filmPlanPlaceName("hvervargata-crag-in-summer", ["Hvervárgata Crag in summer"]), "Hvervárgata Crag in summer");
});
