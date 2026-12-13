import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CAST_POLICY_LIMIT,
  CastPolicyError,
  assertProjectAllowsCast,
  projectCastPolicy,
} from "@/lib/projects/cast-policy";
import { projectKeyframePlainEligibility } from "@/lib/projects/project-keyframe-plain-policy";

/**
 * A silent-visual project accepted a cast and rendered five accepted takes on a
 * lane nobody chose (measured 2026-08-19: `data/db.json` held that project,
 * `telemetry_render_attempts` held the runs).
 *
 * Nothing objected at five doors, and the reason the obvious guard was missing
 * is structural: `validateShotPatch` takes only the patch and CANNOT see the
 * project, so it could never have held this check.
 */

const piece = (over = {}) => ({
  id: "p",
  name: "Held in the Light",
  kind: "visual",
  shots: [],
  ...over,
});

const shot = (over = {}) => ({
  id: "s1",
  label: "Shot 01",
  sceneNumber: 1,
  castMemberIds: [],
  ...over,
});

test("a silent visual piece holds no people, and a character piece holds one", () => {
  assert.equal(projectCastPolicy(piece()), "none");
  assert.equal(projectCastPolicy(piece({ kind: "music-video" })), "single");
  // Absent kind reads as a character piece: pre-feature records predate the
  // distinction and must not become retroactively silent.
  assert.equal(projectCastPolicy(piece({ kind: undefined })), "single");
  assert.equal(CAST_POLICY_LIMIT.none, 0);
  assert.equal(CAST_POLICY_LIMIT.single, 1);
});

test("a piece that ALREADY holds people never derives 'none'", () => {
  /*
   * The derivation is deliberately generous upward and never downward. The one
   * live project on this rig is `kind: "visual"` WITH a cast and five completed
   * renders; deriving "none" for it would make finished, receipted work
   * retroactively illegal. Evidence that already exists is not invalidated by a
   * rule invented afterwards.
   */
  const viaShot = piece({ shots: [shot({ castMemberIds: ["zero"] })] });
  assert.equal(projectCastPolicy(viaShot), "single");

  /* The scene map and the project lead were deleted with #58: a shot's own cast is the only evidence. */
});

test("casting into a silent visual piece is refused, and the message says how to proceed", () => {
  assert.throws(
    () => assertProjectAllowsCast(piece(), ["zero"]),
    (error) => {
      assert.ok(error instanceof CastPolicyError);
      assert.equal(error.code, "cast-policy");
      assert.match(error.message, /Held in the Light/);
      /*
       * Names the second consequence: cast changes how the shot gets a keyframe.
       *
       * This asserted "reference-sheet package" until 2026-08-25, when the clip
       * default became `ltx25-i2v-two-stage` for every unpinned shot and cast
       * stopped selecting a lane at all. The consequence is real but has moved
       * to the KEYFRAME: the plain Recipe declares no character and refuses
       * cast, so a cast shot must take the conditioned Qwen lane.
       */
      assert.match(error.message, /conditioned Qwen lane/);
      assert.doesNotMatch(
        error.message,
        /reference-sheet package/,
        "the old consequence no longer happens and must not be promised",
      );
      // And gives two ways out rather than only refusing.
      assert.match(error.message, /own words/);
      assert.match(error.message, /character piece/);
      return true;
    },
  );
  // Clearing cast is always allowed — a refusal that blocked removal would trap
  // exactly the projects that need fixing.
  assert.doesNotThrow(() => assertProjectAllowsCast(piece(), []));
});

test("a second cast member is refused rather than silently dropped", () => {
  const characterPiece = piece({ kind: "music-video" });
  assert.doesNotThrow(() => assertProjectAllowsCast(characterPiece, ["zero"]));
  assert.throws(
    () => assertProjectAllowsCast(characterPiece, ["zero", "bandwidth"]),
    (error) => {
      /*
       * The reason is mechanical, not preference: buildSheetPlan picks the cast
       * id with `.find()`, so a second person renders as the first with no word.
       * That reasoning now lives in a COMMENT on the refusal rather than in the
       * sentence a producer reads -- explaining our internals to someone who
       * just wants to know what to do next was the defect, not the refusal. So
       * this asserts the way FORWARD is named, which is what they act on.
       */
      assert.match(error.message, /one cast member; 2 were requested/);
      assert.match(error.message, /Split them across two shots, or cut one/);
      assert.doesNotMatch(error.message, /\.find\(\)|sheet planner/);
      // The way forward now includes the piece-level answer that permits two,
      // because there IS one since #69 -- naming only "split or cut" would send
      // a producer to work around a setting they could simply turn on.
      assert.match(error.message, /ensemble cast/i);
      return true;
    },
  );
});

