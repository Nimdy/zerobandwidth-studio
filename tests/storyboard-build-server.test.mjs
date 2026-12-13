import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/**
 * The processor, against a REAL sandboxed store.
 *
 * AGENTS.md is explicit that isolation needs TWO env vars, and that a one-var
 * probe once wrote a fixture character into the real library.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-build-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const build = await import("@/lib/projects/storyboard-build-server");
const characters = await import("@/lib/projects/character-store");
const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");
const DB_FILE = path.join(dataDir, "db.json");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

async function boardProject(panels = []) {
  const project = await store.createProject({ name: `Build ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  for (const panel of panels) await store.addStoryboardPanel(project.id, panel);
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(DB_FILE, project.id);
  return project;
}

test("an unapproved board is refused, so approval is a real gate", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "not-approved");
  assert.equal((await store.getProject(project.id)).shots.length, 0, "a refusal writes nothing");
});

test("an approved board becomes shots, and NO shot carries a sketch", async () => {
  /*
   * THE invariant. A panel's art is a graphite drawing at the board's raster;
   * writing it into Shot.keyframe would overwrite a producer's real start frame
   * with a line drawing. The clip lane already refuses a Shot with no keyframe,
   * so honouring this IS the whole "shown but not allowed to animate" rule.
   */
  const project = await boardProject([
    { beat: "the platform", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 },
    { beat: "the underpass", sketchPrompt: "a tiled underpass", camera: "push-in", sceneNumber: 2 },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);

  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.outcome, "built");
  assert.equal(result.shots.length, 2);
  for (const shot of result.shots) {
    assert.equal(shot.keyframe, null, "A SKETCH IS NEVER A KEYFRAME");
    assert.equal(shot.referenceImage, null);
    assert.ok(!shot.cameraMove, "the panel's move must never reach Shot.cameraMove");
  }
  assert.deepEqual(result.shots.map((s) => s.sceneNumber), [1, 2], "scene bands carry across");
});

test("the camera move reaches the CLIP text and nothing else", async () => {
  const project = await boardProject([
    { beat: "still", sketchPrompt: "an empty platform", camera: "static" },
    { beat: "moving", sketchPrompt: "a tiled underpass", camera: "push-in" },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);
  const { shots } = await build.buildProjectFromStoryboardBoard(project.id);

  const still = shots.find((s) => /platform/.test(s.prompt));
  const moving = shots.find((s) => /underpass/.test(s.prompt));
  assert.match(moving.motionPrompt, /pushes in/i);
  assert.doesNotMatch(moving.prompt, /camera/i, "never the keyframe text");
  /*
   * A STATIC PANEL STORES REAL CLIP TEXT, and this assertion is the reverse of
   * what it was.
   *
   * It read `motionPrompt === null` on the reasoning that `resolvedLtxMotionPrompt`
   * treats null as "fall back to the keyframe prompt" and "" as "the producer
   * chose silence", and a locked-off panel has expressed neither. The
   * distinction is real and the conclusion was wrong: that fallback lands on
   * the KEYFRAME text, which names the character because the conditioned lane
   * needs it there, and a name in clip text is SUNG.
   *
   * So a locked-off panel is not an absence of clip text -- it is clip text
   * with no camera sentence in it. What the panel says happens, still happens.
   */
  assert.match(still.motionPrompt, /empty platform/i, "the action survives a locked-off camera");
  assert.doesNotMatch(still.motionPrompt, /camera/i, "and says nothing about the camera");
});

test("the board's style contract reaches the keyframe prompt, colour and all", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  await store.updateStoryboardBoardStyleContract(project.id, {
    world: "post-industrial rail infrastructure",
    staging: "wide and static",
    light: "one hard source",
    filmLook: "cold blue-grey against warm sodium",
  });
  await store.setStoryboardBoardApproval(project.id, true);
  const { shots } = await build.buildProjectFromStoryboardBoard(project.id);

  assert.ok(shots[0].prompt.startsWith("an empty platform"), "the producer's words lead");
  assert.match(shots[0].prompt, /rail infrastructure/);
  assert.match(shots[0].prompt, /sodium/, "a keyframe is a frame of the finished film");
  assert.doesNotMatch(shots[0].prompt, /graphite|pencil|greyscale/i, "and is not a drawing");
});

