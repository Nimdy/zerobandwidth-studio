/*
 * The world-shelf test went with `lib/studio/world/read-world-server.ts` on
 * 2026-08-25: /studio/world duplicated /canvas, which already loads characters,
 * items and locations, so the shelf was a second door onto the same libraries.
 */
/*
 * The four `readStructure` tests were removed with `lib/studio/kernel/structure.ts`
 * on 2026-08-25. That module derived scene objects from `shot.sceneNumber` for
 * the Studio Pieces board; the board and the Studio hub were deleted as
 * duplicates of /projects, which left it reachable by nothing. Classifying it as
 * TEST-ONLY would have been exactly the registry entry the reachability guard
 * exists to refuse. The reasoning survives in git history if the long-form scene
 * surface is ever built.
 */
/**
 * The studio kernel — the contracts every rebuilt surface reads.
 *
 * These test the JUDGEMENT, not the plumbing. The controls asserted below are
 * measured facts about this rig, and every one of them has been misread at least
 * once on this branch, which is why they are pinned here rather than left as
 * prose in a comment.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  castIdentityCapability,
  defaultMotionCapability,
  studioCapability,
} from "@/lib/studio/kernel/capability";
import {
  JUDGEABLE_FACE_FRACTION,
  SAME_SEED_CONTROL,
  STRANGER_FLOOR,
  isRealChange,
  readTake,
} from "@/lib/studio/kernel/verdict";
import { RESOURCE_KINDS, castableKinds, resourceKind } from "@/lib/studio/kernel/resource";
import { readContinuity } from "@/lib/studio/kernel/continuity";

test("capability describes outcomes, never package ids", () => {
  const { motion } = studioCapability();
  assert.ok(motion.length >= 2);
  for (const m of motion) {
    // The whole point of the contract: a producer chooses what they want to
    // happen. "ltx25-ingredients" is an implementation detail that belongs in the
    // proof drawer, not in a dropdown a person has to decode.
    assert.doesNotMatch(m.outcome, /ltx|i2v|ingredients|package|two-stage/i, m.id);
    assert.ok(m.useWhen.length > 10, `${m.id} must say when to reach for it`);
  }
  assert.equal(defaultMotionCapability().isDefault, true);
  assert.equal(castIdentityCapability()?.carriesCastIdentity, true);
});

test("the Studio offers only lanes the machine can actually honour", async () => {
  /*
   * REGRESSION, 2026-08-23. `studioCapability` mapped every MOTION declaration,
   * so /studio advertised `ltx25-i2v-two-stage` after it was de-offered. That
   * lane needs /64 on BOTH axes and `ltxClipDims` rounds onto /32, producing
   * 960x544, 544x960 and 736x736 -- none of which qualify -- so picking it
   * reached a 409 at admission for every geometry this app can produce. The card
   * selling it also quoted a "23-26% faster" figure that ltx-package-selection
   * itself labels unevidenced.
   *
   * The tell was inside the same returned object: `geometry` already filtered
   * through LTX_OFFERED_RENDER_BUDGET_IDS while `motion` did not. Half the
   * projection honoured the offered set.
   *
   * app/studio/page.tsx promises "nothing can offer you a choice the machine
   * cannot honour". This is that promise, asserted.
   */
  const { LTX_OFFERED_PACKAGE_IDS, LTX_PACKAGE_IDS } = await import(
    "@/lib/comfy/ltx-package-selection"
  );
  const { motion } = studioCapability();
  const offered = new Set(LTX_OFFERED_PACKAGE_IDS);

  for (const m of motion) {
    assert.ok(
      offered.has(m.id),
      `${m.id} is registered but NOT offered -- the Studio must not sell it`,
    );
  }
  /*
   * The vacuity guard that stood here said: "this test is vacuous unless some id
   * is registered-but-not-offered; if that stops being true, keep the assertion
   * and delete this line." That stopped being true on 2026-08-24 when
   * ltx25-i2v-two-stage was re-offered against the upscaled-2x budget, so the
   * line is deleted exactly as instructed and the assertions it guarded stay.
   *
   * The property above is still the real one: nothing in `motion` may be
   * unoffered. It is simply no longer possible to satisfy it by accident.
   */
  assert.equal(
    motion.length,
    LTX_OFFERED_PACKAGE_IDS.length,
    "every offered lane must be presented, or the Studio hides a real choice",
  );
});

