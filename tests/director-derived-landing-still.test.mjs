/**
 * A LANDING'S STILL IS AN EDIT OF ITS OPENING'S STILL (MEASURED_REFERENCE §8bw).
 *
 * The bridge lane interpolates only what differs between its two pictures, so
 * a landing drawn separately arrived as a dissolve or a hard cut, and one
 * EDITED from the opening transformed in place across the whole take. §8bw had
 * to upload a copy of the opening to get that, because a still direction's
 * plate could only be the shot's own keyframe. These tests hold the derived
 * landing the Director now binds:
 *
 *   - the one composed instruction (`composeLandingInstruction`), byte for byte;
 *   - binding: the predecessor's accepted still by its bytes and its Run, the
 *     exact instruction and nothing else, never the landing's own drawing;
 *   - a refusal, naming the shot to render first, while the opening has no
 *     still (never a silent fall back to words or a drawing);
 *   - staleness: redrawing the opening stales the landing's direction and its
 *     still, and a rebind follows the new still;
 *   - the lane rule: a bridge onto a well-formed landing keeps place, facet and
 *     frame and differs only by the change; the same-view rule is unchanged;
 *   - the batch: opening still, landing still, bridge clip, and a landing is
 *     never drawn from its own words;
 *   - every direction, plan and Shot Spec stored before this parses unchanged.
 *
 * The bridge runs only on the DGX Spark, so the policy is pinned there before
 * the first read (`currentRuntimePolicy` caches, and the suite pins the 5090).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { CAST_NAME, PALETTE_GROUPS, PLACES, design, presence, spec, timing } from "./fixtures/director-design-fixtures.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const compose = await import("@/lib/projects/planning/compose-panel");
const still = await import("@/lib/projects/planning/director-still");
const motion = await import("@/lib/projects/planning/director-motion");
const binder = await import("@/lib/projects/planning/director-stills-server");
const directions = await import("@/lib/projects/artist-still-direction");
const authority = await import("@/lib/projects/artist-still-direction-authority");
const continuity = await import("@/lib/continuity/plan");
const { shotReadiness } = await import("@/lib/projects/shot-readiness");
const { renderVerbTargets } = await import("@/lib/projects/render-queue-order");
const batchPlan = await import("@/lib/projects/render-batch-plan");
const { batchKeyframeLandingRefusal } = await import("@/lib/projects/render-batch-server");
const boardTypes = await import("@/lib/projects/storyboard-board-types");
const directorTypes = await import("@/lib/projects/planning/director-types");
const store = await import("@/lib/projects/store");
const artistContract = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const settleModule = await import("@/lib/projects/planning/stages/shots-shared");

/* The measured Breakthrough landing (§8bw, the lab's shortlist), cut to three things that stay. */
const LANDING = Object.freeze({
  change: "A blinding white light now burns inside the lump of terracotta clay and shines out through deep splits across its surface.",
  keeps: ["the wheel", "the shelves", "the window"],
});
const LANDING_TEXT = "A blinding white light now burns inside the lump of terracotta clay and shines out through deep splits across its surface. The wheel, the shelves and the window stay exactly as they are.";

const GROUPS = PALETTE_GROUPS.map((group) => ({ ...group, finishSentence: "Soft graphite on warm paper, quiet and matte." }));
const designFor = () => ({ presence: presence(), places: PLACES, paletteGroups: GROUPS });

/* ------------------------------------------------------------ the instruction */