test("a panel already built is not built twice", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  await store.setStoryboardBoardApproval(project.id, true);
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "built");

  const again = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(again.outcome, "already-built");
  assert.equal((await store.getProject(project.id)).shots.length, 1, "still one, not two");
});

test("a board that GAINED a panel builds only the new one", async () => {
  /*
   * The reason the Shot carries its panel (#78). Idempotence used to be "does
   * this project have any shots at all", which refused two real cases: a
   * producer with one hand-made Shot could never build a board into that
   * project, and adding a scene meant deleting every Shot first.
   */
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  await store.setStoryboardBoardApproval(project.id, true);
  await build.buildProjectFromStoryboardBoard(project.id);

  await store.addStoryboardPanel(project.id, { beat: "two", sketchPrompt: "the underpass" });
  /* Adding a panel changes what was approved, so it clears the approval (#175). */
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "not-approved");
  /* The new panel is drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(DB_FILE, project.id);
  await store.setStoryboardBoardApproval(project.id, true);
  const second = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(second.outcome, "built");
  assert.equal(second.shots.length, 1, "only the new panel is built");
  assert.equal(second.shots[0].label, "two");

  const after = await store.getProject(project.id);
  assert.equal(after.shots.length, 2, "and the first shot survives untouched");
});

test("a built shot names the panel it came from", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  const board = await store.getStoryboardBoard(project.id);
  await store.setStoryboardBoardApproval(project.id, true);
  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.shots[0].storyboardPanelId, board.panels[0].id);
});

test("a hand-made shot no longer blocks building a board into the project", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  await store.addShot(project.id, { label: "mine", prompt: "something I wrote myself" });
  await store.setStoryboardBoardApproval(project.id, true);

  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.outcome, "built", "an unrelated shot must not refuse the whole build");
  assert.equal((await store.getProject(project.id)).shots.length, 2);
});

test("an empty board builds nothing and says so", async () => {
  const project = await boardProject([]);
  await store.setStoryboardBoardApproval(project.id, true);
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "empty-board");
});

test("approval is revocable and does not un-build what was already made", async () => {
  /*
   * Withdrawing must not reach back into Shots. They may have been edited or
   * rendered since; discarding real work on the strength of a checkbox would be
   * the worse failure.
   */
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  await store.setStoryboardBoardApproval(project.id, true);
  await build.buildProjectFromStoryboardBoard(project.id);

  const board = await store.setStoryboardBoardApproval(project.id, false);
  assert.equal(board.approvedAt, null);
  assert.equal((await store.getProject(project.id)).shots.length, 1, "the shots survive");
});

test("the preview plans without writing, and reports approval state", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform" }]);
  const preview = await build.previewStoryboardBuild(project.id);
  assert.equal(preview.outcome, "ready");
  assert.equal(preview.approved, false);
  assert.equal(preview.plan.shots.length, 1);
  assert.equal((await store.getProject(project.id)).shots.length, 0, "a preview writes nothing");
});

test("a shot the store would refuse is caught BEFORE anything is written", async () => {
  /*
   * The half-built project this replaced: a 0.75s hold passed board validation,
   * `addShot` threw on it (shot durations start at 1s), and the loop had already
   * written the first shot — so a 500 left the project half-built.
   *
   * The hold floor now matches the shot floor so that exact throw cannot recur.
   * This asserts the CLASS is closed: an unbuildable plan refuses whole.
   *
   * The prompt is the lever here because it is the one field a panel can carry
   * that `validateAddShotInput` rejects independently of timing.
   */
  const project = await boardProject([
    { beat: "fine", sketchPrompt: "an empty platform" },
    { beat: "broken", sketchPrompt: "x".repeat(2_000) },
  ]);

  /* Make the second panel's COMPOSED prompt exceed what a Shot may carry. */
  await store.updateStoryboardBoardStyleContract(project.id, {
    version: 3, world: "y".repeat(1000), staging: "z".repeat(1000), light: "w".repeat(1000), filmLook: "f".repeat(1000), tags: "t".repeat(1000), styleTags: "s".repeat(1000),
  });
  /* Approved AFTER the contract: a contract edit clears an approval (#175). */
  await store.setStoryboardBoardApproval(project.id, true);

  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.outcome, "invalid-shot");
  assert.ok(result.message.length > 0, "the store validator's own words must survive");
  assert.equal(
    (await store.getProject(project.id)).shots.length,
    0,
    "REFUSE WHOLE: a rejected plan must not leave a half-built project",
  );
});