test("a paused capability is reported with the condition that returns it", () => {
  const { paused } = studioCapability();
  // Hiding a paused capability reads as "this tool cannot do it", which is a
  // different and worse claim than "not yet, and here is what it needs".
  for (const p of paused) {
    assert.ok(p.returnsWhen.length > 10, `${p.id} must say what would bring it back`);
    assert.ok(p.reason.length > 10, `${p.id} must say why it is off`);
  }
});

test("Studio withdraws the retired reference-only experiment while preserving ordinary motion choices", () => {
  const id = "ltx25-ingredients-reference-only";
  assert.equal(studioCapability().motion.some(choice => choice.id === id), false);
  assert.equal(studioCapability({ [id]: 2 }).motion.some(choice => choice.id === id), false, "historical Runs cannot re-offer a retired method");
  assert.equal(defaultMotionCapability().id, "ltx25-i2v-two-stage");
  assert.ok(studioCapability().motion.some(choice => choice.id === "ltx25-msr-i2v"));
  assert.ok(studioCapability().motion.some(choice => choice.id === "ltx25-ingredients"));
});

test("take limits never advertise more than has been measured", () => {
  const { take } = studioCapability();
  assert.ok(take.measuredSafeSeconds >= 10, "ten-second takes are routine on this rig");
  assert.ok(take.maxSeconds >= take.measuredSafeSeconds);
  assert.ok(take.unmeasuredAboveSeconds <= take.maxSeconds);
});

test("a tiny face is unjudgeable, not a low score", () => {
  // The error this prevents has cost days: a 0.115 that read as a stranger was a
  // 43-pixel face of the right person. Composition is read FIRST.
  const wide = readTake({ medianFaceHeightFrac: 0.044, identityAnchorLast: -0.011, motionMean: 2.7 });
  assert.equal(wide.level, "unjudgeable");
  const identity = wide.lines.find((l) => l.label === "Identity");
  assert.equal(identity?.level, "unjudgeable");
  assert.equal(identity?.reading, null, "an unjudgeable take must not report a number");
});

test("identity is judged against both measured controls", () => {
  const base = { medianFaceHeightFrac: 0.45, motionMean: 2.7 };
  assert.equal(readTake({ ...base, identityAnchorLast: 0.218 }).level, "bad");
  assert.equal(readTake({ ...base, identityAnchorLast: STRANGER_FLOOR }).level, "bad");
  assert.equal(readTake({ ...base, identityAnchorLast: 0.42 }).level, "watch");
  assert.equal(readTake({ ...base, identityAnchorLast: 0.524 }).level, "good");
  assert.ok(STRANGER_FLOOR < SAME_SEED_CONTROL);
  assert.ok(JUDGEABLE_FACE_FRACTION > 0 && JUDGEABLE_FACE_FRACTION < 1);
});

test("within-take decay under the noise band is not a change", () => {
  // A good ten-second take decays 0.831 -> 0.486 within itself. Tail deltas
  // smaller than the band have been read as regressions more than once.
  assert.equal(isRealChange(0.581, 0.560), false);
  assert.equal(isRealChange(0.581, 0.083), true);
});

test("every resource kind owns the same four verbs, and gaps stay visible", () => {
  for (const kind of RESOURCE_KINDS) {
    for (const verb of ["describe", "generate", "review", "adopt"]) {
      assert.ok(kind.support[verb], `${kind.id} must state support for ${verb}`);
    }
    // A gap is data, not an omitted button — that is what keeps the remaining
    // work legible instead of letting three shapes persist behind one tab bar.
    for (const gap of kind.gaps) {
      assert.notEqual(kind.support[gap.verb], "receipted");
      assert.ok(gap.note.length > 10);
    }
  }
  /*
   * ONLY A PERSON IS CASTABLE, since #57 (2026-08-19) and corrected on the
   * shelf 2026-08-25.
   *
   * Things became castable on 2026-08-18, once the keyframe policy gained the
   * sheet relaxation cast and authority already had. #57 then deleted
   * `Shot.locationId`, `Shot.designAssetIds`, `Project.itemIds` and every
   * reader, and the sheet stopped carrying item or location panels
   * (`frozenSheetPrompt` passes `items: []` and no location) -- so there is
   * nothing left to attach. The flags stayed true for six days and were
   * suppressing the "not castable" badge both /studio surfaces already render.
   *
   * A place and a prop are PROMPT WORDS. Their libraries still generate
   * reference images and that is what they are for: something to look at while
   * writing the words, and to keep a room recognisable by eye.
   */
  assert.equal(resourceKind("thing").castableOntoShot, false);
  assert.equal(resourceKind("place").castableOntoShot, false);
  assert.equal(resourceKind("person").castableOntoShot, true);
  assert.deepEqual(castableKinds().map((k) => k.id), ["person"]);
});