test("the landing's instruction is the change, then what stays, and nothing else", () => {
  assert.equal(still.composeLandingInstruction(LANDING), LANDING_TEXT, "the shared contract, byte for byte");
  /* A bare noun is given its article; the change is given its full stop; one keep reads as one. */
  assert.equal(
    still.composeLandingInstruction({ change: "The lump is now a tall vase", keeps: ["wheel", "Wooden shelves", "the neon tube", "the window", "the city"] }),
    "The lump is now a tall vase. The wheel, the wooden shelves, the neon tube, the window and the city stay exactly as they are.",
  );
  /* One thing that stays is singular; one plural thing, or two, keep the measured sentence (review of 3efa35ef). */
  assert.equal(
    still.composeLandingInstruction({ change: "Fire now pours out of the vase.", keeps: ["the room"] }),
    "Fire now pours out of the vase. The room stays exactly as it is.",
  );
  assert.equal(
    still.composeLandingInstruction({ change: "Fire now pours out of the vase.", keeps: ["the shelves"] }),
    "Fire now pours out of the vase. The shelves stay exactly as they are.",
  );
  assert.equal(
    still.composeLandingInstruction({ change: "Fire now pours out of the vase.", keeps: ["the shelf and its vessels"] }),
    "Fire now pours out of the vase. The shelf and its vessels stay exactly as they are.",
  );
  assert.equal(
    still.composeLandingInstruction({ change: "Fire now pours out of the vase.", keeps: ["the shelf of vessels"] }),
    "Fire now pours out of the vase. The shelf of vessels stays exactly as it is.",
  );
  assert.equal(
    still.composeLandingInstruction({ change: "Fire now pours out of the vase.", keeps: ["the glass"] }),
    "Fire now pours out of the vase. The glass stays exactly as it is.",
  );
  /* No composer line of any kind: nothing about images, pictures or references (§8k). */
  assert.doesNotMatch(still.composeLandingInstruction(LANDING), /\b(?:image|picture|reference|use)\b/i);
  /* The Director's checked form refuses a name or a reference line in the brain's words, never repairs it. */
  assert.equal(still.composeDirectorLandingStillText(LANDING, { names: [CAST_NAME] }).ok, true);
  const named = still.composeDirectorLandingStillText({ ...LANDING, change: "Zero now stands in the light." }, { names: [CAST_NAME] });
  assert.equal(named.ok, false);
  assert.match(named.error, /name Zero/);
  const talking = still.composeDirectorLandingStillText({ ...LANDING, change: "Use Image 1 and add a light." }, { names: [] });
  assert.equal(talking.ok, false);
  assert.match(talking.error, /Use Image/);
  /*
   * ANY TALK ABOUT THE INPUTS, not only "Use Image" (review of 82b624d5): the
   * render batch previews and accepts a landing's edit with no one reading
   * it, so every way the brain can name an input is refused here.
   */
  for (const change of [
    "The figure from Image 1 is now lit.",
    "The wheel in the reference image is now glowing.",
    "Picture 1's wheel is now glowing.",
    "The wheel of picture two is now glowing.",
    "The wheel in the first image is now glowing.",
  ]) {
    const refused = still.composeDirectorLandingStillText({ ...LANDING, change }, { names: [] });
    assert.equal(refused.ok, false, change);
    assert.match(refused.error, /talk about a reference image/, change);
  }
  const kept = still.composeDirectorLandingStillText({ ...LANDING, keeps: ["the picture window", "the reference shelf"] }, { names: [] });
  assert.equal(kept.ok, true, "a picture window or a shelf named reference is a thing of the room");
});

/* ------------------------------------------------------------ binding */

const OPENING_STILL = ref("opening-still.png", "keyframes");
const REDRAWN_STILL = ref("opening-redrawn.png", "keyframes");
const BYTES = {
  "opening-still.png": "1".repeat(64),
  "opening-redrawn.png": "2".repeat(64),
  "panel-a.png": "3".repeat(64),
  "panel-b.png": "4".repeat(64),
};
const art = (filename) => ({ runId: `sketch-${filename.replace(/\W/g, "")}`, ref: ref(filename, "tests"), width: 1024, height: 576, sourceSha256: "d".repeat(64), settledAt: "2026-09-25T00:00:00.000Z" });

function plannedPanel(id, planExtra = {}, fields = {}) {
  const result = compose.composeDirectorPanel({
    spec: spec(fields), design: design(), timing: timing(), artifactId: "artifact-1", runSeed: 7, mode: "director", castNames: [CAST_NAME],
  });
  assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
  return {
    id, order: 0, subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null,
    createdAt: "2026-09-25T00:00:00.000Z", updatedAt: "2026-09-25T00:00:00.000Z",
    ...result.panel,
    plan: {
      ...result.panel.plan,
      frame: spec(fields).frame,
      motion: { subject: null, envStems: ["dust hangs in the air"], move: "push-in", destination: "the pumps", layers: ["drums"] },
      lane: "i2v",
      ...planExtra,
    },
  };
}

/** Two shots of one scene: the opening (a bridge) and its landing, each built from a planned panel. */
function landingHarness(options = {}) {
  const openingPanel = { ...plannedPanel("panel-a", { lane: "bridge" }), art: art("panel-a.png") };
  /* The landing HAS a drawing of its own, so binding it would be possible, and must not happen. */
  const landingPanel = { ...plannedPanel("panel-b", { landing: options.landing ?? LANDING, ...(options.landingPlan ?? {}) }, { slot: 1 }), order: 1, art: art("panel-b.png") };
  const opening = {
    id: "shot-a", index: 0, sceneNumber: 1, label: "Opening", prompt: "The forecourt.", seed: 11, width: 1024, height: 576,
    storyboardPanelId: "panel-a", castMemberIds: [], stillEngine: null, status: "completed", stage: "keyframe_ready",
    keyframe: options.noOpening ? null : OPENING_STILL, keyframeRunId: options.noOpening ? null : "run-a", ...(options.opening ?? {}),
  };
  const landing = {
    id: "shot-b", index: 1, sceneNumber: 1, label: "Landing", prompt: "The forecourt, changed.", seed: 12, width: 1024, height: 576,
    storyboardPanelId: "panel-b", castMemberIds: [], stillEngine: null, status: "draft", stage: "idle", keyframe: null, ...(options.landingShot ?? {}),
  };
  const project = { id: "project-1", name: "Landing", shots: options.shots ? options.shots(opening, landing) : [opening, landing], storyboardBoard: { panels: [openingPanel, landingPanel, ...(options.extraPanels ?? [])], casting: [] } };
  const calls = { commits: [], maintenance: 0 };
  const deps = {
    getProject: async () => structuredClone(project),
    staleSketchPanelIds: async () => [],
    design: designFor,
    names: async () => [CAST_NAME],
    referenceShas: async () => ({}),
    planOutOfDate: async () => null,
    direction: {
      getProject: async () => structuredClone(project),
      readArtifact: async (r) => ({ sha256: BYTES[r.filename] ?? "f".repeat(64), byteLength: 2048 }),
      now: () => "2026-09-25T12:00:00.000Z",
      commit: async (_projectId, shotId, _expected, direction, verify) => {
        await verify();
        calls.commits.push({ shotId, direction });
        project.shots.find((shot) => shot.id === shotId).stillDirection = direction;
        return { outcome: "saved", project: structuredClone(project) };
      },
    },
    setStillEngine: async (_projectId, shotId, engine) => {
      project.shots.find((shot) => shot.id === shotId).stillEngine = engine;
    },
    /* The engines this machine cannot draw with (by default: none). */
    engineRefusal: (engine) => ((options.refusedEngines ?? []).includes(engine) ? `This machine does not draw with ${engine}.` : null),
    maintenance: async (_projectId, _shotId, action) => {
      calls.maintenance += 1;
      return action();
    },
  };
  const commitsFor = (shotId) => calls.commits.filter((entry) => entry.shotId === shotId).map((entry) => entry.direction);
  return { project, opening, landing, deps, calls, commitsFor };
}