test("THE PANEL'S SEED REACHES THE SHOT, read back from the store", async () => {
  /*
   * Asserted through the STORE and not through the returned object, because
   * this test exists to catch a defect that the returned object hid.
   *
   * `addShot` mints its own seed with `randomSeed()` and ignores any passed in.
   * For one revision this file's subject passed `seed` to the preflight
   * validator and never to a write, so the plan carried a seed, the validator
   * approved it, every static check stayed green, and the built shot had a
   * random one. Found by reading two real shots: panels seeded 555001 produced
   * shots seeded 1566914247 and 111330910.
   *
   * The point of the seed carrying is that a producer can change ONE thing on a
   * board, rebuild, and see what that thing did rather than that thing plus a
   * fresh sample of the model.
   */
  const project = await boardProject([
    { beat: "a", sketchPrompt: "a wet platform", seed: 555001, sceneNumber: 1 },
    { beat: "b", sketchPrompt: "a tiled underpass", seed: 424242, sceneNumber: 1 },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "built");

  const stored = await store.getProject(project.id);
  const board = stored.storyboardBoard;
  for (const shot of stored.shots) {
    const panel = board.panels.find((entry) => entry.id === shot.storyboardPanelId);
    assert.ok(panel, "every built shot names its panel");
    assert.equal(shot.seed, panel.seed, `${shot.label}: shot seed must be the panel's`);
    /*
     * And refineSeed must NOT be, because it is a deliberately independent
     * draw. Pinning both to one number would tie two samples that exist to
     * differ, so this asserts the distinction rather than leaving it to comment.
     */
    assert.notEqual(shot.refineSeed, panel.seed, `${shot.label}: refineSeed is its own draw`);
  }
});

test("A PANEL WITH NOBODY IN IT BUILDS A SHOT WITH NOBODY IN IT", () => {
  /*
   * `shotCastCharacterIds` reads an ABSENT `castMemberIds` as INHERIT: it falls
   * through to the scene character and then to `project.character`. The build
   * spread the field in only when non-empty, so a panel the board decided has
   * nobody in it stored `undefined` -- and on a project with a lead, every such
   * panel silently acquired them, routed to the conditioned Qwen lane, and put
   * a person into a frame the producer drew empty.
   *
   * The planner already distinguishes the two cases. An empty result MEANS
   * nobody. Discarding it turned a decision back into a default.
   *
   * Asserted on the STORED shot rather than the returned one, and on the
   * distinction that matters: `[]` is not `undefined`.
   */
  return (async () => {
    const project = await boardProject([
      { beat: "empty", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 },
    ]);
    await store.setStoryboardBoardApproval(project.id, true);
    assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "built");

    const stored = await store.getProject(project.id);
    const shot = stored.shots[0];
    assert.ok(Array.isArray(shot.castMemberIds), "an uncast shot must store an ARRAY");
    assert.deepEqual(shot.castMemberIds, [], "and it must be empty, not absent");
    assert.notEqual(
      shot.castMemberIds, undefined,
      "undefined is the inherit signal, which is the opposite of what the board decided",
    );
  })();
});

test("AN UNUSABLE CAST MEMBER REFUSES THE WHOLE BUILD AND WRITES NOTHING", async () => {
  /*
   * `updateShot` freezes descriptors through `freezeCastDescriptors`, which
   * calls `verifiedCharacterSource` and THROWS on a character with no selected
   * Source Artifact. That throw happened inside the write loop, after earlier
   * Shots existed, and the route has no try/catch -- a 500, a half-built
   * project, and the failing panel written WITHOUT its cast.
   *
   * Which is exactly what preflight's own comment promises cannot happen. The
   * promise held for holds and not for cast, because `listCharacters()` is
   * mapped down to `{id, name}` before it reaches the planner: the field the
   * conditioned lane blocks on was discarded before anything could check it.
   *
   * Asserted on the STORE, because "refused" and "refused after writing three
   * shots" are the same status code and completely different outcomes.
   */
  const character = await characters.createCharacter({
    name: "Unsettled",
    description: "a person with no bound source image",
  });
  const project = await boardProject([
    { beat: "one", sketchPrompt: "Unsettled waits on a platform", sceneNumber: 1 },
    { beat: "two", sketchPrompt: "Unsettled walks away", sceneNumber: 1 },
  ]);
  await store.setStoryboardSceneCast(project.id, 1, [character.id]);
  /* Approved AFTER the cast: a scene-cast edit clears an approval (#175). */
  await store.setStoryboardBoardApproval(project.id, true);

  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.outcome, "cast-unusable", "the build must refuse, not throw");
  assert.equal(result.characterName, "Unsettled", "and name who to fix");
  assert.match(result.message, /\S/, "with the verifier's own words");

  const stored = await store.getProject(project.id);
  assert.deepEqual(stored.shots, [], "A REFUSAL WRITES NOTHING");
});