test("continuity excludes unjudgeable shots instead of counting them as drift", () => {
  const readings = [
    { shotId: "a", label: "S1", order: 1, castMemberId: "c", identityAnchorLast: 0.62, medianFaceHeightFrac: 0.45 },
    // A wide establishing shot. Counting its tiny-face score would manufacture
    // drift out of a framing choice.
    { shotId: "b", label: "S2", order: 2, castMemberId: "c", identityAnchorLast: -0.01, medianFaceHeightFrac: 0.04 },
    { shotId: "c3", label: "S3", order: 3, castMemberId: "c", identityAnchorLast: 0.60, medianFaceHeightFrac: 0.40 },
  ];
  const report = readContinuity(readings, "c");
  assert.equal(report.judgeableCount, 2);
  assert.equal(report.excludedCount, 1);
  assert.equal(report.findings.filter((f) => f.kind === "identity-drift").length, 0);
  assert.equal(report.summary, "Holds across the piece");
});

test("continuity names a stranger and a real drift", () => {
  const stranger = readContinuity([
    { shotId: "a", label: "S1", order: 1, castMemberId: "c", identityAnchorLast: 0.62, medianFaceHeightFrac: 0.45 },
    { shotId: "b", label: "S2", order: 2, castMemberId: "c", identityAnchorLast: 0.218, medianFaceHeightFrac: 0.50 },
  ], "c");
  assert.equal(stranger.findings.some((f) => f.kind === "stranger-in-sequence"), true);
  assert.match(stranger.summary, /not consistent/);

  const drifting = readContinuity([
    { shotId: "a", label: "S1", order: 1, castMemberId: "c", identityAnchorLast: 0.83, medianFaceHeightFrac: 0.45 },
    { shotId: "b", label: "S9", order: 9, castMemberId: "c", identityAnchorLast: 0.49, medianFaceHeightFrac: 0.45 },
  ], "c");
  const drift = drifting.findings.find((f) => f.kind === "identity-drift");
  assert.ok(drift, "a 0.34 fall across a piece is real drift, not noise");
  assert.deepEqual([...drift.shotIds], ["a", "b"]);
});

test("the front door offers no choice that has one answer", async () => {
  const {
    FRAME_CHOICES, LENGTH_BOUNDS, PIECE_KINDS, toCreateProjectInput, validatePiece,
  } = await import("@/lib/studio/kernel/piece");

  // Every remaining choice must genuinely change the work. The old wizard asked
  // for four things and two of them had one real answer — a resolution picker
  // with a single option and a quality ladder no live lane reads.
  //
  // THE RULE, NOT THE COUNT. This asserted `FRAME_CHOICES.length >= 3` and so
  // asserted a number, which then collided with the product decision to render
  // 16:9 only. The principle it was written for is the opposite of a minimum:
  // an axis is offered as a CHOICE only when it has more than one answer, and
  // stated as a fact otherwise. `new-piece.tsx` hides the picker at length 1
  // for exactly this reason, so the rule now reads as: whatever is offered must
  // be a real choice.
  assert.ok(FRAME_CHOICES.length >= 1, "there must be a frame to render at");
  if (FRAME_CHOICES.length === 1) {
    const source = readFileSync(
      new URL("../components/studio/new-piece.tsx", import.meta.url), "utf8",
    );
    assert.match(
      source, /FRAME_CHOICES\.length > 1 \?/,
      "with one frame the wizard must state it rather than ask",
    );
  }
  assert.ok(PIECE_KINDS.length >= 2, "what you are making is a real choice");
  const ids = new Set(FRAME_CHOICES.map((f) => f.id));
  assert.equal(ids.size, FRAME_CHOICES.length, "two frames must not resolve the same");

  // A deferred kind must say WHY, rather than being silently offered or hidden.
  for (const k of PIECE_KINDS) {
    if (k.deferred) assert.ok(k.deferred.reason.length > 20, `${k.id} must explain the deferral`);
    assert.ok(k.suggestedSeconds >= LENGTH_BOUNDS.minSeconds);
    assert.ok(k.suggestedSeconds <= LENGTH_BOUNDS.maxSeconds);
  }
});