test("a landing binds its predecessor's accepted still by its bytes and Run, and the exact composed instruction", async () => {
  const h = landingHarness();
  const result = await binder.bindDirectorStills("project-1", {}, h.deps);
  const byShot = Object.fromEntries(result.shots.map((entry) => [entry.shotId, entry]));
  assert.equal(byShot["shot-a"].outcome, "bound", JSON.stringify(byShot["shot-a"]));
  assert.equal(byShot["shot-b"].outcome, "bound", JSON.stringify(byShot["shot-b"]));
  const [direction] = h.commitsFor("shot-b");
  assert.equal(direction.exactInstruction, LANDING_TEXT, "the instruction is composeLandingInstruction, byte for byte");
  assert.deepEqual(direction.inputs, [{
    role: "composition",
    origin: { kind: "landing", shotId: "shot-a", runId: "run-a" },
    ref: OPENING_STILL,
    sha256: BYTES["opening-still.png"],
    byteLength: 2048,
  }], "one input: the opening's still, by its bytes; not the landing's own drawing, and no identity");
  assert.doesNotMatch(direction.exactInstruction, /\b(?:image|picture)\b/i);
  assert.equal(h.landing.stillEngine, "flux2-klein-base", "the klein edit lane, where this machine draws with it");
  /* The opening binds its own drawing, as every planned panel does. */
  assert.equal(h.commitsFor("shot-a")[0].inputs[0].origin.kind, "drawing");
  /* Binding twice writes nothing the second time. */
  const again = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, h.deps);
  assert.equal(again.shots[0].outcome, "already-bound");
  assert.equal(h.commitsFor("shot-b").length, 1);
});

test("a landing refuses before its predecessor has a still, names that shot, and never falls back to its drawing or its words", async () => {
  const h = landingHarness({ noOpening: true });
  const result = await binder.bindDirectorStills("project-1", {}, h.deps);
  const landing = result.shots.find((entry) => entry.shotId === "shot-b");
  assert.equal(landing.outcome, "refused");
  assert.match(landing.reason, /Render that shot's still first, then bind this one/);
  assert.equal(landing.awaitingShotId, "shot-a", "the one-shot is told which still to render first");
  assert.equal(h.commitsFor("shot-b").length, 0, "nothing bound: not the landing's own drawing, not its words");
  assert.equal(result.shots.find((entry) => entry.shotId === "shot-a").outcome, "bound", "the opening binds as today");

  /* An opening still being drawn right now is not bound to either. */
  const drawing = landingHarness({ opening: { status: "rendering", stage: "keyframe" } });
  const waiting = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, drawing.deps);
  assert.equal(waiting.shots[0].outcome, "refused");
  assert.equal(waiting.shots[0].awaitingShotId, "shot-a");
  assert.match(waiting.shots[0].reason, /being drawn now/);

  /* A landing that opens its scene has no opening to edit. */
  const first = landingHarness({ opening: { sceneNumber: 0 } });
  const alone = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, first.deps);
  assert.equal(alone.shots[0].outcome, "refused");
  assert.match(alone.shots[0].reason, /opens its scene/);
  assert.equal(first.commitsFor("shot-b").length, 0);
});