/**
 * A BUILT SHOT MUST BE RENDERABLE, AND THE FIELDS THAT BREAK THAT LOOK LIKE
 * FEATURES.
 *
 * The build deliberately leaves most render decisions absent so they inherit
 * the project -- verified against the real store: width, height and fps come
 * out 1920x1088 @24 from the project, `ltxPackageId` absent resolves to the
 * two-stage default, `ltxRenderBudgetId` absent inherits `upscaled-2x`.
 *
 * Two of those absences are not preferences. `cameraMove` and `promptEnhance`
 * are BLOCKERS on both keyframe lanes: either one set and the keyframe refuses
 * with `camera-move` / `prompt-enhancement`. And a panel HAS a camera move, so
 * "put the camera controls in place" is a natural-sounding change that would
 * have blocked every keyframe in the project. The move already reaches the clip
 * as prose in `motionPrompt` ("The camera pushes in slowly toward the subject,
 * then holds."), which is where it belongs.
 *
 * Asserting the ELIGIBILITY OUTCOME rather than the two field names is the
 * point: it catches the next field someone wires in, not only the two that were
 * checked the day this was written.
 */
test("every built Shot passes the plain keyframe policy with zero blockers", async () => {
  const { projectKeyframePlainEligibility } = await import("@/lib/projects/project-keyframe-plain-policy");
  const project = await boardProject([
    { beat: "the approach", sketchPrompt: "a raised walkway between glass towers", camera: "push-in", sceneNumber: 1 },
    { beat: "the window", sketchPrompt: "one lit window in a dark facade", camera: "static", sceneNumber: 1 },
    { beat: "the console", sketchPrompt: "a service console set into a wall", camera: "pull-back", sceneNumber: 2 },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);
  const { outcome, shots } = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(outcome, "built");

  const stored = await store.getProject(project.id);
  for (const shot of shots) {
    const eligibility = projectKeyframePlainEligibility(stored, shot);
    assert.deepEqual(
      eligibility.blockers.map((blocker) => blocker.code), [],
      `"${shot.label}" cannot render its keyframe: `
      + eligibility.blockers.map((blocker) => blocker.message).join(" "),
    );
  }
});

test("a built Shot inherits the PROJECT geometry, never a board raster", async () => {
  /*
   * The panel raster is derived from the project and is deliberately smaller
   * than it -- a sketch is a thumbnail. If that ever reached the Shot, the clip
   * would render at sketch size. The owner's rule: "whatever the project
   * settings are that we have set those are the default sizes. Storyboard items
   * must constrain to those requirements."
   */
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform", sceneNumber: 1 }]);
  await store.setStoryboardBoardApproval(project.id, true);
  const { shots } = await build.buildProjectFromStoryboardBoard(project.id);
  const stored = await store.getProject(project.id);
  for (const shot of shots) {
    assert.equal(shot.width, stored.width, "width is the project's");
    assert.equal(shot.height, stored.height, "height is the project's");
    assert.equal(shot.fps, stored.fps, "fps is the project's");
  }
});

test("THE BOARD'S CAST WARNING AND THE BUILD'S REFUSAL AGREE, ON EVERY POLICY", async () => {
  /*
   * Two copies of one rule: `planStoryboardShots` warns that a panel exceeds the
   * piece's cast limit, and `preflight` refuses the build for the same reason.
   * AGENTS.md 8a says pin the agreement by making the two BEHAVE the same, not
   * by reading either one's source -- a source check passes against a copy that
   * merely looks similar.
   *
   * The advisory exists because the refusal arrives too late to be useful: it
   * fires after the sketching is done, when the fix is one project setting.
   * If the two ever disagree, the board becomes a liar in one direction or the
   * other -- silently promising a build that will be refused, or warning about
   * one that would have gone through.
   *
   * Driven through the SCENE BAND rather than the panel prose, because that is
   * the path a producer actually takes to two-cast a panel: a panel's cast is
   * the union of the band and the names in its own words, so setting the band
   * can push a panel over the limit with nothing wrong in the panel itself.
   */
  const one = await characters.createCharacter({ name: "Castable One", description: "a person" });
  const two = await characters.createCharacter({ name: "Castable Two", description: "another person" });

  for (const [policy, bandSize] of [
    ["single", 1], ["single", 2],
    ["ensemble", 1], ["ensemble", 2],
  ]) {
    const project = await boardProject([
      { beat: "the booth", sketchPrompt: "a quiet room at night", sceneNumber: 1, shotSize: "close" },
    ]);
    await store.updateProject(project.id, { castPolicy: policy });
    await store.setStoryboardSceneCast(project.id, 1, [one.id, two.id].slice(0, bandSize));
    await store.setStoryboardBoardApproval(project.id, true);

    const preview = await build.previewStoryboardBuild(project.id);
    assert.equal(preview.outcome, "ready", `preview must be readable for ${policy}/${bandSize}`);
    const warned = preview.plan.warnings.some(
      (w) => w.code === "panel-casts-more-than-the-policy-allows",
    );

    const result = await build.buildProjectFromStoryboardBoard(project.id);
    const refused = result.outcome === "cast-policy";

    assert.equal(
      warned,
      refused,
      `${policy} with ${bandSize} cast: the board ${warned ? "warned" : "did not warn"} but the ` +
        `build ${refused ? "refused" : "did not refuse"} (outcome ${result.outcome}). ` +
        "These are two copies of one rule and they must never disagree.",
    );

    // And when they agree that it is refused, nothing may have been written --
    // "refused" and "refused after writing a shot" are the same code and
    // completely different outcomes.
    if (refused) {
      const stored = await store.getProject(project.id);
      assert.deepEqual(stored.shots, [], "a refused build must write nothing");
    }
  }
});

test("A BUILT BOARD SAYS SO, AND THE REFUSAL DOES NOT ADVISE DESTROYING WORK", async () => {
  /*
   * The preview listed every panel with the board's CURRENT text and badged the
   * full count -- which reads as a promise -- while pressing Build returned:
   *
   *   "This project already has 6 shot(s). Building would add a second set
   *    rather than replace them, so it is refused. Build into an empty project,
   *    or delete the existing shots first."
   *
   * Every clause was false about the current processor. It has been panel-scoped
   * since `storyboardPanelId` landed, so it cannot add a second set; the count
   * was `plan.shots.length`, the PANEL count, reported as the project's shot
   * count; and the remedy would have destroyed rendered keyframes and clips for
   * a build that would have added nothing.
   */
  const project = await boardProject([
    { beat: "one", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 },
    { beat: "two", sketchPrompt: "rain on the rails", sceneNumber: 1 },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);

  const before = await build.previewStoryboardBuild(project.id);
  assert.deepEqual(before.builtPanelIds, [], "nothing is built yet");

  const first = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(first.outcome, "built");

  // The preview must now name the built panels, using the SAME set preflight
  // refuses on -- two copies would let it promise a panel the build skips.
  const after = await build.previewStoryboardBuild(project.id);
  assert.equal(after.builtPanelIds.length, 2, "every panel is built");
  const stored = await store.getProject(project.id);
  assert.deepEqual(
    [...after.builtPanelIds].sort(),
    stored.shots.map((shot) => shot.storyboardPanelId).sort(),
    "the preview's built set must be the shots' own panel ids",
  );

  const again = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(again.outcome, "already-built");
  assert.equal(again.panelCount, 2, "the board's panels");
  assert.equal(again.projectShotCount, stored.shots.length, "and the project's real shot count");

  // A hand-made shot makes the two numbers differ, which is the case the old
  // single `shotCount` could not express.
  await store.addShot(project.id, { label: "hand-made", prompt: "a wall", durationSeconds: 4 });
  const mixed = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(mixed.outcome, "already-built");
  assert.equal(mixed.panelCount, 2);
  assert.equal(mixed.projectShotCount, 3, "panels and shots are different numbers");
});

test("a board with SOME panels built adds only the new ones, and the preview agrees", async () => {
  // The case per-panel idempotence exists for, and the one the old refusal made
  // impossible: adding a scene to a board that is already built.
  const project = await boardProject([
    { beat: "one", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "built");

  await store.addStoryboardPanel(project.id, {
    beat: "two", sketchPrompt: "rain on the rails", sceneNumber: 1,
  });
  const preview = await build.previewStoryboardBuild(project.id);
  assert.equal(preview.plan.shots.length, 2, "both panels are planned");
  assert.equal(preview.builtPanelIds.length, 1, "one of them is already a shot");
  /* The added panel was not in what was approved, so the preview says so (#175). */
  assert.equal(preview.approved, false);
  /* The new panel is drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(DB_FILE, project.id);
  await store.setStoryboardBoardApproval(project.id, true);

  const second = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(second.outcome, "built", "the new panel builds; it is not refused");
  const stored = await store.getProject(project.id);
  assert.equal(stored.shots.length, 2, "one added, not a duplicate set");
});

test("the built shots follow their panels: a look locked after the build, and a camera changed on one panel, reach the shots on refresh and nothing else moves", async () => {
  const project = await boardProject([
    { beat: "the platform", sketchPrompt: "an empty platform at dawn", camera: "static", sceneNumber: 1 },
    { beat: "the underpass", sketchPrompt: "a tiled underpass", camera: "static", sceneNumber: 1 },
  ]);
  await store.setStoryboardBoardApproval(project.id, true);
  const built = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(built.outcome, "built");
  /* The artist re-rolled one shot's seed after the build; a refresh must leave that alone (the build seeds from the panel, so an equal seed would prove nothing). */
  await store.updateShot(project.id, built.shots[0].id, { seed: 424242 });
  const seeds = Object.fromEntries(built.shots.map((s) => [s.id, s.id === built.shots[0].id ? 424242 : s.seed]));

  const inLine = await build.refreshProjectShotsFromStoryboardBoard(project.id);
  assert.equal(inLine.outcome, "refreshed");
  assert.deepEqual([inLine.refreshed.length, inLine.unchanged, inLine.refused], [0, 2, []], "fresh from the build, nothing differs");

  const board = (await store.getProject(project.id)).storyboardBoard;
  const saved = await store.updateStoryboardBoardStyleContract(project.id, {
    version: 3, world: "cracked circuit terrain, glowing code in the fissures", staging: "close and tactile", light: "", filmLook: "cool blue and warm amber", tags: "", styleTags: "",
  }, board.sketchFidelity, board.sketchMedium);
  assert.equal(saved.outcome, "saved");
  const afterLook = await build.refreshProjectShotsFromStoryboardBoard(project.id);
  assert.equal(afterLook.refreshed.length, 2, "both shots' image prompts were composed from the old look");
  for (const shot of afterLook.refreshed) {
    assert.match(shot.prompt, /cracked circuit terrain/, "the world reached the shot");
    assert.equal(shot.seed, seeds[shot.id], "the seed is the build's, never re-rolled by a refresh");
    assert.equal(shot.keyframe, null);
  }
  const again = await build.refreshProjectShotsFromStoryboardBoard(project.id);
  assert.deepEqual([again.refreshed.length, again.unchanged], [0, 2], "idempotent");

  const underpass = afterLook.refreshed.find((s) => /underpass/.test(s.prompt));
  const platform = afterLook.refreshed.find((s) => /platform/.test(s.prompt));
  await store.updateStoryboardPanel(project.id, underpass.storyboardPanelId, { camera: "push-in" });
  const one = await build.refreshProjectShotsFromStoryboardBoard(project.id, { shotIds: [underpass.id] });
  assert.deepEqual(one.refreshed.map((s) => s.id), [underpass.id]);
  assert.match(one.refreshed[0].motionPrompt, /pushes in/i, "the camera reached the clip text");
  assert.equal(one.refreshed[0].prompt, underpass.prompt, "and not the still's");
  const current = await store.getProject(project.id);
  assert.equal(current.shots.find((s) => s.id === platform.id).motionPrompt, platform.motionPrompt, "the other shot was not in the list and did not move");
  const rest = await build.refreshProjectShotsFromStoryboardBoard(project.id);
  assert.deepEqual([rest.refreshed.length, rest.unchanged], [0, 2], "a narrowed refresh left nothing behind");
});