test("runtime is reported in shots, because seconds do not convey cost", async () => {
  const { LENGTH_BOUNDS } = await import("@/lib/studio/kernel/piece");
  const LENGTH_BOUNDS_shots = (n) => LENGTH_BOUNDS.shotsFor(n);
  // Three minutes reads as short until it reads as eighteen shots to write,
  // cast, key and render. Ten seconds is the measured routine take here.
  assert.equal(LENGTH_BOUNDS_shots(180), 18);
  assert.equal(LENGTH_BOUNDS_shots(600), 60);
  assert.equal(LENGTH_BOUNDS_shots(5), 1, "never zero shots");
});

test("the draft becomes exactly what the projects API accepts", async () => {
  const { toCreateProjectInput, validatePiece } = await import("@/lib/studio/kernel/piece");
  const draft = {
    name: "  The Long Way Down  ",
    kindId: "film",
    aspect: "16:9",
    targetSeconds: 180,
    filmLook: "Sodium streetlight against a cold ambient",
    mood: "",
    brief: "A night piece in a server room.",
  };
  assert.deepEqual([...validatePiece(draft)], []);
  const input = toCreateProjectInput(draft);
  assert.equal(input.name, "The Long Way Down", "the name is trimmed, never rewritten");
  // A film is a "visual" project underneath. The store has carried that enum
  // since the music-video era and changing it is a migration, not a front door —
  // but the producer is never shown our schema word.
  assert.equal(input.kind, "visual");
  assert.equal(input.aspect, "16:9");
  assert.equal(input.targetDurationSeconds, 180);
  /*
   * THE GRADE, NOT THE INERT NOTE. This used to assert `colorWorld` -- a field
   * that reaches no live lane and is hashed as evidence only, so a producer's
   * real palette was collected into nothing while `filmLook`, which grades
   * every keyframe, kept the catalog's default. The wizard's colour box now
   * writes the field that composes.
   */
  assert.equal(input.filmLook, "Sodium streetlight against a cold ambient");
  assert.equal("colorWorld" in input, false, "the inert palette field is no longer sent");
  assert.equal(input.mood, undefined, "an empty note is omitted, not sent as an empty string");
  /* The producer's own sentence, kept verbatim: the board generator seeds its
   * concept from it. */
  assert.equal(input.brief, "A night piece in a server room.");
  // Nothing inert may be sent: these are the fields the audit found unread by
  // every live lane, and sending them would re-create the lie the rebuild removed.
  for (const dead of ["renderQuality", "ltxRenderBudgetId", "defaultMode", "promptEnhance"]) {
    assert.equal(dead in input, false, `${dead} is inert and must not be sent`);
  }
});

test("the front door refuses only what the store refuses", async () => {
  const { validatePiece, LENGTH_BOUNDS } = await import("@/lib/studio/kernel/piece");
  const base = { name: "X", kindId: "film", aspect: "16:9", targetSeconds: 180, filmLook: "", mood: "", brief: "" };
  assert.equal(validatePiece({ ...base, name: "   " }).length, 1, "a blank name is refused");
  assert.equal(validatePiece({ ...base, targetSeconds: LENGTH_BOUNDS.maxSeconds + 1 }).length, 1);
  assert.equal(validatePiece({ ...base, targetSeconds: LENGTH_BOUNDS.maxSeconds }).length, 0);
  for (const p of validatePiece({ ...base, name: "" })) {
    assert.doesNotMatch(p.message, /field|invalid|required/i, "say it in the producer's words");
  }
});



/*
 * "a scene disagreeing with itself about where it is says so" was deleted with
 * #57 (2026-08-24), along with `locationSplit` and `StructureShot.locationId`.
 *
 * It checked a genuinely useful thing -- two locations inside one scene, "the
 * kind of thing nobody notices at forty shots" -- but the signal was derived
 * from id attachment, and there are no ids to disagree now. A place is prompt
 * words, and comparing free text across shots would be a different feature with
 * a different failure mode, not this one restored.
 */