test("a landing edits the still of its PLAN'S opening; a shot put in front of it, or an opening no shot was built from, is refused", async () => {
  /* Another shot, with a still of its own, between the opening and its landing. */
  const between = (opening) => ({
    ...structuredClone(opening), id: "shot-x", index: 1, label: "Between", storyboardPanelId: "panel-x",
    keyframe: ref("between.png", "keyframes"), keyframeRunId: "run-x",
  });
  const inserted = landingHarness({
    shots: (opening, landing) => [opening, between(opening), { ...landing, index: 2 }],
    extraPanels: [{ ...plannedPanel("panel-x", {}, { slot: 0, words: "The pumps close up under the canopy, the payphone beyond them." }), order: 2, art: art("panel-a.png") }],
  });
  const refused = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, inserted.deps);
  assert.equal(refused.shots[0].outcome, "refused", JSON.stringify(refused.shots[0]));
  assert.match(refused.shots[0].reason, /“Between” comes before it in its scene/);
  assert.equal(inserted.commitsFor("shot-b").length, 0, "never an edit of the shot that merely comes before it");

  /* The opening's shot deleted: the shot before the landing is not its opening. */
  const deleted = landingHarness({ shots: (opening, landing) => [between(opening), { ...landing, index: 2 }] });
  const gone = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, deleted.deps);
  assert.equal(gone.shots[0].outcome, "refused");
  assert.match(gone.shots[0].reason, /no shot has been built from the opening's panel/);
  assert.equal(deleted.commitsFor("shot-b").length, 0);

  /* The two plans must be an opening and its landing: the same frame, place, facet and presence. */
  const reframed = landingHarness({ landingPlan: { frame: { kind: "size", size: "close" } } });
  const mismatch = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, reframed.deps);
  assert.equal(mismatch.shots[0].outcome, "refused");
  assert.match(mismatch.shots[0].reason, /keeps this shot's frame/);
  const elsewhere = landingHarness({ landingPlan: { placeId: "shore" } });
  assert.match((await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, elsewhere.deps)).shots[0].reason, /same place and facet/);
});

test("a landing draws with its opening's still model where this machine can, else the bind's", async () => {
  const card = landingHarness({ opening: { stillEngine: "flux2-klein-base-card" } });
  const bound = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, card.deps);
  assert.equal(bound.shots[0].outcome, "bound", JSON.stringify(bound.shots[0]));
  assert.equal(card.landing.stillEngine, "flux2-klein-base-card", "the edit runs on the model that drew the picture it edits");
  /* A model this machine does not draw with: the bind's own model. */
  const refusedCard = landingHarness({ opening: { stillEngine: "flux2-klein-base-card" }, refusedEngines: ["flux2-klein-base-card"] });
  await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, refusedCard.deps);
  assert.equal(refusedCard.landing.stillEngine, "flux2-klein-base");
  /* An opening with no model recorded: the bind's own model, as before. */
  const plain = landingHarness();
  await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, plain.deps);
  assert.equal(plain.landing.stillEngine, "flux2-klein-base");
});

test("an uncast figure in both an opening and its landing binds; a figure in one of them only is refused", async () => {
  const stranger = { kind: "anonymous", what: "a small figure in a long red coat" };
  const both = landingHarness({ landingPlan: { presence: stranger } });
  both.project.storyboardBoard.panels[0].plan = { ...both.project.storyboardBoard.panels[0].plan, presence: stranger };
  const bound = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, both.deps);
  assert.equal(bound.shots[0].outcome, "bound", JSON.stringify(bound.shots[0]));
  const one = landingHarness({ landingPlan: { presence: stranger } });
  const refused = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, one.deps);
  assert.equal(refused.shots[0].outcome, "refused");
  assert.match(refused.shots[0].reason, /never appear or leave/);
});

test("a landing holds its opening's cast: with no identity reference, different people in the opening refuse", async () => {
  const h = landingHarness({ opening: { castMemberIds: ["char-zero"] } });
  const result = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, h.deps);
  assert.equal(result.shots[0].outcome, "refused");
  assert.match(result.shots[0].reason, /holds different people/);
  const same = landingHarness({ opening: { castMemberIds: ["char-zero"] }, landingShot: { castMemberIds: ["char-zero"] } });
  const bound = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, same.deps);
  assert.equal(bound.shots[0].outcome, "bound", JSON.stringify(bound.shots[0]));
  assert.equal(same.commitsFor("shot-b")[0].inputs.length, 1, "the person is in the still it edits; no second picture of them");
});