/*
 * THE ENSEMBLE POLICY (#69), and why a policy value had to exist at all.
 *
 * The conditioned Qwen Recipe declared one character, so this module capped a
 * Shot at one and the cap was right. #69 built the two-character Recipe, and
 * without a policy permitting two the store writer went on refusing -- a fully
 * built, hash-pinned lane sitting behind a guard, which is the exact failure
 * AGENTS.md records twice as "live-looking code has sat behind a hard 409".
 */
test("an ensemble piece admits two cast members, and refuses a third", () => {
  const ensemble = piece({ kind: "music-video", castPolicy: "ensemble" });
  assert.equal(projectCastPolicy(ensemble), "ensemble");
  assert.doesNotThrow(() => assertProjectAllowsCast(ensemble, ["zero"]));
  assert.doesNotThrow(() => assertProjectAllowsCast(ensemble, ["zero", "bandwidth"]));
  assert.throws(
    () => assertProjectAllowsCast(ensemble, ["zero", "bandwidth", "source"]),
    (error) => {
      assert.match(error.message, /2 cast members; 3 were requested/);
      // Two is what the GRAPH binds, so the refusal says so rather than sounding
      // like a preference that could be argued with.
      assert.match(error.message, /conditioned keyframe Recipe binds/);
      return true;
    },
  );
});

test("existing cast is a FLOOR, and must not downgrade an ensemble piece to single", () => {
  /*
   * `holdsCast` exists to stop a project resolving to "none" over people the app
   * itself created. It ran before the asked answer, so an ensemble piece that had
   * cast in it resolved back to "single" -- and the second character became
   * un-castable the moment the first was cast. A floor has to stay below the
   * answer, not overwrite it.
   */
  const withCast = piece({
    kind: "music-video",
    castPolicy: "ensemble",
    shots: [{ ...piece().shots[0], castMemberIds: ["zero"] }],
  });
  assert.equal(projectCastPolicy(withCast), "ensemble");
  assert.doesNotThrow(() => assertProjectAllowsCast(withCast, ["zero", "bandwidth"]));

  // The floor itself still works: cast in a piece with no answer resolves up.
  const legacy = piece({ kind: "music-video", castPolicy: undefined });
  assert.notEqual(projectCastPolicy(legacy), "none");
});

test("stored cast in a no-people piece fails closed at admission", () => {
  /*
   * The writers refuse NEW cast. This is the backstop for cast that is already
   * there — a project migrated into "none", or one edited outside the app. It
   * must refuse before a GPU runs, not warn afterwards.
   *
   * Unlike the `cast` blocker, no clip pin relaxes it: a reference sheet cannot
   * carry a person into a piece that declares it has none.
   */
  const stored = {
    ...piece(),
    kind: "visual",
    shots: [shot({ castMemberIds: ["zero"] })],
  };
  // Derivation alone would call this "single" — so the blocker is asserted
  // against a project whose kind says none and whose shot carries cast, built
  // directly rather than through the resolver.
  const decision = projectKeyframePlainEligibility(
    { ...stored, shots: [] },
    shot({ castMemberIds: ["zero"] }),
  );
  assert.equal(decision.eligible, false);
  assert.ok(
    decision.blockers.some((blocker) => blocker.code === "cast-policy"),
    `expected a cast-policy blocker; got ${JSON.stringify(decision.blockers.map((b) => b.code))}`,
  );
});

test("the guard sits at every door that can write cast", () => {
  const store = readFileSync("lib/projects/store.ts", "utf8");
  const strip = readFileSync("components/cast/cast-strip.tsx", "utf8");

  // Film build writes a complete Shot atomically; ordinary cast edits use updateShot.
  // Check each writer's scope and ordering, not a global call count.
  for (const [writer, cast] of [["addShot", "planned.castMemberIds"], ["updateShot", "patch.castMemberIds"]]) {
    const start = store.indexOf(`export async function ${writer}(`);
    assert.ok(start >= 0, `${writer} exists`);
    const next = store.indexOf("\nexport ", start + 1);
    const body = store.slice(start, next < 0 ? undefined : next);
    const assertAt = body.indexOf(`assertProjectAllowsCast(project, ${cast})`);
    const freezeAt = body.indexOf(`await freezeCastDescriptors(project, ${cast})`);
    assert.ok(assertAt >= 0 && freezeAt >= 0, `${writer} checks its own cast`);
    assert.ok(assertAt < freezeAt, `${writer} checks policy before freezing descriptors`);
  }

  // And the surface uses the SAME function, so it cannot offer what the writer
  // refuses.
  assert.match(strip, /projectCastPolicy\(project\)/);
  assert.match(strip, /castPolicy === "none"/);
});

