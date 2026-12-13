import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BAR_SECONDS,
  CAST_NAME,
  PALETTE_GROUPS,
  PLACES,
  WARDROBE_TEXT,
  design,
  presence,
  spec,
  timing,
} from "./fixtures/director-design-fixtures.mjs";

/**
 * THE DIRECTOR'S STILL AND MOTION STEPS (design §7.6, §7.7; S27, S29), and
 * the pure pieces under the plan (§5.7 partitionBars).
 *
 *   - the still's words: no name, no "Use Image" line, wardrobe only when
 *     confirmed and last, the depth clause chosen by the frame;
 *   - binding the stills: through the existing preview and accept, idempotent,
 *     refusing a missing or stale drawing, skipping a person's panel unless
 *     confirmed;
 *   - plan-owned motion: no name, no equipment, a destination from the place;
 *     unplanned boards byte for byte as before;
 *   - one lane rule for the plan and the build (`directorLaneRefusal`): a
 *     bridge only onto the next panel of its scene, same place and facet,
 *     another distance, the same person or nobody; slow motion only with
 *     someone acting; cinemagraph recorded, never rendered; the clip composed
 *     for the lane the shot RENDERS on;
 *   - nothing but the plan writes a planned shot's motion or length.
 */

const compose = await import("@/lib/projects/planning/compose-panel");
const still = await import("@/lib/projects/planning/director-still");
const motion = await import("@/lib/projects/planning/director-motion");
const bars = await import("@/lib/projects/planning/partition-bars");
const shotPlan = await import("@/lib/projects/storyboard-shot-plan");
const boardTypes = await import("@/lib/projects/storyboard-board-types");
const binder = await import("@/lib/projects/planning/director-stills-server");
const { sha256Hex } = await import("@/lib/comfy/template-parity");

const GROUPS = PALETTE_GROUPS.map((group) => ({
  ...group,
  finishSentence: group.id === "night"
    ? "Soft graphite on warm paper, amber pools and deep navy shadow, cyan in the smallest accents, quiet and matte."
    : "Soft graphite on warm paper, violet sky and gold sand, one cyan line at the water, quiet and matte.",
}));

function composed(fields = {}, extra = {}) {
  const result = compose.composeDirectorPanel({
    spec: spec(fields),
    design: design(extra.design ? extra.design : {}),
    timing: timing(),
    artifactId: "artifact-1",
    runSeed: 7,
    mode: "director",
    castNames: [CAST_NAME],
  });
  assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
  return result.panel;
}

const castFields = (fields = {}) => ({
  presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
  frame: { kind: "size", size: "medium" },
  placement: "left",
  head: "three-quarter-right",
  gazeTarget: "the payphone",
  words: "He waits under the canopy, the pumps behind him.",
  ...fields,
});

/** A composed panel as the shots projection stores it: the plan with its frame, motion and lane. */
function plannedPanel(fields = {}, planExtra = {}, extra = {}) {
  const panel = composed(fields, extra);
  const specified = spec(fields);
  return {
    id: `panel-${Math.random().toString(16).slice(2)}`,
    order: 0,
    subjectArrows: [],
    art: null,
    artRunId: null,
    lastRunId: null,
    renderError: null,
    createdAt: "2026-09-24T00:00:00.000Z",
    updatedAt: "2026-09-24T00:00:00.000Z",
    ...panel,
    plan: {
      ...panel.plan,
      frame: specified.frame,
      motion: { subject: null, envStems: ["the sodium lamps flicker"], move: "push-in", destination: "the payphone", layers: ["drums"] },
      lane: "i2v",
      ...planExtra,
    },
  };
}

const designFor = (people = presence()) => ({ presence: people, places: PLACES, paletteGroups: GROUPS });

/* ------------------------------------------------------------ the still's words */

test("the still's words: the panel's words by form and pronoun, the group finish, the depth clause, confirmed wardrobe LAST; no name, no Use Image", () => {
  const panel = plannedPanel(castFields());
  const result = still.composeDirectorStillText(panel, designFor(), { names: [CAST_NAME] });
  assert.equal(result.ok, true, result.error);
  assert.doesNotMatch(result.text, /\bZero\b/);
  assert.doesNotMatch(result.text, /use\s+image/i);
  assert.ok(result.text.startsWith("The man is at the left third"), result.text);
  assert.ok(result.text.includes(PLACES[0].paragraph), "the place paragraph, verbatim");
  assert.ok(result.text.includes(GROUPS[0].finishSentence), "the forecourt's group finish");
  assert.ok(result.text.endsWith(WARDROBE_TEXT.upper), "the artist's wardrobe, last (§8ab)");
  assert.equal(result.text.split(WARDROBE_TEXT.upper).length, 2, "the wardrobe the composer appended is moved, not doubled");
  assert.match(result.parts.depth, /thin edge of light runs along his shoulder/, "a medium figure: a rim on the shoulder, never the head");
});

test("the still dresses a person placed in the frame in their upper wardrobe even when the panel asked for the hand view", () => {
  const panel = plannedPanel(castFields({ placement: "left", presence: { kind: "cast", characterId: "char-zero", wardrobe: "hand" } }));
  const result = still.composeDirectorStillText(panel, designFor(), { names: [CAST_NAME] });
  assert.equal(result.ok, true, result.error);
  assert.ok(result.text.endsWith(WARDROBE_TEXT.upper), result.text);
  assert.ok(!result.text.includes(WARDROBE_TEXT.hand));
});

test("wardrobe only when confirmed, and only on a cast panel", () => {
  const proposal = presence({ text: WARDROBE_TEXT, origin: "brain-proposal" });
  const unconfirmed = still.composeDirectorStillText(
    plannedPanel(castFields(), {}, { design: { presence: proposal } }),
    designFor(proposal),
    { names: [CAST_NAME] },
  );
  assert.equal(unconfirmed.ok, true);
  assert.equal(unconfirmed.parts.wardrobe, "");
  assert.doesNotMatch(unconfirmed.text, /dark coat/);
  const confirmedAgainst = "c".repeat(64);
  const confirmed = presence({ text: WARDROBE_TEXT, origin: "brain-proposal", confirmedBy: "artist", confirmedAgainstSha256: confirmedAgainst });
  const withRef = still.composeDirectorStillText(plannedPanel(castFields(), {}, { design: { presence: confirmed } }), designFor(confirmed), {
    names: [CAST_NAME],
    referenceSha256ByCharacter: { "char-zero": confirmedAgainst },
  });
  assert.ok(withRef.text.endsWith(WARDROBE_TEXT.upper), "confirmed against the adopted reference");
  const empty = still.composeDirectorStillText(plannedPanel(), designFor(), { names: [CAST_NAME] });
  assert.equal(empty.parts.wardrobe, "", "nobody in shot, nobody dressed");
});

test("the depth clause follows the frame: fill, detail and close may be shallow; open, wide and empty get none", () => {
  const clause = still.directorStillDepthClause;
  const him = { pronoun: "he" };
  assert.match(clause({ kind: "fill", subject: "a paper cup", viewpoint: "level" }, null), /^The focus is shallow, a paper cup sharp/);
  assert.match(clause({ kind: "size", size: "detail" }, null), /^The focus is shallow/);
  assert.match(clause({ kind: "size", size: "close" }, him), /his face sharp and the place behind him soft, a thin edge of light along his shoulder/);
  assert.match(clause({ kind: "size", size: "close" }, { pronoun: "it" }), /its outline sharp/, "a light-being has no face to focus on");
  for (const size of ["close", "medium"]) {
    assert.doesNotMatch(clause({ kind: "size", size }, { pronoun: "it" }), /shoulder|arm|face/, `a being of light is given no body parts (${size})`);
  }
  assert.match(clause({ kind: "size", size: "medium" }, { pronoun: "it" }), /along its outline, the place behind it in clear view/);
  assert.match(clause({ kind: "size", size: "medium" }, him), /along his shoulder and arm, the place behind him in clear view/);
  assert.equal(clause({ kind: "size", size: "wide" }, him), "");
  assert.equal(clause({ kind: "size", size: "medium" }, null), "", "an empty medium view");
  assert.equal(clause({ kind: "open", distance: "wide" }, null), "");
  assert.equal(clause({ kind: "overhead", subject: "the surf" }, null), "");
  assert.equal(clause(null, him), "");
  for (const text of [clause({ kind: "size", size: "close" }, him), clause({ kind: "size", size: "medium" }, him)]) {
    assert.doesNotMatch(text, /\b(?:head|halo|above him|around his head)\b/i, "light never above or around a head (W5)");
  }
});