test("redrawing the opening stales the landing's direction and its still; a rebind follows the new still", async () => {
  const h = landingHarness();
  await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, h.deps);
  const [direction] = h.commitsFor("shot-b");
  assert.equal(authority.stillDirectionInputConflict(h.project, h.landing, direction), null, "bound to the still the opening shows");

  /* The landing's still, drawn from that direction and adopted with its record. */
  Object.assign(h.landing, {
    keyframe: ref("landing-still.png", "keyframes"), keyframeRunId: "run-b", status: "completed", stage: "done",
    clip: ref("landing-clip.mp4", "video"), clipRunId: "clip-b", prompt: LANDING_TEXT,
    keyframeOpening: { keyframeRunId: "run-b", shotId: "shot-a", runId: "run-a", keyframe: OPENING_STILL },
  });
  Object.assign(h.opening, { stage: "done", clip: ref("opening-clip.mp4", "video"), clipRunId: "clip-a", status: "completed" });
  assert.equal(continuity.landingStillOpeningChange(h.project, h.landing), null);
  assert.equal(shotReadiness(h.project, h.landing).code, null);
  assert.deepEqual(batchPlan.selectRenderBatchShotIds(h.project, "generate-all", "dgx-spark"), [], "nothing to do while the pair agrees");
  assert.equal(batchPlan.batchShotNeedsStill(h.project, h.landing), false, "a current landing still is kept");
  assert.equal(batchPlan.batchShotNeedsStill(h.project, { ...h.landing, keyframe: null }), true, "no still: drawn");

  /* The opening's still is redrawn (a new Run, a new file; its clip is cleared, as adoption does). */
  Object.assign(h.opening, { keyframe: REDRAWN_STILL, keyframeRunId: "run-a2", clip: null, clipRunId: null, stage: "keyframe_ready" });
  assert.match(authority.stillDirectionInputConflict(h.project, h.landing, direction), /“Opening” that this landing edits has been redrawn since/);
  assert.match(continuity.landingStillOpeningChange(h.project, h.landing), /earlier still of “Opening”, which has been redrawn since/);
  assert.equal(shotReadiness(h.project, h.landing).code, "landing-opening-changed");
  assert.equal(batchPlan.batchShotNeedsStill(h.project, h.landing), true, "the batch draws the stale landing still again");
  assert.ok(renderVerbTargets(h.project, "keyframes").some((shot) => shot.id === "shot-b"), "the stills verb draws it again");
  assert.deepEqual(batchPlan.selectRenderBatchShotIds(h.project, "keyframes-only", "dgx-spark"), ["shot-a", "shot-b"]);

  /* The Director's own stale landing binding is bound again, unasked, from the new still. */
  const rebound = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, h.deps);
  assert.equal(rebound.shots[0].outcome, "bound", JSON.stringify(rebound.shots[0]));
  const [, fresh] = h.commitsFor("shot-b");
  assert.deepEqual(fresh.inputs[0].origin, { kind: "landing", shotId: "shot-a", runId: "run-a2" });
  assert.equal(fresh.inputs[0].sha256, BYTES["opening-redrawn.png"]);
  assert.equal(fresh.exactInstruction, LANDING_TEXT);

  /* Another shot moved in between: the landing no longer edits the shot before it. */
  const between = { ...structuredClone(h.opening), id: "shot-x", index: 1, label: "Between" };
  const moved = { ...h.project, shots: [h.opening, between, { ...h.landing, index: 2 }] };
  assert.match(authority.stillDirectionInputConflict(moved, moved.shots[2], fresh), /no longer comes before it/);

  /* A direction somebody else wrote is never replaced unasked. */
  h.landing.stillDirection = { ...fresh, exactInstruction: "Someone else's words." };
  const kept = await binder.bindDirectorStills("project-1", { shotIds: ["shot-b"] }, h.deps);
  assert.equal(kept.shots[0].outcome, "skipped");
  assert.match(kept.shots[0].reason, /different still direction/);
});

test("the real store records a landing still's opening at adoption, and an opening redrawn mid-flight diverges it", async () => {
  const opening = { ...mkShot({ id: "open", index: 0, sceneNumber: 1, keyframe: OPENING_STILL, status: "completed", stage: "keyframe_ready" }), keyframeRunId: "run-a", castMemberIds: [] };
  const landing = { ...mkShot({ id: "land", index: 1, sceneNumber: 1, status: "draft" }), castMemberIds: [] };
  const content = {
    version: 1, exactInstruction: LANDING_TEXT,
    inputs: [{ role: "composition", origin: { kind: "landing", shotId: "open", runId: "run-a" }, ref: OPENING_STILL, sha256: BYTES["opening-still.png"], byteLength: 2048 }],
    treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "",
  };
  landing.stillDirection = { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-25T00:00:00.000Z" };
  const project = { ...mkProject([opening, landing], { id: `landing-store-${randomUUID()}` }), castPolicy: "none", castDescriptors: {} };
  const save = (value) => fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [value], __itemsMigrated: true }));
  const current = async () => store.getProjectReadOnly(project.id);
  const sourceHash = (value) => artistContract.projectKeyframeArtistSourceSha256(
    artistContract.createProjectKeyframeArtistSourceSnapshot(value, value.shots.find((shot) => shot.id === "land")));

  await save(project);
  const before = await current();
  const runId = randomUUID();
  assert.equal((await store.claimProjectKeyframeRenderForSource(project.id, "land", runId, sourceHash(before), "artist-intent")).outcome, "claimed");
  const adopted = await store.adoptProjectKeyframeRenderForSource(project.id, "land", runId, sourceHash(before), ref("landing-still.png", "keyframes"), "artist-intent");
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.shot.keyframeOpening, { keyframeRunId: runId, shotId: "open", runId: "run-a", keyframe: OPENING_STILL });
  assert.equal(continuity.landingStillOpeningChange(await current(), adopted.shot), null);
  /* The opening is redrawn after the landing was kept: the landing's still goes stale. */
  const redrawn = await current();
  Object.assign(redrawn.shots.find((shot) => shot.id === "open"), { keyframe: REDRAWN_STILL, keyframeRunId: "run-a2" });
  await save(redrawn);
  assert.match(continuity.landingStillOpeningChange(await current(), (await current()).shots.find((shot) => shot.id === "land")), /redrawn since/);

  /* Redrawn WHILE the landing's still is in flight: the adoption refuses it. */
  await save(project);
  const again = await current();
  const second = randomUUID();
  assert.equal((await store.claimProjectKeyframeRenderForSource(project.id, "land", second, sourceHash(again), "artist-intent")).outcome, "claimed");
  const moved = await current();
  Object.assign(moved.shots.find((shot) => shot.id === "open"), { keyframe: REDRAWN_STILL, keyframeRunId: "run-a2" });
  await save(moved);
  const refused = await store.adoptProjectKeyframeRenderForSource(project.id, "land", second, sourceHash(again), ref("stale-landing.png", "keyframes"), "artist-intent");
  assert.equal(refused.outcome, "diverged");
});