test("the write door refuses what the read path still tolerates", async () => {
  /*
   * Three gaps found on 2026-08-21 by probing the live PATCH endpoint while
   * building a validation project. Each returned HTTP 200 and stored a value
   * that could not do what the producer asked:
   *
   *   method: "lipsync"                 ran on WAN S2V, deleted in ab87ed5.
   *                                     Admission refuses it, so the patch minted
   *                                     a shot that could never render.
   *   boundaryMode: "extend-previous-clip"  refused in the WORKER, after the lane
   *                                     had frozen and promoted an input PNG.
   *   ltxPackageId: "ltx-i2v"           the deleted 2.3 package. Unvalidated
   *                                     entirely; `resolveLtxPackageId` would
   *                                     silently render the DEFAULT lane instead.
   *
   * The asymmetry is deliberate and is this project's rule: readers stay
   * generous so a producer's stored row keeps working, writers turn strict so a
   * new value cannot ask for something that does not exist. Asserting the
   * refusal, and asserting the legitimate values still pass.
   */
  const { validateShotPatch } = await import("@/lib/projects/validate");

  assert.match(String(validateShotPatch({ method: "lipsync" })), /WAN S2V|cannot be set to it/i);
  assert.match(
    String(validateShotPatch({ boundaryMode: "extend-previous-clip" })),
    /no Workflow Package yet/i,
  );
  assert.match(String(validateShotPatch({ ltxPackageId: "ltx-i2v" })), /Unknown render package/i);

  // The read path is untouched: these are the values a producer can still set.
  assert.equal(validateShotPatch({ method: "motion" }), null);
  assert.equal(validateShotPatch({ boundaryMode: "continue-from-last-frame" }), null);
  assert.equal(validateShotPatch({ boundaryMode: "hard-cut" }), null);
  assert.equal(validateShotPatch({ ltxPackageId: "ltx25-i2v" }), null);
  assert.equal(validateShotPatch({ ltxPackageId: "ltx25-ingredients" }), null);
  assert.equal(validateShotPatch({ ltxPackageId: "ltx25-i2v-two-stage" }), null);
  assert.equal(validateShotPatch({ ltxPackageId: null }), null, "clearing a pin inherits the default");
});

/* -------------------------------------------------------------------------- *
 * #76 — the storyboard importer used to drop cast entirely, and then the
 * importer stopped writing cast at all.
 * -------------------------------------------------------------------------- */

test("a panel naming an UNSOURCED character refuses the whole build", async () => {
  /*
   * A BEHAVIOURAL test, because the source-text guard above could not have
   * caught the original defect and did not.
   *
   * The original: `createShotsFromStoryboard` passed `castMemberIds` into
   * `makeShot`, which neither declared it nor set it, and the call site's
   * SPREAD hid that from excess-property checking, so cast parsed from an
   * import was built, passed, and dropped. The policy assert ran happily the
   * whole time -- it guarded the door, not what came through it.
   *
   * THAT WRITER IS NOW DELETED. A pasted storyboard becomes PANELS, which carry
   * no cast field; the names stay in the panel's prose and the planner derives
   * cast from the scene band union those names. So the property moved rather
   * than disappearing, and this asserts it where it now lives: the board
   * processor's preflight verifies EVERY planned cast member through
   * `verifiedCharacterSource` and refuses the whole build if one has no bound
   * Source Artifact.
   *
   * That refusal is the point. An id with no descriptor is the "half the write"
   * failure, where the conditioned lane refuses and the prompt weaves only the
   * NAME -- a stranger with the right name attached.
   */
  const { randomUUID } = await import("node:crypto");
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");

  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "cast-build-"));
  process.env.ZB_TEST_PROJECT_DATA_DIR = sandbox;
  process.env.ZB_TEST_INGREDIENTS_DATA_DIR = sandbox;
  process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");

  const store = await import("@/lib/projects/store");
  const characters = await import("@/lib/projects/character-store");
  const build = await import("@/lib/projects/storyboard-build-server");

  const project = await store.createProject({
    name: `Build ${randomUUID().slice(0, 8)}`,
    castPolicy: "single",
  });
  const character = await characters.createCharacter({
    name: "Nobody",
    description: "a character with no bound Source Artifact",
  });
  assert.ok(character.id, "the fixture needs a real library character");

  await store.createStoryboardBoard(project.id, "A board");
  await store.addStoryboardPanel(project.id, {
    beat: "one",
    sketchPrompt: "Nobody stands on the platform",
    sceneNumber: 1,
  });
  /* Drawn first, because a board is approved only once every panel is sketched. */
  const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");
  await drawEveryPanel(path.join(sandbox, "db.json"), project.id);
  await store.setStoryboardBoardApproval(project.id, true);

  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(
    result.outcome, "cast-unusable",
    `expected the build to refuse an unsourced cast member, got ${result.outcome}`,
  );

  const after = await store.getProject(project.id);
  assert.equal(after.shots.length, 0, "a refused build must write no shots at all");

  await fs.rm(sandbox, { recursive: true, force: true });
});