test("a panel whose words carry a name or a reference line composes no still", () => {
  const panel = plannedPanel();
  const named = still.composeDirectorStillText({ ...panel, sketchPrompt: `${panel.sketchPrompt} Zero waits.` }, designFor(), { names: [CAST_NAME] });
  assert.equal(named.ok, false);
  assert.match(named.error, /name Zero/);
  const talking = still.composeDirectorStillText({ ...panel, sketchPrompt: `Use Image 1 for the composition. ${panel.sketchPrompt}` }, designFor(), { names: [] });
  assert.equal(talking.ok, false);
  assert.match(talking.error, /Use Image/);
  assert.equal(still.composeDirectorStillText({ ...panel, plan: undefined }, designFor(), { names: [] }).ok, false);
});

/* ------------------------------------------------------------ binding the stills */

const ART_REF = { filename: "panel.png", subfolder: "tests", type: "output" };

function bindHarness(options = {}) {
  const panel = plannedPanel(options.cast ? castFields() : {});
  const board = {
    panels: [{ ...panel, ...(options.noArt ? {} : { art: { runId: "sketch-run-1", ref: ART_REF, width: 1024, height: 576, sourceSha256: "d".repeat(64), settledAt: "2026-09-24T00:00:00.000Z" } }) }],
    casting: [],
  };
  const shot = {
    id: "shot-1", index: 0, label: "Panel 1", prompt: "The forecourt.", seed: 11, width: 1024, height: 576,
    storyboardPanelId: panel.id, castMemberIds: [], stillEngine: null, ...(options.shot ?? {}),
  };
  const project = { id: "project-1", name: "Bind", shots: [shot], storyboardBoard: board, ...(options.project ?? {}) };
  const calls = { commits: [], maintenance: 0, engine: 0, engines: [] };
  const deps = {
    getProject: async () => structuredClone(project),
    staleSketchPanelIds: async () => (options.stale ? [panel.id] : []),
    design: () => designFor(),
    names: async () => [CAST_NAME],
    direction: {
      getProject: async () => structuredClone(project),
      readArtifact: async () => ({ sha256: "e".repeat(64), byteLength: 2048 }),
      now: () => "2026-09-24T12:00:00.000Z",
      commit: async (_projectId, _shotId, _expected, direction, verify) => {
        await verify();
        calls.commits.push(direction);
        shot.stillDirection = direction;
        return { outcome: "saved", project: structuredClone(project) };
      },
    },
    setStillEngine: async (_projectId, _shotId, engine) => {
      calls.engine += 1;
      calls.engines.push(engine);
      shot.stillEngine = engine;
    },
    engineRefusal: () => null,
    maintenance: async (_projectId, _shotId, action) => {
      calls.maintenance += 1;
      return action();
    },
  };
  return { project, panel: board.panels[0], shot, deps, calls };
}

test("binding goes through the existing preview and accept: the drawing by its bytes, the Director's words exactly, klein base, and binding twice writes nothing", async () => {
  const h = bindHarness();
  const first = await binder.bindDirectorStills("project-1", {}, h.deps);
  assert.equal(first.bound, 1, JSON.stringify(first.shots));
  const [direction] = h.calls.commits;
  const expected = still.composeDirectorStillText(h.panel, designFor(), { names: [CAST_NAME] });
  assert.equal(direction.exactInstruction, expected.text, "the bound instruction is the Director's words, byte for byte");
  assert.doesNotMatch(direction.exactInstruction, /use\s+image/i);
  assert.deepEqual(direction.inputs.map((input) => [input.role, input.origin.kind]), [["composition", "drawing"]]);
  assert.deepEqual(direction.inputs[0].origin, { kind: "drawing", panelId: h.panel.id, runId: "sketch-run-1" });
  assert.equal(direction.inputs[0].sha256, "e".repeat(64), "the drawing is bound by its bytes");
  assert.equal(h.calls.maintenance, 1, "under the shot's own source-mutation fence");
  assert.equal(h.calls.engine, 1);
  assert.deepEqual(h.calls.engines, ["flux2-klein-base"], "with no model named, the Director's default: klein base at its pinned settings");
  const again = await binder.bindDirectorStills("project-1", {}, h.deps);
  assert.equal(again.alreadyBound, 1);
  assert.equal(h.calls.commits.length, 1, "idempotent: nothing written the second time");
});

test("the bound still carries a wardrobe confirmed against the character's adopted reference NOW, and none once that reference moves (D5)", async () => {
  /* The binder once composed without the reference shas, so a confirmed wardrobe never reached a Director still (2026-09-25). */
  const against = "c".repeat(64);
  const confirmed = presence({ text: WARDROBE_TEXT, origin: "brain-proposal", confirmedBy: "artist", confirmedAgainstSha256: against });
  const bound = async (current) => {
    const h = bindHarness({ cast: true });
    h.deps.design = () => designFor(confirmed);
    h.deps.referenceShas = async () => ({ "char-zero": current });
    const result = await binder.bindDirectorStills("project-1", {}, h.deps);
    assert.equal(result.bound, 1, JSON.stringify(result.shots));
    return h.calls.commits[0].exactInstruction;
  };
  assert.ok((await bound(against)).endsWith(WARDROBE_TEXT.upper), "confirmed against the reference adopted now: the wardrobe, last");
  assert.ok(!(await bound("f".repeat(64))).includes(WARDROBE_TEXT.upper), "the reference was re-adopted: the old confirmation composes nothing");
});