/* ------------------------------------------------------------ the lane rule */

const layered = { subject: null, envStems: ["dust hangs in the air"], layers: ["drums"] };
const laneShot = (fields = {}) => ({
  placeId: "forecourt", facetId: null, presence: { kind: "none" }, frame: { kind: "size", size: "medium" }, motion: layered, ...fields,
});

test("a bridge onto a well-formed landing keeps place, facet and frame and renders on the bridge lane; the same-view rule is unchanged", () => {
  const bridge = (next) => motion.directorPanelLane({ ...laneShot(), lane: "bridge" }, next);
  const onto = bridge(laneShot({ landing: LANDING }));
  assert.equal(onto.packageId, "ltx25-i2v-bridge", onto.reason ?? "");
  assert.equal(onto.reason, null);
  /* Without a landing the same frame is no bridge, exactly as before; another distance still is. */
  assert.equal(bridge(laneShot()).packageId, "ltx25-i2v-two-stage");
  assert.match(bridge(laneShot()).reason, /do not record two different frames/);
  assert.equal(bridge(laneShot({ frame: { kind: "size", size: "close" } })).packageId, "ltx25-i2v-bridge");
  /* A landing is the opening with ONE change: another frame, place or facet is not one. */
  const reframed = bridge(laneShot({ landing: LANDING, frame: { kind: "size", size: "close" } }));
  assert.equal(reframed.packageId, "ltx25-i2v-two-stage");
  assert.match(reframed.reason, /keeps this shot's frame/);
  assert.match(bridge(laneShot({ landing: LANDING, placeId: "shore" })).reason, /same place and facet/);
  assert.match(bridge(laneShot({ landing: LANDING, facetId: "payphone" })).reason, /same place and facet/);
  /* Who is in it: whoever the opening holds; never an uncast figure. */
  const him = { kind: "cast", characterId: "char-zero", wardrobe: "upper" };
  assert.equal(motion.directorPanelLane({ ...laneShot({ presence: him }), lane: "bridge" }, laneShot({ presence: him, landing: LANDING })).packageId, "ltx25-i2v-bridge");
  assert.match(motion.directorPanelLane({ ...laneShot({ presence: him }), lane: "bridge" }, laneShot({ landing: LANDING })).reason, /holds whoever this shot holds/);
  /*
   * An uncast figure in BOTH pictures is allowed onto a landing: the edit carries
   * the figure's own pixels (22 of 24 Worlds openings held one). A figure on one
   * side only is refused, and so is an uncast figure on any bridge between two
   * drawn pictures (§8bd).
   */
  const stranger = { kind: "anonymous", what: "a woman in a long coat" };
  const anonymous = motion.directorPanelLane({ ...laneShot({ presence: stranger }), lane: "bridge" }, laneShot({ presence: stranger, landing: LANDING }));
  assert.equal(anonymous.packageId, "ltx25-i2v-bridge", anonymous.reason ?? "");
  assert.match(motion.directorPanelLane({ ...laneShot({ presence: stranger }), lane: "bridge" }, laneShot({ landing: LANDING })).reason, /never appear or leave/);
  assert.match(motion.directorPanelLane({ ...laneShot(), lane: "bridge" }, laneShot({ presence: stranger, landing: LANDING })).reason, /never appear or leave/);
  assert.match(motion.directorPanelLane({ ...laneShot({ presence: stranger }), lane: "bridge" }, laneShot({ presence: stranger, frame: { kind: "size", size: "close" } })).reason, /uncast figure/);
  /* Something must still move: a bridge carries no camera words. */
  assert.match(motion.directorPanelLane({ ...laneShot({ motion: { subject: null, envStems: [], layers: [] } }), lane: "bridge" }, laneShot({ landing: LANDING })).reason, /nothing else in this take moves/);
  /* A landing that is not well formed (nothing kept) is not one: the same-view rule judges the pair. */
  assert.match(bridge(laneShot({ landing: { change: "A light now burns inside it.", keeps: [] } })).reason, /do not record two different frames/);
  /* Settled in the plan with the same rule: a landing slot keeps its bridge. */
  const settled = (() => {
    const { settleLanes } = settleModule;
    const opening = { ...spec({ frame: { kind: "size", size: "medium" }, motion: { subject: null, envStems: ["dust hangs in the air"], move: "", destination: null } }), lane: "bridge" };
    const landing = { ...spec({ slot: 1, frame: { kind: "size", size: "medium" } }), landing: LANDING };
    return settleLanes([opening, landing], { section: { layers: ["drums"], lane: "bridge", slots: [{}, {}] }, names: [], lanesOffered: ["i2v", "bridge", "slow-motion"] });
  })();
  assert.equal(settled.shots[0].lane, "bridge", JSON.stringify(settled.findings));
});

/* ------------------------------------------------------------ the batch */

function batchProject({ landingPlanned = true, landingKeyframe = null, openingClip = null } = {}) {
  const h = landingHarness();
  if (!landingPlanned) {
    const panel = h.project.storyboardBoard.panels[1];
    h.project.storyboardBoard.panels[1] = { ...panel, plan: { ...panel.plan, landing: undefined } };
  }
  Object.assign(h.opening, { ltxPackageId: "ltx25-i2v-bridge", motionPrompt: "Light pushes out from inside the clay.", clip: openingClip, clipRunId: openingClip ? "clip-a" : null });
  Object.assign(h.landing, { keyframe: landingKeyframe, keyframeRunId: landingKeyframe ? "run-b" : null });
  return h.project;
}

test("the batch walks a derived landing forward: opening still, landing still, then the bridge clip", () => {
  /* A drawn landing keeps the merged order: the landing first, the bridge after it. */
  assert.deepEqual(batchPlan.selectRenderBatchShotIds(batchProject({ landingPlanned: false }), "generate-all", "dgx-spark"), ["shot-b", "shot-a"]);
  /* A derived landing's still edits the opening's, so the chain walks forward. */
  const project = batchProject();
  for (const mode of ["generate-all", "auto-produce", "keyframes-only"]) {
    assert.deepEqual(batchPlan.selectRenderBatchShotIds(project, mode, "dgx-spark"), ["shot-a", "shot-b"], mode);
  }
  const targets = ["shot-a", "shot-b"];
  /* The bridge's clip waits while its landing's still is still to be drawn in this batch... */
  assert.equal(batchPlan.batchBridgeClipWaitsForLanding(project, "shot-a", targets, "dgx-spark"), true);
  assert.equal(batchPlan.batchBridgeClipWaitsForLanding(project, "shot-a", ["shot-a"], "dgx-spark"), false, "a landing this batch will not draw is not waited for");
  /* ...and the landing's still, once drawn, releases it before its own clip. */
  const drawn = batchProject({ landingKeyframe: ref("landing-still.png", "keyframes") });
  assert.equal(batchPlan.batchBridgeClipWaitsForLanding(drawn, "shot-a", targets, "dgx-spark"), false);
  assert.equal(batchPlan.batchBridgeClipReleasedBy(drawn, "shot-b", targets, "dgx-spark"), "shot-a");
  assert.equal(batchPlan.batchBridgeClipReleasedBy(drawn, "shot-b", ["shot-b"], "dgx-spark"), null, "a bridge outside the batch is not taken");
  assert.equal(batchPlan.batchBridgeClipReleasedBy(batchProject({ landingKeyframe: ref("landing-still.png", "keyframes"), openingClip: ref("kept.mp4", "video") }), "shot-b", targets, "dgx-spark"), null, "a kept clip is not taken again");
  assert.equal(batchPlan.batchBridgeClipReleasedBy(drawn, "shot-a", targets, "dgx-spark"), null, "nothing comes before the opening");
});

test("the batch never draws a planned landing from its own words", () => {
  const project = batchProject();
  const landing = project.shots.find((shot) => shot.id === "shot-b");
  assert.match(batchKeyframeLandingRefusal(project, landing), /a landing is never drawn from its own words/);
  /* Once a direction is accepted it is drawn as accepted; an ordinary shot is never refused. */
  const content = { version: 1, exactInstruction: LANDING_TEXT, inputs: [], treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "" };
  assert.equal(batchKeyframeLandingRefusal(project, { ...landing, stillDirection: { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-25T00:00:00.000Z" } }), null);
  assert.equal(batchKeyframeLandingRefusal(project, project.shots.find((shot) => shot.id === "shot-a")), null);
  assert.equal(batchKeyframeLandingRefusal(batchProject({ landingPlanned: false }), landing), null);
});

/* ------------------------------------------------------------ old records */

test("every direction, plan and Shot Spec stored before landings parses exactly as it did", () => {
  /* A stored direction (a plate and an identity), with the revision it was accepted under. */
  const stored = {
    version: 1,
    exactInstruction: "A man waits under the canopy, the pumps behind him.",
    inputs: [
      { role: "composition", origin: { kind: "plate", shotId: "shot-old", runId: null }, ref: { filename: "old-plate.png", subfolder: "keyframes", type: "output" }, sha256: "a".repeat(64), byteLength: 4096 },
      { role: "identity", origin: { kind: "character", characterId: "char-zero", view: "source" }, ref: { filename: "front.png", subfolder: "character-library/char-zero", type: "output" }, sha256: "b".repeat(64), byteLength: 2048 },
    ],
    treatment: { mode: "reference", referenceInputIndex: 1, text: "" },
    compositionText: "",
    subjectText: "",
    revision: "ab5c78d1d9010406c15de6b13ee615607a1eeab1ae93b20d00949f246ae796fa",
    acceptedAt: "2026-09-10T00:00:00.000Z",
  };
  const parsed = directions.parseStillDirection(structuredClone(stored));
  assert.deepEqual(parsed, stored);
  assert.equal(authority.stillDirectionRevision(parsed), stored.revision, "the revision it was accepted under still verifies");
  /* The landing origin is strict: a Run is required, and it is only a composition. */
  const withOrigin = (origin, role = "composition") => ({ ...stored, treatment: { mode: "custom", text: "" }, inputs: [{ ...stored.inputs[0], role, origin }] });
  assert.ok(directions.parseStillDirection(withOrigin({ kind: "landing", shotId: "shot-a", runId: "run-a" })));
  assert.equal(directions.parseStillDirection(withOrigin({ kind: "landing", shotId: "shot-a", runId: null })), null);
  assert.equal(directions.parseStillDirection(withOrigin({ kind: "landing", shotId: "shot-a", runId: "run-a" }, "identity")), null);
  assert.equal(directions.parseStillDirection(withOrigin({ kind: "landing", shotId: "shot-a", runId: "run-a", extra: 1 })), null);
  assert.equal(directions.parseStillDirection(withOrigin({ kind: "nonsense", shotId: "shot-a", runId: "run-a" })), null);
  assert.equal(directions.stillCompositionLine("landing"), null, "a landing says nothing about its image");

  /* A plan and a Shot Spec written before landings: the same value back, no key added. */
  const plan = plannedPanel("panel-old").plan;
  assert.equal(boardTypes.parseStoryboardPanelPlan(plan), plan);
  assert.equal(Object.hasOwn(plan, "landing"), false);
  assert.ok(boardTypes.parseStoryboardPanelPlan({ ...plan, landing: null }));
  assert.ok(boardTypes.parseStoryboardPanelPlan({ ...plan, landing: LANDING }));
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...plan, landing: { change: "A light.", keeps: [] } }), null);
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...plan, landing: { change: "", keeps: ["the wheel"] } }), null);
  const oldSpec = directorTypes.parseShotSpecV1(spec());
  assert.equal(oldSpec.ok, true);
  assert.equal(Object.hasOwn(oldSpec.value, "landing"), false);
  const newSpec = directorTypes.parseShotSpecV1({ ...spec(), landing: LANDING });
  assert.deepEqual(newSpec.value.landing, LANDING);
  assert.equal(directorTypes.parseShotSpecV1({ ...spec(), landing: { change: "A light.", keeps: [] } }).ok, false);
});

