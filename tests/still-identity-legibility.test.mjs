/**
 * THE STILL HAS TO CARRY THE CHARACTER INTO THE CLIP (2026-09-16).
 *
 * Measured on the DGX Spark: a still whose face was too small rendered a generic
 * face instead of the character, and the clip built on it animated that stranger
 * for its whole length — the face grew 69px to 127px across the take and
 * identity stayed pinned at ~0.30. Keyframes that DID hold transferred almost
 * intact: 0.560 to 0.546, and 0.490 to 0.483.
 *
 * Held here: the advisory fires at the measured-lost size, stays quiet at the
 * measured-preserved size, refuses to invent a verdict in between, says nothing
 * about a shot that casts nobody, and can never refuse anything.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { judgeStillIdentityLegibility } = await import("@/lib/projects/still-identity-legibility");
const { IDENTITY_FACE_SIZE_EVIDENCE, STRANGER_FLOOR } = await import("@/lib/studio/kernel/verdict");
const SPARK = IDENTITY_FACE_SIZE_EVIDENCE["dgx-spark"];
const RTX = IDENTITY_FACE_SIZE_EVIDENCE.rtx5090;
const IDENTITY_LOST_FACE_PIXELS = SPARK.lostAtOrBelow;
const IDENTITY_PRESERVED_FACE_PIXELS = SPARK.preservedAtOrAbove;

/** A measure shaped like the render gate's, at a chosen face height in pixels. */
const at = (faceHeightPixels, frameHeight = 1088) => ({
  faceHeightRatio: faceHeightPixels / frameHeight,
  height: frameHeight,
});

