import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The order a project renders in, so each model loads once.
 *
 * Three lanes, no two of which fit on the card together. From
 * `telemetry_render_attempts` on this rig: z-image 14.5 GiB, qwen-image-edit
 * 24.2 GiB, LTX 25.5 GiB. Every transition between them is a full unload and
 * reload, and the cost is not small -- measured 2026-08-27 on a real board, a
 * z-image keyframe took 13s and the Qwen keyframe that followed it took 236s.
 */
const M = await import("@/lib/projects/render-queue-order");
import { artistDirection, artistIdentityInput } from "./artist-direction-fixture.mjs";

function shot(overrides = {}) {
  return {
    id: overrides.id ?? "s1",
    index: overrides.index ?? 1,
    label: "a shot",
    section: "",
    energy: "medium",
    prompt: "a wet platform at dawn",
    useProjectNegative: true,
    negativeOverride: "",
    seed: 1, refineSeed: 2,
    durationSeconds: 4, fps: 24, width: 1920, height: 1088,
    mode: "fast", method: "motion",
    promptEnhance: false, includeCharacter: false,
    cameraMove: "",
    referenceImage: null, status: "draft", promptId: null, output: null, error: null,
    stage: "idle", keyframe: null, clip: null, audio: null,
    audioStart: null, audioEnd: null, keyframePromptId: null,
    createdAt: "2026-08-27T00:00:00.000Z", updatedAt: "2026-08-27T00:00:00.000Z",
    stillDirection: artistDirection(overrides.castMemberIds?.length ? [artistIdentityInput] : []),
    ...overrides,
  };
}

function project(shots, overrides = {}) {
  return {
    id: "p1", name: "P", slug: "p", kind: "music-video",
    fps: 24, width: 1920, height: 1088, defaultMode: "fast",
    defaultDurationSeconds: 4, promptEnhance: false,
    castPolicy: "single",
    shots,
    createdAt: "2026-08-27T00:00:00.000Z", updatedAt: "2026-08-27T00:00:00.000Z",
    ...overrides,
  };
}

const REF = { filename: "k.png", subfolder: "s", type: "output" };

test("shots already carrying their artifact are omitted, so a rerun resumes", () => {
  const p = project([
    shot({ id: "done", index: 1, keyframe: REF, clip: REF }),
    shot({ id: "todo", index: 2 }),
  ]);
  const plan = M.planRenderQueue(p);
  assert.deepEqual(plan.map((step) => step.shot.id), ["todo"]);
});

test("a shot needing both appears TWICE, in different groups", () => {
  /*
   * That separation is the whole design: its keyframe renders with every other
   * keyframe of its lane, and its clip much later with every other clip.
   */
  const p = project([shot({ id: "a", index: 1 }), shot({ id: "b", index: 2, keyframe: REF })]);
  const plan = M.planRenderQueue(p);
  assert.deepEqual(plan.map((s) => [s.shot.id, s.lane]), [
    ["a", "keyframe-artist"],
    ["b", "clip"],
  ]);
});

test("keyframes are grouped by lane, and order is kept INSIDE each group", () => {
  /*
   * The measured case. A real 9-shot board where five shots named a character
   * and four did not ran z,z,z,Q,z,Q,Q,Q,Q in shot order -- three swaps.
   * Grouping pays one, and a producer still watches the board fill roughly in
   * the order they wrote it.
   */
  const cast = { castMemberIds: ["c1"], includeCharacter: true };
  const p = project([
    shot({ id: "s1", index: 1 }),
    shot({ id: "s2", index: 2 }),
    shot({ id: "s3", index: 3 }),
    shot({ id: "s4", index: 4, ...cast }),
    shot({ id: "s5", index: 5 }),
    shot({ id: "s6", index: 6, ...cast }),
  ], {
    castDescriptors: {
      c1: {
        name: "Zero", description: "a man",
        image: REF,
        sourceArtifact: { ref: REF, sha256: "a".repeat(64), byteLength: 10, mediaType: "image/png" },
      },
    },
  });

  const plan = M.planRenderQueue(p);
  assert.deepEqual(plan.map(step=>step.shot.id),["s1","s2","s3","s5","s4","s6"]);
  assert.equal(M.renderQueueLaneAlternations(plan),2,"text and image input engines are grouped separately");
});

test("the alternation count is what grouping actually buys", () => {
  const grouped = [
    { lane: "keyframe-plain" }, { lane: "keyframe-plain" },
    { lane: "keyframe-conditioned" }, { lane: "keyframe-conditioned" },
    { lane: "clip" }, { lane: "clip" },
  ];
  const interleaved = [
    { lane: "keyframe-plain" }, { lane: "keyframe-conditioned" },
    { lane: "keyframe-plain" }, { lane: "keyframe-conditioned" },
    { lane: "clip" }, { lane: "clip" },
  ];
  assert.equal(M.renderQueueLaneAlternations(grouped), 3, "one load per lane");
  assert.equal(M.renderQueueLaneAlternations(interleaved), 5);
  assert.ok(
    M.renderQueueLaneAlternations(grouped) < M.renderQueueLaneAlternations(interleaved),
    "grouping must never cost MORE alternations than shot order",
  );
});

test("a shot no keyframe lane will take is kept, and placed last", () => {
  /*
   * Kept rather than dropped so the queue can admit it and surface the
   * refusal's own words. Dropping it would make a shot that cannot render
   * indistinguishable from one already done.
   */
  const p = project([
    shot({ id: "ok", index: 1 }),
    shot({ id: "broken", index: 2, stillDirection: null, castMemberIds: ["missing"], includeCharacter: true }),
  ]);
  const plan = M.planRenderQueue(p);
  assert.equal(plan.length, 2, "the unroutable shot is still planned");
  assert.equal(plan[plan.length - 1].shot.id, "broken");
  assert.equal(
    plan[plan.length - 1].lane, "unroutable",
    "it must not be filed as plain: that misreports the reason AND the swap count",
  );
});

test("an empty project plans nothing", () => {
  assert.deepEqual(M.planRenderQueue(project([])), []);
});

test("an unroutable step loads no model, so it is not an alternation", () => {
  /*
   * It is refused at admission. Counting it would inflate the very number this
   * function exists to compare, and would make a board full of misconfigured
   * shots look like a model-thrashing problem instead of a configuration one.
   */
  assert.equal(
    M.renderQueueLaneAlternations([
      { lane: "keyframe-plain" },
      { lane: "unroutable" },
      { lane: "keyframe-plain" },
    ]),
    1,
    "one lane, one run, whatever sits between",
  );
  assert.equal(M.renderQueueLaneAlternations([{ lane: "unroutable" }]), 0);
});