test("a store asked for isolation refuses to write real data instead", async () => {
  /*
   * THE INCIDENT, 2026-08-18. A throwaway `node -e` probe set
   * ZB_TEST_PROJECT_DATA_DIR to a temp dir, created a character and adopted a
   * fake image ref. The redirect never took — the condition also requires
   * NODE_TEST_CONTEXT, which `node --test` sets and `node -e` does not — so it
   * wrote into the real data/characters.json, and the producer opened the Studio
   * to a character called "Bind" with a READY tile, a broken image and a run id
   * of aaaaaaaa-bbbb-….
   *
   * The two-variable condition is correct and stays: one stray environment
   * variable must never be able to relocate a real install's data. What was wrong
   * is that a VISIBLE request for isolation fell through in silence.
   */
  const { resolveStoreDataDir } = await import("@/lib/projects/store-data-dir");

  const previous = process.env.ZB_TEST_PROJECT_DATA_DIR;
  try {
    delete process.env.ZB_TEST_PROJECT_DATA_DIR;
    assert.match(resolveStoreDataDir(), /data$/, "no request means the real directory");

    process.env.ZB_TEST_PROJECT_DATA_DIR = "/tmp/some-isolated-dir";
    // Under `node --test` NODE_TEST_CONTEXT is set, so the redirect takes.
    assert.equal(resolveStoreDataDir(), "/tmp/some-isolated-dir");

    // And without it — a plain script — asking and not getting must be loud.
    const context = process.env.NODE_TEST_CONTEXT;
    try {
      delete process.env.NODE_TEST_CONTEXT;
      assert.throws(
        () => resolveStoreDataDir(),
        /NODE_TEST_CONTEXT is not/,
        "a script that asks for isolation must never silently get production",
      );
    } finally {
      if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
    }
  } finally {
    if (previous === undefined) delete process.env.ZB_TEST_PROJECT_DATA_DIR;
    else process.env.ZB_TEST_PROJECT_DATA_DIR = previous;
  }
});

/**
 * A DEFAULT IS NOT A DECISION, AND THE DRAFT CANNOT TELL YOU WHICH IT IS.
 *
 * A producer typed a name into Basic, pressed Create, and got a project whose
 * kind, cast policy and look were all silent defaults nobody had looked at --
 * because `validatePiece` refuses only what the STORE refuses, which is the
 * name and the runtime range.
 *
 * Every one of those fields has a default indistinguishable from a choice by
 * its value alone: `film`, `single`, and a look of "" meaning
 * decide-in-the-board are all legitimate answers AND all the untouched initial
 * state. So the gate reads which fields somebody actually SETTLED, not what the
 * draft happens to hold.
 */
test("a piece cannot be created on decisions nobody made", async () => {
  const { outstandingSetupDecisions, SETUP_DECISIONS } = await import("@/lib/studio/kernel/piece");
  const untouched = {
    name: "", kindId: "film", aspect: "16:9", targetSeconds: 180,
    castPolicy: "single", styleCatalogId: "", filmLook: "", mood: "", brief: "",
  };

  const nothing = outstandingSetupDecisions(untouched, new Set());
  assert.deepEqual(
    nothing.map((entry) => entry.field),
    ["name", "kindId", "castPolicy", "styleCatalogId"],
    "an untouched draft owes every decision, not just the name",
  );

  /* The exact failure: a name and nothing else must NOT be enough. */
  const named = outstandingSetupDecisions({ ...untouched, name: "The Cold Aisle" }, new Set());
  assert.equal(named.length, 3, "a name alone leaves three decisions outstanding");
  assert.equal(named.some((entry) => entry.field === "name"), false, "and the name is settled by typing it");

  /* Settled means chosen, whatever the value. Deferring the look counts. */
  const complete = outstandingSetupDecisions(
    { ...untouched, name: "The Cold Aisle" },
    new Set(["kindId", "castPolicy", "styleCatalogId"]),
  );
  assert.deepEqual(complete, [], "an explicitly deferred look is a decision, not an absence");

  /* Runtime is deliberately not a gate: it has a visible per-kind default. */
  assert.equal(
    SETUP_DECISIONS.some((entry) => entry.field === "targetSeconds"), false,
    "runtime must not block; it is visible on the slider and free to change later",
  );
});