test("binding refuses a missing or stale drawing, and skips a person's panel or another direction unless confirmed", async () => {
  const missing = bindHarness({ noArt: true });
  assert.match((await binder.bindDirectorStills("project-1", {}, missing.deps)).shots[0].reason, /no drawing yet/);
  assert.equal(missing.calls.commits.length, 0);

  const stale = bindHarness({ stale: true });
  assert.match((await binder.bindDirectorStills("project-1", {}, stale.deps)).shots[0].reason, /older than its words/);
  assert.equal(stale.calls.commits.length, 0);

  const edited = bindHarness();
  edited.panel.sketchPrompt = `${edited.panel.sketchPrompt} The artist's own line.`;
  const skipped = await binder.bindDirectorStills("project-1", {}, edited.deps);
  assert.equal(skipped.skipped, 1);
  assert.match(skipped.shots[0].reason, /edited this panel's words/);
  const confirmed = await binder.bindDirectorStills("project-1", { confirmShotIds: ["shot-1"] }, edited.deps);
  assert.equal(confirmed.bound, 1);
  assert.match(edited.calls.commits[0].exactInstruction, /The artist's own line\./);

  const directed = bindHarness();
  await binder.bindDirectorStills("project-1", {}, directed.deps);
  directed.shot.stillDirection = { ...directed.shot.stillDirection, exactInstruction: "Someone else's words." };
  const kept = await binder.bindDirectorStills("project-1", {}, directed.deps);
  assert.equal(kept.skipped, 1, "a different direction is never overwritten unasked");
  assert.match(kept.shots[0].reason, /different still direction/);

  const narrowed = bindHarness();
  await assert.rejects(binder.bindDirectorStills("project-1", { shotIds: ["nope"] }, narrowed.deps), /Not a built shot of a planned panel/);
});

test("a bind that NAMES a still model sets it on the shots it binds, and on an already-bound shot sets only the model; naming none leaves a person's choice alone", async () => {
  const h = bindHarness();
  const first = await binder.bindDirectorStills("project-1", { stillEngine: "flux2-klein-base-card" }, h.deps);
  assert.equal(first.bound, 1, JSON.stringify(first.shots));
  assert.deepEqual(h.calls.engines, ["flux2-klein-base-card"], "the named model, not the Director's default");
  assert.equal(h.shot.stillEngine, "flux2-klein-base-card");

  /* The same direction again with no model named: nothing is written, and the model a person chose stays. */
  const again = await binder.bindDirectorStills("project-1", {}, h.deps);
  assert.equal(again.alreadyBound, 1);
  assert.equal(h.calls.commits.length, 1);
  assert.deepEqual(h.calls.engines, ["flux2-klein-base-card"], "an unnamed bind never reverts a chosen model on an already-bound shot");

  /* Named again, another model: only the model changes, under the shot's fence, and the outcome says so. */
  const fence = h.calls.maintenance;
  const back = await binder.bindDirectorStills("project-1", { stillEngine: "flux2-klein-base" }, h.deps);
  assert.equal(back.alreadyBound, 1);
  assert.equal(h.calls.commits.length, 1, "the direction is not rewritten");
  assert.deepEqual(h.calls.engines, ["flux2-klein-base-card", "flux2-klein-base"]);
  assert.equal(h.calls.maintenance, fence + 1, "the model is set under the shot's own source-mutation fence");
  assert.match(back.shots[0].notes.join(" "), /its still model is now FLUX\.2 klein base 4B\./);

  /* Named and already drawn with it: nothing at all. */
  const same = await binder.bindDirectorStills("project-1", { stillEngine: "flux2-klein-base" }, h.deps);
  assert.equal(same.alreadyBound, 1);
  assert.equal(h.calls.engines.length, 2);
  assert.equal(same.shots[0].notes, undefined);
});

test("a named still model this machine cannot draw with binds nothing; unnamed, the words bind and the shot keeps its model", async () => {
  const h = bindHarness();
  h.deps.engineRefusal = (engine) => (engine === "flux2-klein-base-card" ? "\"FLUX.2 klein base 4B · card settings\" runs only on the DGX Spark, where its weights are installed, and this machine is not." : null);
  await assert.rejects(binder.bindDirectorStills("project-1", { stillEngine: "flux2-klein-base-card" }, h.deps),
    (error) => error.status === 409 && /runs only on the DGX Spark/.test(error.message));
  assert.equal(h.calls.commits.length, 0, "no direction was bound");
  assert.equal(h.calls.engine, 0);

  const unnamed = bindHarness();
  unnamed.deps.engineRefusal = () => "no klein on this machine";
  const result = await binder.bindDirectorStills("project-1", {}, unnamed.deps);
  assert.equal(result.bound, 1);
  assert.equal(unnamed.calls.engine, 0);
  assert.match(result.shots[0].notes.join(" "), /does not draw with FLUX\.2 klein base 4B, so the shot keeps its still model/);
});

test("the bind offers exactly this machine's still models: the Spark's three with klein base as the default, none on the 5090", () => {
  const spark = binder.directorStillEngineChoices("dgx-spark");
  assert.deepEqual(spark.engines.map((engine) => engine.id), ["flux2-klein", "flux2-klein-base", "flux2-klein-base-card"]);
  assert.equal(spark.defaultEngine, "flux2-klein-base", "the card settings are offered, not defaulted, until the owner has seen them");
  assert.ok(spark.engines.every((engine) => engine.label && engine.hint));
  assert.deepEqual(binder.directorStillEngineChoices("rtx5090"), { engines: [], defaultEngine: null });
});

test("the identity view follows the panel's wardrobe: body for full and back, the headshot otherwise", () => {
  assert.equal(binder.directorStillIdentityView("full"), "body");
  assert.equal(binder.directorStillIdentityView("back"), "body");
  assert.equal(binder.directorStillIdentityView("upper"), "source");
  assert.equal(binder.directorStillIdentityView("hand"), "source");
  assert.equal(binder.DIRECTOR_STILL_ENGINE, "flux2-klein-base");
});

/* ------------------------------------------------------------ motion and lane */

const CHARACTERS = [{ id: "char-zero", name: CAST_NAME }];

function boardOf(panels) {
  return {
    version: 1,
    title: "Board",
    panels: panels.map((panel, index) => ({ ...panel, order: index })),
    casting: [],
    sceneCast: [],
    styleContract: null,
  };
}

test("planned motion: the action, the world for the layers playing, the view's travel toward a piece of the place; no name, no equipment, no stillness", () => {
  const panel = plannedPanel(castFields(), {
    motion: { subject: "he turns slowly toward the payphone", envStems: ["the sodium lamps flicker", "moths circle the canopy"], move: "push-in", destination: "the payphone", layers: ["drums"] },
  });
  const plan = shotPlan.planStoryboardShots({ board: boardOf([panel]), characters: CHARACTERS });
  const [shot] = plan.shots;
  assert.equal(shot.motionPrompt, "He turns slowly toward the payphone. The sodium lamps flicker. The view pushes slowly in toward the payphone.");
  assert.doesNotMatch(shot.motionPrompt, /\bZero\b/);
  assert.doesNotMatch(shot.motionPrompt, /\b(?:tripod|dolly|crane|gimbal|camera|still|static|locked)\b/i);
  assert.equal(shot.ltxPackageId, "ltx25-i2v-two-stage", "the two-stage lane by default");
  assert.equal(shot.durationSeconds, 4 * BAR_SECONDS, "exactly the slot's bars");
  /* One layer playing: one environment line. None playing: none. */
  const quiet = plannedPanel({}, { motion: { subject: "a figure walks in", envStems: ["the lamps flicker"], move: "pull-back", destination: "the pumps", layers: [] } });
  assert.equal(shotPlan.planStoryboardShots({ board: boardOf([quiet]), characters: CHARACTERS }).shots[0].motionPrompt, "The view pulls slowly back from the pumps.",
    "an empty panel's subject line and a silent section's environment are both left out");
  /* A name that slipped into a motion line is dropped with its sentence, never sung. */
  const slipped = plannedPanel(castFields(), { motion: { subject: "Zero turns", envStems: [], move: "push-in", destination: "the payphone", layers: [] } });
  assert.equal(shotPlan.planStoryboardShots({ board: boardOf([slipped]), characters: CHARACTERS }).shots[0].motionPrompt, "The view pushes slowly in toward the payphone.");
});

/* ------------------------------------------------------------ one lane rule, for the plan and the build */

const TURN = "he turns sharply toward the payphone";
const LAMPS = "the sodium lamps flicker";
/** What the lane rule reads of a shot: a cast man at medium on the forecourt, turning, the lamps flickering. */
const laneShot = (fields = {}) => ({
  placeId: "forecourt",
  facetId: null,
  presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
  frame: { kind: "size", size: "medium" },
  motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] },
  ...fields,
});
const NOBODY = { kind: "none" };
const STRANGER = { kind: "anonymous", what: "a woman in a long coat" };
const emptyShot = (frame) => laneShot({ presence: NOBODY, frame, motion: { subject: null, envStems: [LAMPS], move: "push-in", destination: "the pumps", layers: ["drums"] } });
const CLOSE = { kind: "size", size: "close" };