test("the full-body still that measured below the stranger floor is called out", () => {
  /* The real reading: 98px of face at 1088, identity 0.321 against her own reference. */
  const judged = judgeStillIdentityLegibility(at(98), 1, "dgx-spark");
  assert.equal(judged.level, "lost");
  assert.equal(judged.faceHeightPixels, 98);
  assert.match(judged.warning, /generic face rather than the character/);
  assert.match(judged.warning, /Frame tighter \(about 200px of face/, "it says how much tighter, in the unit that survives a geometry change");
  assert.match(judged.warning, /DGX Spark/, "and which rig measured that");
  /* It must name the consequence, because that is the part that saves a render. */
  assert.match(judged.warning, /cannot recover identity its keyframe threw away/);
  /* And it must not pretend a wide shot is a mistake. */
  assert.match(judged.warning, /still the right choice for a space/);
  assert.ok(0.321 < STRANGER_FLOOR, "the reading this threshold was drawn from was below the floor");
});

test("the mid-thigh still that held identity says nothing at all", () => {
  const judged = judgeStillIdentityLegibility(at(200), 1, "dgx-spark");
  assert.equal(judged.level, "preserved");
  assert.equal(judged.warning, null, "a shot that measured fine must be silent");
  assert.equal(judged.faceHeightPixels, 200);
  /* Tighter framings are likewise silent. */
  for (const px of [245, 260, 640]) {
    assert.equal(judgeStillIdentityLegibility(at(px), 1, "dgx-spark").warning, null, `${px}px is silent`);
  }
});

test("between the two measured sizes it reports UNMEASURED rather than inventing a verdict", () => {
  const judged = judgeStillIdentityLegibility(at(150), 1, "dgx-spark");
  assert.equal(judged.level, "unmeasured");
  assert.match(judged.warning, /between the sizes this rig has measured/);
  assert.match(judged.warning, new RegExp(`${IDENTITY_LOST_FACE_PIXELS}px`));
  assert.match(judged.warning, new RegExp(`${IDENTITY_PRESERVED_FACE_PIXELS}px`));
  /* It must not claim the character was lost — nothing measured that. */
  assert.doesNotMatch(judged.warning, /generic face/);
});

test("the boundaries belong to the measurements they came from", () => {
  assert.equal(judgeStillIdentityLegibility(at(IDENTITY_LOST_FACE_PIXELS), 1, "dgx-spark").level, "lost");
  assert.equal(judgeStillIdentityLegibility(at(IDENTITY_LOST_FACE_PIXELS + 1), 1, "dgx-spark").level, "unmeasured");
  assert.equal(judgeStillIdentityLegibility(at(IDENTITY_PRESERVED_FACE_PIXELS - 1), 1, "dgx-spark").level, "unmeasured");
  assert.equal(judgeStillIdentityLegibility(at(IDENTITY_PRESERVED_FACE_PIXELS), 1, "dgx-spark").level, "preserved");
});

test("a face is judged in PIXELS, so a geometry change cannot flip the verdict", () => {
  /*
   * The trap the studio kernel already documents: the FRACTION falls as the
   * frame grows even while the face gets bigger. A 200px face is the same face
   * whether the canvas is 544 or 1088 tall, and must read the same.
   */
  const small = judgeStillIdentityLegibility(at(200, 544), 1, "dgx-spark");
  const large = judgeStillIdentityLegibility(at(200, 1088), 1, "dgx-spark");
  assert.equal(small.level, "preserved");
  assert.equal(large.level, "preserved");
  assert.equal(small.faceHeightPixels, large.faceHeightPixels);
  /* The fractions differ by 2x and the verdict does not. */
  assert.ok(small.faceHeightRatio > large.faceHeightRatio * 1.9);
});

test("a shot that casts nobody is never lectured about framing", () => {
  const judged = judgeStillIdentityLegibility(at(40), 0, "dgx-spark");
  assert.equal(judged.level, "no-cast");
  assert.equal(judged.warning, null);
  assert.equal(judged.faceHeightPixels, null, "nothing is claimed about a face nobody asked for");
});

test("no frontal face is reported as unknown, never as a failure", () => {
  /* inspect_keyframe.py finds FRONTAL faces: a back view legitimately has none. */
  const judged = judgeStillIdentityLegibility(at(0), 1, "dgx-spark");
  assert.equal(judged.level, "no-frontal-face");
  assert.match(judged.warning, /expected for a deliberate back view/);
  assert.doesNotMatch(judged.warning, /generic face/, "a back view is not a failed shot");
});

test("nothing this returns can refuse a render", () => {
  /*
   * The contract that keeps this from becoming a blocker wearing a softer name,
   * and the specific reason it must never reach the render gate's "fail":
   * that verdict drives auto-retake with a fresh seed, and framing comes from
   * the instruction, not the seed. A retaken wide shot is another wide shot.
   */
  for (const px of [0, 40, 98, 150, 200, 900]) {
    for (const cast of [0, 1, 2]) {
      const judged = judgeStillIdentityLegibility(at(px), cast, "dgx-spark");
      assert.ok(
        !Object.hasOwn(judged, "verdict") && !Object.hasOwn(judged, "blocked"),
        "the advisory shape carries no refusal channel",
      );
      assert.ok(
        judged.warning === null || typeof judged.warning === "string",
        "a warning is words for a person, never a control signal",
      );
    }
  }
});

/**
 * AND IT HAS TO REACH THE ARTIST. A measurement nobody sees saves no renders,
 * which is the failure mode scan-module-reachability exists to catch.
 */
test("the still panel shows the advisory under the current still, and stays silent when there is nothing to say", async (t) => {
  const { componentRuntime, renderedText, renderedNodes } = await import("./component-runtime.mjs");
  const { mkProject, mkShot, ref } = await import("./helpers.mjs");

  const shot = { ...mkShot({ keyframe: ref("wide.png") }), keyframeRunId: null, castMemberIds: ["being"] };
  const project = mkProject([shot]);
  const projection = {
    project, shot, accepted: null, status: "unreviewed", reason: "Review first.", expected: "a".repeat(64),
    options: { identities: [], projectTreatment: "" },
    draft: { version: 1, composition: { source: "words", text: "A room" }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "A room" },
  };

  async function mount(legibility) {
    t.mock.method(globalThis, "fetch", async (url) => String(url).includes("/still-legibility")
      ? Response.json({ shotId: shot.id, keyframeFilename: "wide.png", castCount: 1, legibility })
      : Response.json(projection));
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-creative-editor"] });
    const { ShotCreativeEditor } = await runtime.load("@/components/shot-creative-editor");
    const draw = () => runtime.render(ShotCreativeEditor, { project, shot, onProjectUpdated() {}, onShotUpdated() {} });
    draw();
    await runtime.flushEffects();
    const tree = draw();
    return { tree, runtime };
  }

  const lost = judgeStillIdentityLegibility(at(98), 1, "dgx-spark");
  const shown = await mount(lost);
  try {
    assert.match(renderedText(shown.tree), /generic face rather than the character/, "the artist is told before they build a clip");
    assert.equal(renderedNodes(shown.tree, (n) => n.props?.["data-testid"] === "still-identity-legibility").length, 1);
  } finally {
    shown.runtime.dispose();
  }

  const quiet = await mount(judgeStillIdentityLegibility(at(260), 1, "dgx-spark"));
  try {
    assert.equal(
      renderedNodes(quiet.tree, (n) => n.props?.["data-testid"] === "still-identity-legibility").length,
      0,
      "a still that measured fine says nothing at all",
    );
  } finally {
    quiet.runtime.dispose();
  }
});

/**
 * THE CROSS-RIG TRAP — the reason these thresholds are per-profile.
 *
 * The 5090 measured 0.7181 at a 101px face (2026-08-25, flat ambient light).
 * The Spark measured 0.321 at 98px (2026-09-16, klein, a distinctive face).
 * Nearly the same size, opposite verdicts. A single global threshold fires on
 * the 5090's reading and calls a 0.718 face a stranger — confidently wrong,
 * which is the one thing an advisory may never be.
 */
test("one rig's numbers are never applied to another rig's pictures", () => {
  /* 101px: the size at which the 5090 MEASURED 0.7181. It must not be called lost there. */
  const onFiveThousandNinety = judgeStillIdentityLegibility(at(101), 1, "rtx5090");
  assert.equal(onFiveThousandNinety.level, "preserved", "the 5090 held identity at this size");
  assert.equal(onFiveThousandNinety.warning, null);

  /* The same picture judged by the Spark's evidence is a different answer, correctly. */
  const onSpark = judgeStillIdentityLegibility(at(101), 1, "dgx-spark");
  assert.equal(onSpark.level, "unmeasured", "the Spark has measured nothing at 101px");
  assert.notEqual(onFiveThousandNinety.level, onSpark.level, "the rigs disagree, and both are reported honestly");

  /* Each rig's message names where its numbers came from. */
  assert.match(judgeStillIdentityLegibility(at(60), 1, "rtx5090").warning, /5090/);
  assert.match(judgeStillIdentityLegibility(at(60), 1, "dgx-spark").warning, /DGX Spark/);
});

test("a rig that has measured nothing says nothing, rather than borrowing", () => {
  for (const profile of ["generic-nvidia", "some-future-card", null, undefined, ""]) {
    const judged = judgeStillIdentityLegibility(at(40), 1, profile);
    assert.equal(judged.level, "unmeasured-rig", `${profile} has no evidence`);
    assert.equal(judged.warning, null, "silence beats another rig's number");
    assert.equal(judged.faceHeightPixels, null);
  }
});

test("each rig's own measured readings reproduce its own recorded verdicts", () => {
  /* The exact numbers in the kernel, checked against the bands they defined. */
  for (const [profile, evidence] of Object.entries(IDENTITY_FACE_SIZE_EVIDENCE)) {
    assert.ok(evidence.lostAtOrBelow < evidence.preservedAtOrAbove, `${profile} bands are ordered`);
    assert.equal(judgeStillIdentityLegibility(at(evidence.lostAtOrBelow), 1, profile).level, "lost");
    assert.equal(judgeStillIdentityLegibility(at(evidence.preservedAtOrAbove), 1, profile).level, "preserved");
    assert.ok(evidence.provenance.length > 0, `${profile} says where its numbers came from`);
  }
  /* And the specific readings this was built from. */
  assert.equal(judgeStillIdentityLegibility(at(70), 1, "rtx5090").level, "lost", "5090: 70px scored 0.1463");
  assert.equal(judgeStillIdentityLegibility(at(98), 1, "dgx-spark").level, "lost", "Spark: 98px scored 0.321");
});
