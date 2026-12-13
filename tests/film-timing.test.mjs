import { test } from "node:test";
import assert from "node:assert/strict";
import { filmSecondsToFrames, partitionFilmFrames, validateFilmFramePartition, filmFrameBoundaries } from "@/lib/projects/planning/film-timing";

test("decimal seconds round exactly once to frames, nearest with half-frame ties upward", () => {
  const exact = filmSecondsToFrames("01.2500", 24);
  assert.equal(exact.durationFrames, 30);
  assert.equal(exact.decimalSeconds, "01.2500");
  assert.equal(exact.roundingDeltaFrames.numerator, "0");
  assert.equal(filmSecondsToFrames("1.02", 25).durationFrames, 26);
  assert.deepEqual(filmSecondsToFrames("1.02", 25).roundingDeltaFrames, { numerator: "50", denominator: "100" });
  assert.equal(filmSecondsToFrames("1.019999999999999999999999999999", 25).durationFrames, 25);
  assert.equal(filmSecondsToFrames("1.020000000000000000000000000001", 25).durationFrames, 26);
  assert.equal(filmSecondsToFrames("0.05", 30).durationFrames, 2);
  assert.equal(filmSecondsToFrames("0.1", 30).durationFrames, 3);
});

test("missing, zero, ranges, exponents, unsafe values and unsupported clocks never become made-up frames", () => {
  for (const value of [undefined, null, 1.2, "", " 1", "1 ", "1-2", "1e2", "-1", ".5", "1.", "0", "0.00", "0.0001", "9".repeat(65), "9007199254740992"]) {
    assert.throws(() => filmSecondsToFrames(value, 25));
  }
  for (const fps of [0, 61, 29.97, NaN, Infinity]) assert.throws(() => filmSecondsToFrames("1", fps), /FPS/);
});

test("bounded balanced partition preserves exact sum; remainder goes to earliest slots", () => {
  const input = { durationFrames: 253, shotCount: 3, minFrames: 25, maxFrames: 200 };
  const result = partitionFilmFrames(input);
  assert.deepEqual(result, { ok: true, frames: [85, 84, 84] });
  assert.equal(result.frames.reduce((sum, frames) => sum + frames, 0), 253);
  assert.deepEqual(partitionFilmFrames({ durationFrames: 75, shotCount: 3, minFrames: 25, maxFrames: 25 }), { ok: true, frames: [25, 25, 25] });
  for (const durationFrames of [74, 601]) assert.equal(partitionFilmFrames({ ...input, durationFrames }).ok, false);
  assert.throws(() => partitionFilmFrames({ ...input, shotCount: 0 }), /shotCount/);
  assert.throws(() => partitionFilmFrames({ ...input, shotCount: 65 }), /shotCount/);
  assert.throws(() => partitionFilmFrames({ ...input, minFrames: 0 }), /minimum/);
  assert.throws(() => partitionFilmFrames({ ...input, maxFrames: 24 }), /maximum/);
});

test("artist frame partition is validated without flattening its pacing and accumulates integer boundaries", () => {
  const input = { durationFrames: 253, shotCount: 3, minFrames: 25, maxFrames: 200 };
  const authored = [25, 128, 100];
  const kept = validateFilmFramePartition(input, authored);
  assert.deepEqual(kept, authored);
  authored[0] = 26;
  assert.deepEqual(kept, [25, 128, 100]);
  const boundaries = filmFrameBoundaries(kept, 25, 10);
  assert.deepEqual(boundaries.map(({ startFrame, endFrame }) => [startFrame, endFrame]), [[10, 35], [35, 163], [163, 263]]);
  assert.equal(boundaries[1].seconds, 128 / 25, "5.12s is not quarter-second rounded");
  assert.equal(filmFrameBoundaries([31, 32], 30).at(-1).endFrame, 63);
  assert.throws(() => validateFilmFramePartition(input, [25, 127, 100]), /sum exactly/);
  assert.throws(() => validateFilmFramePartition(input, [24, 129, 100]), /range/);
  assert.throws(() => validateFilmFramePartition(input, [25, 228]), /shot count/);
  assert.throws(() => filmFrameBoundaries([1], 25, Number.MAX_SAFE_INTEGER), /safe integer/);
  assert.throws(() => filmFrameBoundaries([0], 25), /range/);
});

test("safe-integer limits are checked with integer arithmetic, including multiplied partition bounds", () => {
  const total = Number.MAX_SAFE_INTEGER;
  const result = partitionFilmFrames({ durationFrames: total, shotCount: 2, minFrames: 1, maxFrames: total });
  assert.equal(result.ok, true);
  assert.equal(BigInt(result.frames[0]) + BigInt(result.frames[1]), BigInt(total));
  assert.equal(filmSecondsToFrames(String(total), 1).durationFrames, total);
  assert.throws(() => filmSecondsToFrames(String(total), 60), /safe integer/);
});


test("sparse frame sequences cannot masquerade as a positive hold or disappear from prefix sums", () => {
  const sparse = [1, ,];
  assert.equal(sparse.length, 2);
  assert.throws(() => validateFilmFramePartition({ durationFrames: 1, shotCount: 2, minFrames: 1, maxFrames: 10 }, sparse), /range/);
  assert.throws(() => filmFrameBoundaries(sparse, 25), /range/);
});