test("the lane rule refuses each pairing nothing has measured, and says why", () => {
  const refused = [
    ["bridge", "the last shot of its scene", laneShot(), null, /last of its scene/],
    ["bridge", "into another place", laneShot(), laneShot({ placeId: "shore", frame: CLOSE }), /SAME place and facet/],
    ["bridge", "into another facet", laneShot(), laneShot({ facetId: "payphone", frame: CLOSE }), /SAME place and facet/],
    ["bridge", "onto the same frame", laneShot(), laneShot(), /two different frames/],
    ["bridge", "with no frame recorded", laneShot({ frame: undefined }), laneShot({ frame: CLOSE }), /two different frames/],
    ["bridge", "from one camera angle to another", laneShot({ frame: { kind: "fill", subject: "the payphone", viewpoint: "level" } }), laneShot({ frame: { kind: "overhead", subject: "the payphone" } }), /distance, not the angle/],
    ["bridge", "between two uncast strangers", laneShot({ presence: STRANGER }), laneShot({ presence: STRANGER, frame: CLOSE }), /uncast figure.*§8bd/],
    ["bridge", "from a cast member to another", laneShot(), laneShot({ presence: { kind: "cast", characterId: "char-other", wardrobe: "upper" }, frame: CLOSE }), /same person, or two of nobody/],
    ["bridge", "from a person to an empty frame", laneShot(), emptyShot(CLOSE), /a person on one side only/],
    ["bridge", "where nothing moves", laneShot({ motion: { subject: null, envStems: [], move: "push-in", destination: "the payphone", layers: ["drums"] } }), laneShot({ frame: CLOSE }), /nothing else in this take moves/],
    ["slow-motion", "with nobody in shot", emptyShot({ kind: "open", distance: "wide" }), null, /needs someone in shot/],
    ["slow-motion", "whose only action names a speed", laneShot({ motion: { subject: "he turns slowly toward the payphone", envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } }), null, /no subject line left/],
    ["cinemagraph", "ever", emptyShot({ kind: "open", distance: "wide" }), null, /H17/],
  ];
  for (const [lane, what, here, next, reason] of refused) {
    const said = motion.directorLaneRefusal(lane, here, next);
    assert.match(said ?? "(allowed)", reason, `${lane} ${what}`);
  }
  /* A name the clip drops is not a line the take can say. */
  assert.match(motion.directorLaneRefusal("slow-motion", laneShot({ motion: { subject: `${CAST_NAME} turns sharply`, envStems: [], move: "push-in", destination: "the payphone", layers: [] } }), null, [CAST_NAME]), /no subject line left/);
});

test("the lane rule admits the measured case and the one proof arm: the same person or nobody, one place, another distance", () => {
  const allowed = [
    ["bridge", "a medium of him to a close-up of him (§8bq)", laneShot(), laneShot({ frame: CLOSE })],
    ["bridge", "him close to him far (§8at)", laneShot({ frame: CLOSE }), laneShot({ presence: { kind: "cast-distant", characterId: "char-zero" }, frame: { kind: "size", size: "wide" } })],
    ["bridge", "an empty wide to an empty detail of the same place (the proof arm)", emptyShot({ kind: "open", distance: "wide" }), emptyShot({ kind: "fill", subject: "the payphone", viewpoint: "level" })],
    ["slow-motion", "a whole-body action with someone in shot", laneShot(), null],
    ["i2v", "a cut, even as the last shot", laneShot(), null],
  ];
  for (const [lane, what, here, next] of allowed) {
    assert.equal(motion.directorLaneRefusal(lane, here, next), null, `${lane}: ${what}`);
  }
  assert.deepEqual(
    motion.BRIDGE_PRESENCE_PAIRS.map((pair) => `${pair.from}>${pair.to}`),
    ["cast>cast", "cast>cast-distant", "cast-distant>cast", "cast-distant>cast-distant", "none>none"],
    "no anonymous pair, and no person on one side only",
  );
});

/* ------------------------------------------------------------ the lane the build pins, and the words it composes for it */

const landingFields = castFields({ frame: CLOSE });