/* ------------------------------------------------------------ the batch's own fence */

test("the batch that owns a project's shots may bind one between its child jobs; nothing else may", async () => {
  const { createRenderBatchJob, createRenderStageJob } = await import("@/lib/projects/gpu-job-store");
  const admission = await import("@/lib/projects/destructive-admission");
  const projectId = `fence-${randomUUID()}`;
  const batch = createRenderBatchJob(projectId, "generate-all", ["shot-1", "shot-2"]);
  let ran = 0;
  const edit = async () => { ran += 1; };
  await admission.withRenderBatchShotSourceMutation(batch.id, projectId, "shot-1", edit);
  assert.equal(ran, 1, "the owning batch, between child jobs");
  /* Anyone else is refused while the batch owns the shots: a person's edit, or another batch's id. */
  await assert.rejects(admission.withShotSourceMutationMaintenance(projectId, "shot-1", "Edit", edit), admission.DestructiveMaintenanceBusyError);
  await assert.rejects(admission.withRenderBatchShotSourceMutation(randomUUID(), projectId, "shot-1", edit), admission.DestructiveMaintenanceBusyError);
  /* And the batch itself is refused while a render of that very shot is active. */
  createRenderStageJob({ projectId, shotId: "shot-1", stage: "keyframe", parentId: batch.id });
  await assert.rejects(admission.withRenderBatchShotSourceMutation(batch.id, projectId, "shot-1", edit), admission.DestructiveMaintenanceBusyError);
  await admission.withRenderBatchShotSourceMutation(batch.id, projectId, "shot-2", edit);
  assert.equal(ran, 2, "a shot with no render of its own is the batch's to bind");
});
