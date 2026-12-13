import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * The LTX semantic pass records the clip's motion profile only. Until 2026-12-06 it also recorded identityProfile and
 * compositionProfile through InsightFace, which the owner removed that day (MEASURED_REFERENCE §8dz); old receipts
 * keep theirs and are read elsewhere (tests/ltx-semantic-telemetry-projection.test.mjs).
 */
const { inspectLtxReferenceSemanticMeasurements } = await import(
  "@/lib/qa/ltx-reference-measurements"
);

const MOTION = {
  frames: 121,
  fps: 24,
  seconds: 5.04,
  width: 960,
  height: 544,
  motionMean: 4.5,
  faceMotionMean: 3.25,
  perSecondMotion: [4.1, 4.9],
  deadSeconds: 0,
  maxJumps: [{ frame: 12, sec: 0.5, diff: 9.2 }],
  colorSpread: 6.2,
  colorJumpMax: 3.1,
};

test("the LTX semantic pass records one advisory motion profile and no face measurement", async () => {
  const calls = [];
  const result = await inspectLtxReferenceSemanticMeasurements(
    { clipPath: "/fixture/take.mp4" },
    {
      async inspectMotion(clipPath) {
        calls.push(`motion:${clipPath}`);
        return MOTION;
      },
    },
  );

  assert.deepEqual(calls, ["motion:/fixture/take.mp4"]);
  assert.equal(result.state, "complete");
  assert.equal(result.reason, null);
  assert.deepEqual(result.measurements.map((entry) => entry.name), ["motionProfile"]);
  const [motion] = result.measurements;
  assert.equal(motion.value.status, "complete");
  assert.equal(motion.value.centerCropMotionMean, 3.25);
  assert.equal(motion.value.motionMean, 4.5);
  assert.deepEqual(motion.value.maxJumps, MOTION.maxJumps);
  assert.match(motion.visibilityLimits.centerCropMotionMean, /not a detected-face measurement/);
  assert.equal(motion.visibilityLimits.advisory, true);
  assert.deepEqual(motion.instrument, { id: "opencv-frame-difference-profile", version: "1" });
  for (const entry of result.measurements) {
    assert.doesNotMatch(JSON.stringify(entry.instrument), /insightface/i, "no new receipt names the removed face model");
  }
});

test("a motion failure is recorded as a bounded failed observation, not thrown", async () => {
  const result = await inspectLtxReferenceSemanticMeasurements(
    { clipPath: "/fixture/take.mp4" },
    {
      async inspectMotion() {
        throw new Error(`decoder unavailable ${"x".repeat(3_000)}`);
      },
    },
  );

  assert.equal(result.state, "failed");
  assert.match(result.reason, /^motionProfile: decoder unavailable/);
  assert.equal(result.measurements.length, 1);
  assert.equal(result.measurements[0].name, "motionProfile");
  assert.equal(result.measurements[0].value.status, "failed");
  assert.equal(result.measurements[0].value.reason.length, 2_000, "receipt failures stay bounded");
  assert.equal(result.measurements[0].visibilityLimits.observation, "unavailable");
  assert.doesNotThrow(() => JSON.stringify(result));
});