test("the build pins the lane the rule allows against the next panel of the scene, and composes the clip for it", () => {
  const bridge = plannedPanel(castFields(), { lane: "bridge", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const landing = plannedPanel(landingFields);
  const built = (panels, extra = {}) => shotPlan.planStoryboardShots({ board: boardOf(panels), characters: CHARACTERS, ...extra }).shots;

  const [bridged, landed] = built([bridge, landing]);
  assert.equal(bridged.ltxPackageId, "ltx25-i2v-bridge", "a bridge onto a legal landing");
  assert.equal(bridged.motionPrompt, "He turns sharply toward the payphone. The sodium lamps flicker.", "the landing sets the travel: no camera words (§8bq)");
  assert.equal(landed.ltxPackageId, "ltx25-i2v-two-stage");

  /* The same bridge as the scene's last panel: two-stage, and its camera sentence comes back. */
  const [alone] = built([bridge]);
  assert.equal(alone.ltxPackageId, "ltx25-i2v-two-stage");
  assert.equal(alone.motionPrompt, "He turns sharply toward the payphone. The sodium lamps flicker. The view pushes slowly in toward the payphone.");
  /* ...and across a scene boundary, which is a hard cut. */
  assert.equal(built([bridge, { ...landing, sceneNumber: 2 }])[0].ltxPackageId, "ltx25-i2v-two-stage");
  /* A landing whose words a person edited no longer says what is in it: by the store's mark or the server's hash. */
  assert.equal(built([bridge, { ...landing, plan: { ...landing.plan, artistEdits: ["sketchPrompt"] } }])[0].ltxPackageId, "ltx25-i2v-two-stage");
  const hashEdited = built([bridge, landing], { handEditedPanelIds: [landing.id] })[0];
  assert.equal(hashEdited.ltxPackageId, "ltx25-i2v-two-stage");
  assert.match(hashEdited.motionPrompt, /The view pushes slowly in toward the payphone\.$/);

  /* Slow motion: a cast panel takes the speed lane, whose own 0.2 binds; an empty panel cannot. */
  const slow = plannedPanel(castFields(), { lane: "slow-motion", motion: { subject: TURN, envStems: ["dust drifts slowly off the canopy", LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const [slowShot] = built([slow]);
  assert.equal(slowShot.ltxPackageId, "ltx25-i2v-speed");
  assert.equal(slowShot.motionPrompt, "He turns sharply toward the payphone. The sodium lamps flicker.", "no speed word and no camera sentence");
  assert.equal(Object.hasOwn(slowShot, "ltxSpeed"), false, "the lane's own 0.2 binds");
  const [emptySlow] = built([plannedPanel({}, { lane: "slow-motion" })]);
  assert.equal(emptySlow.ltxPackageId, "ltx25-i2v-two-stage");
  assert.equal(emptySlow.motionPrompt, "The sodium lamps flicker. The view pushes slowly in toward the payphone.");

  /* Cinemagraph is recorded, never rendered, until H17. Never a2v. */
  const cinemagraph = plannedPanel({}, { lane: "cinemagraph" });
  assert.equal(built([cinemagraph])[0].ltxPackageId, "ltx25-i2v-two-stage");
  const said = motion.directorPanelLane(cinemagraph.plan, null);
  assert.deepEqual([said.packageId, said.requested, said.lane], ["ltx25-i2v-two-stage", "cinemagraph", "i2v"]);
  assert.match(said.reason, /H17/);
  assert.deepEqual(motion.directorPanelLane({ ...bridge.plan }, landing.plan), { packageId: "ltx25-i2v-bridge", requested: "bridge", lane: "bridge", reason: null });
});

/* A built shot, as the refresh reads it: where it sits, which panel it came from, and what the build wrote on it. */
function builtShot(id, index, sceneNumber, planned, extra = {}) {
  return {
    id, index, sceneNumber, storyboardPanelId: planned?.panelId ?? null,
    prompt: planned?.prompt ?? "x", motionPrompt: planned?.motionPrompt ?? null, durationSeconds: planned?.durationSeconds ?? 4,
    castMemberIds: planned ? [...planned.castMemberIds] : [], ...(planned?.ltxPackageId ? { ltxPackageId: planned.ltxPackageId } : {}),
    ...extra,
  };
}

test("a bridge is judged against the shot it will LAND ON, not the next panel: a board built in two passes, or a deleted shot, does not keep board order (review 2026-09-25)", async () => {
  const { journeyNextInScene } = await import("@/lib/continuity/plan");
  const opening = plannedPanel(castFields());
  const bridge = plannedPanel(castFields(), { lane: "bridge", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const landing = plannedPanel(landingFields);
  const nextScene = { ...plannedPanel(castFields()), sceneNumber: 2 };
  const board = boardOf([opening, bridge, landing, nextScene]);
  const [openingP, bridgeP, landingP, nextSceneP] = board.panels;
  const plan = (shots) => shotPlan.planStoryboardShots({ board, characters: CHARACTERS, shots });
  const withCamera = "He turns sharply toward the payphone. The sodium lamps flicker. The view pushes slowly in toward the payphone.";

  /* Nothing built yet: board order, and the bridge lands on the landing panel. */
  assert.equal(plan([]).shots[1].ltxPackageId, "ltx25-i2v-bridge");

  /* The first build made the opening, the bridge and scene 2; the landing panel is built now, and addShot appends it AFTER scene 2. */
  const firstPass = [builtShot("A", 1, 1, { panelId: openingP.id, castMemberIds: [] }), builtShot("B", 2, 1, { panelId: bridgeP.id, castMemberIds: [] }), builtShot("Q", 3, 2, { panelId: nextSceneP.id, castMemberIds: [] })];
  const building = plan(firstPass).shots[1];
  assert.equal(building.ltxPackageId, "ltx25-i2v-two-stage", "the new shot will be built after scene 2, so the bridge has nothing to land on");
  assert.equal(building.motionPrompt, withCamera, "and renders two-stage WITH its camera sentence");

  /* After that build: the shots in the order admission reads them. */
  const built = [...firstPass, builtShot("C", 4, 1, { panelId: landingP.id, castMemberIds: [] })];
  const project = { shots: built };
  assert.equal(journeyNextInScene(project, built[1]), null, "admission: the bridge's shot has no successor in its scene");
  const replanned = plan(built);
  assert.equal(replanned.shots[1].ltxPackageId, "ltx25-i2v-two-stage", "the build agrees with admission");
  assert.equal(replanned.shots[1].motionPrompt, withCamera);
  /* A shot pinned bridge by board order is brought back by the refresh: its lane and its camera sentence, nothing else. */
  const pinned = builtShot("B", 2, 1, plan([]).shots[1]);
  assert.equal(pinned.ltxPackageId, "ltx25-i2v-bridge");
  assert.deepEqual(shotPlan.staleStoryboardShots([pinned], replanned)[0].patch, { motionPrompt: withCamera, ltxPackageId: "ltx25-i2v-two-stage" });
  /* The board shows what the build pins, read in the same order. */
  const shown = motion.storyboardPanelMotionDisplay(bridgeP, { names: [CAST_NAME], next: motion.storyboardNextPanel(board.panels, bridgeP, built) });
  assert.equal(shown.lane, "i2v");
  assert.equal(motion.storyboardNextPanel(board.panels, bridgeP), landingP, "no shots: board order");

  /* A deleted landing hands the bridge the shot after it, and that pair is judged: here the same frame as the bridge's, which is refused. */
  const sameFrame = plannedPanel(castFields());
  const board2 = boardOf([bridge, landing, sameFrame]);
  const deleted = [builtShot("B", 0, 1, { panelId: board2.panels[0].id, castMemberIds: [] }), builtShot("D", 2, 1, { panelId: board2.panels[2].id, castMemberIds: [] })];
  assert.equal(shotPlan.planStoryboardShots({ board: board2, characters: CHARACTERS }).shots[0].ltxPackageId, "ltx25-i2v-bridge", "by board order it lands on the landing");
  assert.equal(shotPlan.planStoryboardShots({ board: board2, characters: CHARACTERS, shots: deleted }).shots[0].ltxPackageId, "ltx25-i2v-two-stage", "by the shots it lands on D, onto the same frame");
});

test("a bridge onto or out of a picture the still will not bind is refused: the panel's \"nobody in this panel\", or a character the library no longer holds (§8bd)", () => {
  const bridge = plannedPanel(castFields(), { lane: "bridge", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const landing = plannedPanel(landingFields);
  const built = (panels, characters = CHARACTERS) => shotPlan.planStoryboardShots({ board: boardOf(panels), characters }).shots;
  assert.equal(built([bridge, landing])[0].ltxPackageId, "ltx25-i2v-bridge", "the control: the same man at another distance");

  const excludedLanding = built([bridge, { ...landing, castExcluded: true }]);
  assert.deepEqual(excludedLanding[1].castMemberIds, [], "the landing's still binds nobody");
  assert.equal(excludedLanding[0].ltxPackageId, "ltx25-i2v-two-stage", "so the bridge would land on a stranger");
  assert.match(excludedLanding[0].motionPrompt, /The view pushes slowly in toward the payphone\.$/);

  const excludedOpening = built([{ ...bridge, castExcluded: true }, landing]);
  assert.deepEqual(excludedOpening[0].castMemberIds, []);
  assert.equal(excludedOpening[0].ltxPackageId, "ltx25-i2v-two-stage", "a stranger's take cannot land on the cast man");

  const gone = built([bridge, landing], []);
  assert.equal(gone[0].ltxPackageId, "ltx25-i2v-two-stage", "a character the library no longer holds binds nobody at either end");

  /* The board shows the same. */
  const shown = motion.storyboardPanelMotionDisplay(bridge, { names: [CAST_NAME], next: { ...landing, castExcluded: true } });
  assert.equal(shown.lane, "i2v");
  /* Slow motion needs someone in shot, and a stranger is someone: it keeps its lane. */
  const slow = plannedPanel(castFields(), { lane: "slow-motion", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  assert.equal(built([{ ...slow, castExcluded: true }])[0].ltxPackageId, "ltx25-i2v-speed");
});

test("a Director lane comes off a shot with the Director's words: a refresh that writes a person's words takes a bridge or speed pin back to two-stage, once", () => {
  const slow = plannedPanel(castFields(), { lane: "slow-motion", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const [slowBuilt] = shotPlan.planStoryboardShots({ board: boardOf([slow]), characters: CHARACTERS }).shots;
  assert.equal(slowBuilt.ltxPackageId, "ltx25-i2v-speed");
  const shot = builtShot("S", 0, 1, slowBuilt);
  /* A person edits the words: the plan no longer governs the panel. */
  const edited = { ...slow, sketchPrompt: "He turns slowly toward the payphone.", motion: "he turns slowly toward the payphone in slow motion", plan: { ...slow.plan, artistEdits: ["sketchPrompt"] } };
  const replanned = shotPlan.planStoryboardShots({ board: boardOf([edited]), characters: CHARACTERS });
  assert.equal(Object.hasOwn(replanned.shots[0], "ltxPackageId"), false, "the plan pins nothing now");
  assert.equal(replanned.shots[0].revokedLtxPackageId, "ltx25-i2v-speed");
  const patch = shotPlan.staleStoryboardShots([shot], replanned)[0].patch;
  assert.equal(patch.ltxPackageId, "ltx25-i2v-two-stage", "no lane nobody chose for the new words");
  assert.ok(patch.motionPrompt, "with the person's words");

  /* Refreshed: the words are the person's. A lane the artist then sets is theirs, even the same one. */
  const refreshed = { ...shot, ...patch };
  assert.equal(shotPlan.staleStoryboardShots([refreshed], replanned).length, 0, "idempotent");
  assert.equal(shotPlan.staleStoryboardShots([{ ...refreshed, ltxPackageId: "ltx25-i2v-speed" }], replanned).length, 0, "the artist's own pin stays");
  /* A pin the artist set to anything else before the refresh is theirs too. */
  assert.equal(Object.hasOwn(shotPlan.staleStoryboardShots([{ ...shot, ltxPackageId: "ltx25-i2v-bridge" }], replanned)[0].patch, "ltxPackageId"), false);

  /* The same for a bridge whose opening a person rewrote. */
  const bridge = plannedPanel(castFields(), { lane: "bridge", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const landing = plannedPanel(landingFields);
  const [bridged] = shotPlan.planStoryboardShots({ board: boardOf([bridge, landing]), characters: CHARACTERS }).shots;
  assert.equal(bridged.ltxPackageId, "ltx25-i2v-bridge");
  const rewritten = { ...bridge, sketchPrompt: "He runs toward the payphone.", motion: "he runs toward the payphone", plan: { ...bridge.plan, artistEdits: ["sketchPrompt"] } };
  const again = shotPlan.planStoryboardShots({ board: boardOf([rewritten, landing]), characters: CHARACTERS });
  assert.equal(shotPlan.staleStoryboardShots([builtShot("B", 0, 1, bridged)], again)[0].patch.ltxPackageId, "ltx25-i2v-two-stage");
});

test("the composer drops the camera sentence for a bridge and a slow-motion take, and a speed word on slow motion; the cut is unchanged", () => {
  const plan = (lane) => ({
    presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
    motion: { subject: "he turns slowly toward the payphone", envStems: ["the sodium lamps flicker", "moths circle the canopy"], move: "push-in", destination: "the payphone", layers: ["drums"] },
    ...(lane === undefined ? {} : { lane }),
  });
  const golden = "He turns slowly toward the payphone. The sodium lamps flicker. The view pushes slowly in toward the payphone.";
  assert.equal(motion.composeDirectorMotionText(plan(undefined), [CAST_NAME]), golden, "no lane recorded: byte for byte as before");
  assert.equal(motion.composeDirectorMotionText(plan("i2v"), [CAST_NAME]), golden);
  assert.equal(motion.composeDirectorMotionText(plan("bridge"), [CAST_NAME]), "He turns slowly toward the payphone. The sodium lamps flicker.");
  assert.equal(motion.directorMotionParts(plan("bridge"), [CAST_NAME]).camera, null);
  /* Slow motion: "slowly" drops the subject line here, so a slot needs a whole-body action written at full speed. */
  assert.equal(motion.composeDirectorMotionText(plan("slow-motion"), [CAST_NAME]), "The sodium lamps flicker.");
  const dust = {
    presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
    motion: { subject: TURN, envStems: ["dust drifts slowly", "the sodium lamps flicker"], move: "pull-back", destination: "the pumps", layers: ["drums"] },
    lane: "slow-motion",
  };
  assert.equal(motion.composeDirectorMotionText(dust, []), "He turns sharply toward the payphone. The sodium lamps flicker.", "the speed line is dropped, the subject kept");
  assert.equal(motion.composeDirectorMotionText({ ...dust, lane: "i2v" }, []), "He turns sharply toward the payphone. Dust drifts slowly. The view pulls slowly back from the pumps.", "a speed word is an ordinary word on the cut");
  for (const words of ["in slow motion", "time slows around him", "a slow-motion fall", "slowed"]) assert.equal(motion.motionLineNamesSpeed(words), true, words);
  assert.equal(motion.motionLineNamesSpeed("he strides toward the light"), false);
});

test("the board shows the lane the build pins: a bridge lands on the next panel only when it has one to land on", () => {
  const bridge = plannedPanel(castFields(), { lane: "bridge", motion: { subject: TURN, envStems: [LAMPS], move: "push-in", destination: "the payphone", layers: ["drums"] } });
  const landing = { ...plannedPanel(landingFields), order: 1 };
  const shown = (next) => motion.storyboardPanelMotionDisplay(bridge, { names: [CAST_NAME], next });
  const lands = shown(landing);
  assert.deepEqual([lands.lane, lands.camera, lands.target], ["bridge", "static", null], "no push or pull is drawn for a bridge");
  assert.equal(motion.storyboardPanelMotionCaption(bridge, lands), `#1 ${bridge.beat} | lands on the next panel`);
  assert.equal(motion.storyboardPlannedMoveWords(lands), "bridge onto the next panel");
  assert.equal(lands.clipText, "He turns sharply toward the payphone. The sodium lamps flicker.");
  const last = shown(null);
  assert.deepEqual([last.lane, last.camera, last.target], ["i2v", "push-in", "the payphone"], "the last panel renders two-stage, and shows its push");
  assert.equal(motion.storyboardPanelMotionCaption(bridge, last), `#1 ${bridge.beat} | slow push-in toward the payphone`);
  /* What the board shows is what the build writes, for both. */
  assert.equal(lands.clipText, shotPlan.planStoryboardShots({ board: boardOf([bridge, landing]), characters: CHARACTERS }).shots[0].motionPrompt);
  assert.equal(last.clipText, shotPlan.planStoryboardShots({ board: boardOf([bridge]), characters: CHARACTERS }).shots[0].motionPrompt);
  const slow = motion.storyboardPanelMotionDisplay(plannedPanel(castFields(), { lane: "slow-motion", motion: { subject: TURN, envStems: [], move: "push-in", destination: "the payphone", layers: [] } }), { next: null });
  assert.deepEqual([slow.lane, slow.camera], ["slow-motion", "static"]);
  assert.equal(motion.storyboardPanelMotionCaption({ order: 2, beat: "The turn", camera: "static" }, slow), "#3 The turn | slow motion");
  assert.equal(motion.storyboardPanelMotionCaption({ order: 2, beat: "The turn", camera: "push-in" }, { camera: "push-in", target: null }), "#3 The turn | slow push-in", "a panel's own fields read as before");
  assert.equal(motion.storyboardNextPanel([landing, bridge], bridge), landing);
  assert.equal(motion.storyboardNextPanel([landing, bridge], landing), null);
});

test("an unplanned board, and a plan that recorded no motion, compose exactly as before: no lane, the sketch words prepended", () => {
  const hand = {
    id: "hand-1", order: 0, sceneNumber: 1, beat: "Arrival", sketchPrompt: "Zero walks onto the forecourt under the canopy.",
    seed: 5, camera: "push-in", holdSeconds: 3.5, subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null,
    createdAt: "2026-09-24T00:00:00.000Z", updatedAt: "2026-09-24T00:00:00.000Z",
  };
  const [shot] = shotPlan.planStoryboardShots({ board: boardOf([hand]), characters: CHARACTERS }).shots;
  assert.equal(Object.hasOwn(shot, "ltxPackageId"), false, "no lane is pinned on a hand panel's shot");
  assert.equal(shot.motionPrompt, boardTypes.composeStoryboardMotionPrompt(hand.sketchPrompt, hand.camera, [CAST_NAME], null, [], null));
  assert.deepEqual(Object.keys(shot).sort(), ["castMemberIds", "beat", "durationSeconds", "motionPrompt", "order", "panelId", "prompt", "sceneNumber", "seed"].sort());
  /* A composer-only plan (no motion, no lane) keeps the old clip path too. */
  const composerOnly = { ...plannedPanel(), plan: composed().plan };
  const [legacy] = shotPlan.planStoryboardShots({ board: boardOf([composerOnly]), characters: CHARACTERS }).shots;
  assert.equal(Object.hasOwn(legacy, "ltxPackageId"), false);
  assert.equal(legacy.motionPrompt, boardTypes.composeStoryboardMotionPrompt(composerOnly.sketchPrompt, "static", [], null, [], null));
  /* A refresh writes a lane only for a planned one. */
  assert.equal(shotPlan.storyboardShotRefreshPatch({ prompt: shot.prompt, motionPrompt: shot.motionPrompt, durationSeconds: shot.durationSeconds, castMemberIds: [...shot.castMemberIds] }, shot), null);
  const planned = shotPlan.planStoryboardShots({ board: boardOf([plannedPanel()]), characters: CHARACTERS }).shots[0];
  assert.deepEqual(
    shotPlan.storyboardShotRefreshPatch({ prompt: planned.prompt, motionPrompt: planned.motionPrompt, durationSeconds: planned.durationSeconds, castMemberIds: [], ltxPackageId: null }, planned),
    { ltxPackageId: "ltx25-i2v-two-stage" },
  );
});

test("the store takes a plan's frame, motion and lane, and refuses a malformed one", () => {
  const panel = plannedPanel();
  assert.ok(boardTypes.parseStoryboardPanelPlan(panel.plan));
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...panel.plan, lane: "a2v" }), null, "never a2v");
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...panel.plan, motion: { ...panel.plan.motion, move: "hold still" } }), null);
  assert.equal(boardTypes.parseStoryboardPanelPlan({ ...panel.plan, frame: { kind: "size", size: "huge" } }), null);
  assert.equal(panel.plan.composedSha256, sha256Hex(panel.sketchPrompt), "the plan's additions sit outside the words' hash");
});

test("nothing but the plan owns a planned shot's motion and length; an edited panel is the artist's again", () => {
  const panel = plannedPanel();
  const shot = { storyboardPanelId: panel.id };
  const owned = (patch, panels = [panel]) => motion.directorOwnedShotFields({ shot, panels, patch, artistEdited: compose.storyboardPanelArtistEdited });
  assert.deepEqual(owned({ motionPrompt: "x", durationSeconds: 3 }), ["motionPrompt", "durationSeconds"]);
  assert.deepEqual(owned({ label: "x" }), []);
  assert.deepEqual(owned({ motionPrompt: "x" }, [{ ...panel, sketchPrompt: `${panel.sketchPrompt} Edited.` }]), [], "hand-edited");
  assert.deepEqual(owned({ motionPrompt: "x" }, [{ ...panel, plan: undefined }]), [], "unplanned");
  assert.deepEqual(motion.directorOwnedShotFields({ shot: {}, panels: [panel], patch: { motionPrompt: "x" }, artistEdited: () => false }), [], "a hand shot");
});

/* ------------------------------------------------------------ partitionBars (§5.7) */

const input = (fields) => ({ bars: 8, barSeconds: 2, energyRole: "build", pacing: null, slotCount: null, slotBars: null, runSeed: 3, key: "section|0", ...fields });

test("partitionBars: slots add up to the section exactly, stay within a take, and repeat for a seed", () => {
  for (const [total, barSeconds] of [[8.125, 2], [14, 2], [2, 2], [33.5, (60 / 175) * 4], [3.2, 1.3714], [64, 1.3714]]) {
    const partition = (runSeed) => bars.partitionBars(input({ bars: total, barSeconds, runSeed }));
    const first = partition(1);
    assert.equal(first.ok, true, first.error);
    assert.ok(Math.abs(first.slots.reduce((sum, slot) => sum + slot.bars, 0) - total) < 1e-9, `${total} bars`);
    for (const slot of first.slots) {
      const seconds = slot.bars * barSeconds;
      assert.ok(seconds >= 1 - 1e-9 && seconds <= 16.04 + 1e-9, `${seconds} s`);
    }
    assert.deepEqual(partition(1), first, "the same seed cuts the same way");
  }
});

test("partitionBars: the brain's lengths when they fit; a count that cannot fit is moved and said; a section shorter than a take refuses", () => {
  const brain = bars.partitionBars(input({ slotBars: [2, 3, 3] }));
  assert.equal(brain.source, "brain");
  assert.deepEqual(brain.slots.map((slot) => slot.bars), [2, 3, 3]);
  const wrong = bars.partitionBars(input({ slotBars: [2, 3], slotCount: 2 }));
  assert.equal(wrong.source, "grammar");
  assert.match(wrong.notes[0], /do not make 8 bars/);
  const many = bars.partitionBars(input({ slotCount: 40 }));
  assert.equal(many.slots.length, 8);
  assert.match(many.notes[0], /40 cuts cannot fill/);
  const few = bars.partitionBars(input({ bars: 40, slotCount: 1 }));
  assert.equal(few.slots.length, 5, "forty bars at two seconds need at least five 8-bar takes");
  const tiny = bars.partitionBars(input({ bars: 0.25 }));
  assert.equal(tiny.ok, false);
  assert.match(tiny.error, /shorter than any take/);
  const pickup = bars.partitionBars(input({ bars: 8.125, slotCount: 2 }));
  assert.equal(pickup.slots.filter((slot) => !Number.isInteger(slot.bars)).length, 1, "the fraction rides on one slot");
  /* Two full-length takes and half a bar over: no take can carry the half, so it becomes its own one-second cut. */
  const full = bars.partitionBars(input({ bars: 16.5, slotCount: 2 }));
  assert.equal(full.ok, true, full.error);
  assert.deepEqual(full.slots.map((slot) => slot.bars), [8, 8, 0.5]);
  const pacing = { byClass: { sparse: { barsPerCut: [8], weights: [1] }, build: { barsPerCut: [4], weights: [1] }, full: { barsPerCut: [2], weights: [1] }, stop: { barsPerCut: [1], weights: [1] } }, withinSection: "uniform", crossBoundary: false };
  assert.deepEqual(bars.partitionBars(input({ bars: 8, pacing, energyRole: "full" })).slots.map((slot) => slot.bars), [2, 2, 2, 2], "full cuts on two bars");
  assert.deepEqual(bars.partitionBars(input({ bars: 8, pacing, energyRole: "sparse" })).slots.map((slot) => slot.bars), [8]);
  assert.notEqual(bars.directorRunSeed("project-a"), bars.directorRunSeed("project-b"));
  assert.equal(bars.directorRunSeed("project-a"), bars.directorRunSeed("project-a"));
});

test("partitionBars: the brain's own rhythm survives the 0.01 bars it was shown; each cut lands on its bar line and the last slot takes the remainder", () => {
  /* 2026-09-25, the Spark's plan: 10 of 12 PACE notes were a rhythm that added up to the bars shown, 16, on a section 16.0001 long. */
  const rhythm = [1, 1, 2, 1, 1, 4, 1, 1, 2, 1, 1];
  const kept = bars.partitionBars(input({ bars: 16.0001, barSeconds: 1.3714, slotBars: rhythm }));
  assert.equal(kept.source, "brain", JSON.stringify(kept));
  assert.deepEqual(kept.slots.slice(0, -1).map((slot) => slot.bars), rhythm.slice(0, -1), "every interior slot as the brain wrote it");
  assert.ok(Math.abs(kept.slots.at(-1).bars - 1.0001) < 1e-9, "the residual rides on the LAST slot");
  assert.ok(Math.abs(kept.slots.reduce((sum, slot) => sum + slot.bars, 0) - 16.0001) < 1e-9, "the slots add up to the section exactly");
  assert.deepEqual(kept.notes, []);

  /* A pickup: the cuts are counted from the first downbeat, and each lands on a bar line. */
  const lead = 0.2463;
  const pickup = bars.partitionBars(input({ bars: 16.2463, barSeconds: 1.3714, leadBars: lead, slotBars: [4.25, 4, 4, 4] }));
  assert.equal(pickup.source, "brain", JSON.stringify(pickup));
  let at = 0;
  for (const slot of pickup.slots.slice(0, -1)) {
    at += slot.bars;
    assert.ok(Math.abs(at - lead - Math.round(at - lead)) < 1e-9, `a cut at ${at} bars is on a bar line`);
  }
  assert.ok(Math.abs(pickup.slots.reduce((sum, slot) => sum + slot.bars, 0) - 16.2463) < 1e-9);
  assert.ok(Math.abs(pickup.slots[0].bars - 4.2463) < 1e-9, "the first cut moved onto its bar line");

  /* Lengths that are not the section's are still redrawn, and said; so is a cut that misses its bar line by more than the snap. */
  const short = bars.partitionBars(input({ bars: 16.0001, barSeconds: 0.5, slotBars: [2, 2] }));
  assert.equal(short.source, "grammar");
  assert.match(short.notes[0], /do not make 16.0001 bars/);
  assert.equal(bars.partitionBars(input({ bars: 8, slotBars: [3.5, 4.5] })).source, "grammar", "half a bar off the line is a different rhythm");
  assert.equal(bars.BRAIN_SNAP_BARS, 0.02);
});

/* ------------------------------------------------------------ the exemplars */

test("the plan passes' examples are valid answers: every shot parses, moves toward the place's own furniture and composes", async () => {
  const exemplar = await import("@/lib/projects/planning/prompts/exemplar");
  const types = await import("@/lib/projects/planning/director-types");
  const { DIRECTOR_MOTION_MOVES } = await import("@/lib/projects/planning/shots-types");
  const place = types.parsePlaceV1(exemplar.EXEMPLAR_PLACE);
  assert.equal(place.ok, true, place.error);
  const presenceValue = types.parsePresenceV1(exemplar.EXEMPLAR_PRESENCE);
  assert.equal(presenceValue.ok, true);
  /* A set piece's landing is the placeholder the writer answers; code writes it (`deriveLanding`), held below. */
  assert.deepEqual(exemplar.EXEMPLAR_SHOTS.shots[1], { slot: 1, landingOf: 0 });
  for (const raw of exemplar.EXEMPLAR_SHOTS.shots.filter((shot) => !("landingOf" in shot))) {
    const parsed = types.parseShotSpecV1(raw);
    assert.equal(parsed.ok, true, parsed.error);
    assert.ok(DIRECTOR_MOTION_MOVES.includes(parsed.value.motion.move));
    assert.ok([...place.value.furniture, ...place.value.practicalLights].includes(parsed.value.motion.destination), parsed.value.motion.destination);
    const result = compose.composeDirectorPanel({
      spec: parsed.value,
      design: { places: [place.value], props: [], presence: presenceValue.value },
      timing: timing(),
      artifactId: "exemplar",
      runSeed: 1,
      mode: "director",
      castNames: [],
    });
    assert.equal(result.ok, true, JSON.stringify(result.ok ? null : result.errors));
  }
  const sectionPlan = exemplar.EXEMPLAR_SECTION_PLAN;
  sectionPlan.sections.forEach((section, index) => {
    assert.equal(section.sectionIndex, index);
    assert.ok(types.PACING_CLASSES.includes(section.energyRole));
    for (const facet of section.facetIds) assert.match(facet, /^the-lemon-glasshouse\.stove-corner$/);
  });
  assert.deepEqual(exemplar.EXEMPLAR_REVISION.shot, exemplar.EXEMPLAR_SHOTS.shots[2], "the revision shows the cast slot");
});

test("the example obeys its own lane rule: settled as the shot writer settles, its bridge and its slow-motion slot are kept", async () => {
  const exemplar = await import("@/lib/projects/planning/prompts/exemplar");
  const types = await import("@/lib/projects/planning/director-types");
  const { settleLanes } = await import("@/lib/projects/planning/stages/shots-shared");
  const { deriveLanding } = await import("@/lib/projects/planning/stages/shots-shared");
  /* The writer's slots, and the landing code writes from the set piece's event. */
  const opening = types.parseShotSpecV1(exemplar.EXEMPLAR_SHOTS.shots[0]).value;
  const place = types.parsePlaceV1(exemplar.EXEMPLAR_PLACE).value;
  const landing = deriveLanding(opening, 1, place, "The stove door", []);
  const shots = [opening, landing, types.parseShotSpecV1(exemplar.EXEMPLAR_SHOTS.shots[2]).value];
  const section = { layers: ["drums"], lane: exemplar.EXEMPLAR_SECTION_PLAN.sections[1].lane, slots: shots.map(() => ({ bars: 2 })) };
  const settled = settleLanes(shots, { section, names: [], lanesOffered: ["i2v", "bridge", "slow-motion"] });
  assert.deepEqual(settled.findings, [], JSON.stringify(settled.findings));
  assert.deepEqual(settled.shots.map((shot) => shot.lane), ["bridge", "i2v", "slow-motion"], "the opening bridges onto its landing");
  /* The plan's example gives every section an event, the peaks headline ones, and no section a bridge (§8bw: its set piece is its bridge). */
  const plan = exemplar.EXEMPLAR_SECTION_PLAN.sections;
  assert.equal(plan.find((row) => row.energyRole === "full").lane, "slow-motion");
  assert.ok(plan.every((row) => row.lane !== "bridge"));
  assert.ok(plan.every((row) => row.setPiece && row.setPiece.idea.length > 0));
  assert.deepEqual(plan.map((row) => row.setPiece.scale), ["small", "headline", "headline", "small"]);
  /* A machine without those lanes is shown cuts; the landing's placeholder carries no lane. */
  const cut = exemplar.exemplarWithLanes(exemplar.EXEMPLAR_SHOTS, ["i2v"]);
  assert.deepEqual(cut.shots.map((shot) => shot.lane), ["i2v", undefined, "i2v"]);
  assert.deepEqual(exemplar.exemplarWithLanes(exemplar.EXEMPLAR_SECTION_PLAN, ["i2v", "bridge"]).sections.map((row) => row.lane), ["i2v", "i2v", "i2v", "i2v"]);
  assert.equal(exemplar.EXEMPLAR_SHOTS.shots[0].lane, "bridge", "the example itself is never rewritten");
});

test("a brain-written motion line naming equipment or asking for stillness is dropped from the clip; the code's own camera sentence stays", () => {
  const plan = {
    presence: { kind: "cast", characterId: "someone", wardrobe: "upper" },
    motion: {
      subject: "the camera holds perfectly still on him",
      envStems: ["a tripod stands in the corridor", "the lamps flicker along the ridge"],
      move: "push-in",
      destination: "payphone",
      layers: ["drums", "sub"],
    },
  };
  const text = motion.composeDirectorMotionText(plan, []);
  assert.equal(text, "The lamps flicker along the ridge. The view pushes slowly in toward the payphone.");
  assert.equal(motion.motionLineForbidden("the framing stays locked off"), true);
  assert.equal(motion.motionLineForbidden("the reeds bend in a slow wave"), false);
});

test("a motion line carrying an identifier is dropped from the clip, as a label would be drawn as a caption (2026-09-25: lowHits)", () => {
  const plan = {
    presence: { kind: "none" },
    motion: {
      subject: null,
      envStems: ["lowHits thump the concrete", "dust lifts off the steel shelf"],
      move: "push-in",
      destination: "potter's wheel",
      layers: ["drums", "lowHits"],
    },
  };
  assert.equal(motion.composeDirectorMotionText(plan, []), "Dust lifts off the steel shelf. The view pushes slowly in toward the potter's wheel.");
  assert.equal(motion.motionLineForbidden("the sub bass shakes the dust loose"), false, "plain words stay");
});

test("binding asks for the view the panel's wardrobe needs, and refuses a panel whose shots were written from another design", async () => {
  /*
   * A cast panel framed for the whole figure asks the preview for the FULL-BODY
   * reference; the harness's project has no frozen views, so the preview's own
   * refusal comes back, and the binder's word on it says which view was asked.
   * The same panel framed from the waist asks for the headshot, and gets no such word.
   */
  const full = bindHarness({ cast: true, shot: { castMemberIds: ["char-zero"] } });
  full.panel.plan = { ...full.panel.plan, presence: { ...full.panel.plan.presence, wardrobe: "full" } };
  const asked = (await binder.bindDirectorStills("project-1", {}, full.deps)).shots[0];
  assert.equal(asked.outcome, "refused");
  assert.match(asked.reason, /view is unavailable.*binds the full-body reference/);
  const upper = bindHarness({ cast: true, shot: { castMemberIds: ["char-zero"] } });
  const headshot = (await binder.bindDirectorStills("project-1", {}, upper.deps)).shots[0];
  assert.doesNotMatch(headshot.reason ?? "", /full-body/);

  /* A headshot but no adopted full body: the whole-figure still binds the headshot and says so (2026-09-25: 22 of 81 refused). */
  const sha = "e".repeat(64); /* the bytes the harness's reader reports */
  const headshotOnly = {
    "char-zero": {
      name: "Zero",
      sourceArtifact: {
        ref: { filename: "front.png", subfolder: "character-library/char-zero", type: "output" },
        artifactId: `sha256:${sha}`, artifactSha256: sha, byteLength: 2048, provenance: "source-upload",
        selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-24T00:00:00.000Z",
      },
    },
  };
  const fallback = bindHarness({ cast: true, shot: { castMemberIds: ["char-zero"] }, project: { castDescriptors: headshotOnly } });
  fallback.panel.plan = { ...fallback.panel.plan, presence: { ...fallback.panel.plan.presence, wardrobe: "full" } };
  const fell = (await binder.bindDirectorStills("project-1", {}, fallback.deps)).shots[0];
  assert.equal(fell.outcome, "bound", JSON.stringify(fell));
  assert.match(fell.notes.join(" "), /no adopted full-body reference.*binds the headshot/);
  assert.deepEqual(fallback.calls.commits[0].inputs.filter((input) => input.role === "identity").map((input) => input.origin.view), ["source"]);

  const moved = bindHarness();
  const refused = await binder.bindDirectorStills("project-1", {}, { ...moved.deps, planOutOfDate: async () => "The design changed since this panel's shots were written." });
  assert.equal(refused.refused, 1);
  assert.match(refused.shots[0].reason, /design changed/);
  assert.equal(moved.calls.commits.length, 0, "nothing bound");
});