test("the grade the producer writes is the one that renders", async () => {
  /*
   * The wizard's colour box wrote `project.colorWorld`, which reaches NO live
   * lane. Measured in the live store: a producer's real palette sat there while
   * `filmLook` -- which grades every keyframe, and every sketch on a colour
   * board -- held the catalog default "the grade is decided later."
   */
  const { toCreateProjectInput } = await import("@/lib/studio/kernel/piece");
  const sent = toCreateProjectInput({
    name: "P", kindId: "film", aspect: "16:9", targetSeconds: 180,
    castPolicy: "single", styleCatalogId: "signal-noir",
    filmLook: "  Hard sodium against a cold ambient  ", mood: "", brief: "",
  });
  assert.equal(sent.filmLook, "Hard sodium against a cold ambient");
  assert.equal("colorWorld" in sent, false, "nothing is routed into the inert field any more");

  /* Empty means "keep the look's own wording", not "blank the grade". */
  const untouched = toCreateProjectInput({
    name: "P", kindId: "film", aspect: "16:9", targetSeconds: 180,
    castPolicy: "single", styleCatalogId: "signal-noir", filmLook: "   ", mood: "", brief: "",
  });
  assert.equal(untouched.filmLook, undefined);
});

/**
 * THE CAPABILITY SHEET AND THE RESOLVER MUST NAME THE SAME DEFAULT LANE.
 *
 * They did not. `resolveLtxPackageId` ends `return LTX_TWO_STAGE_PACKAGE_ID`,
 * so an unpinned Shot has resolved to two-stage since the budget ladder moved
 * -- while `capability.ts` went on declaring the single-stage lane
 * `isDefault: true`. Two copies of one rule, and the copy a PRODUCER reads was
 * the wrong one. It is also what a Director grounding on the capability sheet
 * would have told them.
 *
 * Asserted as a BEHAVIOUR, not a source scan: the two functions are called and
 * their answers compared, because a source check passes against a copy that
 * merely looks similar (AGENTS.md 8a).
 */
test("the default motion lane the UI shows is the one an unpinned shot resolves to", async () => {
  const { defaultMotionCapability } = await import("@/lib/studio/kernel/capability");
  const { resolveLtxPackageId } = await import("@/lib/comfy/ltx-package-selection");

  const shown = defaultMotionCapability();
  const resolved = resolveLtxPackageId({});
  assert.ok(shown, "the sheet must declare exactly one default");
  assert.equal(
    shown.id, resolved,
    `the picker calls "${shown.id}" the default while an unpinned shot renders on `
    + `"${resolved}". A producer reads the first and gets the second.`,
  );
});

test("exactly one motion lane is the default, and every lane says what it costs", async () => {
  const { studioCapability } = await import("@/lib/studio/kernel/capability");
  const lanes = studioCapability().motion;
  assert.equal(
    lanes.filter((lane) => lane.isDefault).length, 1,
    "two defaults is the same failure as none: nothing tells a producer what happens if they choose nothing",
  );
  for (const lane of lanes) {
    /*
     * A lane that is not the default must say why you would pick it over the
     * one that is. The single-stage entry had `tradeoff: null` while being
     * smaller and softer, so its only cost was invisible.
     */
    if (!lane.isDefault) {
      assert.ok(
        lane.tradeoff && lane.tradeoff.trim().length > 0,
        `${lane.id} offers an alternative to the default and names no trade`,
      );
    }
  }
});

test("a Film or Visual piece estimates its shots from the Director's own take band, so Start a piece says what the planner will make", async () => {
  const { pieceShotsFor, FILM_TYPICAL_TAKE_SECONDS, LENGTH_BOUNDS } = await import("@/lib/studio/kernel/piece");
  const { filmAnglesFilmInput } = await import("@/lib/projects/planning/stages/film-design");
  const { typical: [low, high] } = filmAnglesFilmInput(180).shotSeconds;
  assert.ok(FILM_TYPICAL_TAKE_SECONDS >= low && FILM_TYPICAL_TAKE_SECONDS <= high, "the estimate's take sits inside the band the locations plan sizes from");
  assert.equal(pieceShotsFor("film", 180), 36, "take 2's three minutes planned as 36 shots of five seconds");
  assert.equal(pieceShotsFor("visual", 60), 12);
  assert.equal(pieceShotsFor("music-video", 120), LENGTH_BOUNDS.shotsFor(120), "a music video is not planned by the film stages");
  assert.equal(pieceShotsFor("film", 2), 1, "never zero shots");
});
