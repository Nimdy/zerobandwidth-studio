/**
 * THE SOUNDTRACK'S ARITHMETIC (lib/film/soundtrack-model.ts): where a clip
 * plays in the film, how far each cut is from its beat, and a verdict line
 * written by the data.
 *
 * Held here:
 *   1. a clip is placed by the EXPORT'S OWN stretch rule, and the tolerance is
 *      the one lib/comfy/ffmpeg.ts applies (read from its source, so a change
 *      there fails here rather than drifting silently);
 *   2. a cut is measured where the export tiles it (its planned start rounded
 *      to its frame), the first shot's start is not a cut, and a cut one frame
 *      off its beat reads one frame;
 *   3. the verdict says what the numbers say: counts and chance come from the
 *      needles, "not measured yet" when there are none, and a broken null (the
 *      control landing beyond chance far more than chance allows) says so and
 *      says not to read the film's needles.
 *
 * Break-tested 2026-09-27, each made and reverted by hand:
 *   - STITCH_STRETCH_TOLERANCE_SECONDS at 0.2 fails test 1 (against the
 *     export's source) and the 9.04 s bridge in a 9.375 s slot still stretches;
 *   - `filmCutOffsets` measuring the unrounded start fails test 2;
 *   - `controlTooOften` always false fails test 3.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const {
  STITCH_STRETCH_TOLERANCE_SECONDS,
  controlTooOften,
  filmCutOffsets,
  filmPlacement,
  filmSoundtrackKind,
  filmVerdictLines,
  isFilmNeedle,
} = await import("@/lib/film/soundtrack-model");

test("a clip plays where the export puts it: retimed past the export's own tolerance, held or trimmed within it", () => {
  const source = readFileSync("lib/comfy/ffmpeg.ts", "utf8");
  assert.ok(
    source.includes(`Math.abs(expected - native) > ${STITCH_STRETCH_TOLERANCE_SECONDS}`),
    "the stretch tolerance is the one stitchProject applies",
  );
  /* The film's own case: bridge 3d7c1af0 rendered 217 frames (9.0417 s) for a 9.375 s slot. */
  const bridge = filmPlacement(9.375, 217 / 24);
  assert.equal(bridge.stretched, true);
  assert.ok(Math.abs(bridge.ratio - 9.375 / (217 / 24)) < 1e-12);
  assert.equal(bridge.heldSeconds, null);
  const exact = filmPlacement(49 / 24, 49 / 24);
  assert.deepEqual(exact, { ratio: 1, stretched: false, heldSeconds: 0, trimmedSeconds: 0 });
  const short = filmPlacement(2.0689, 49 / 24);
  assert.equal(short.stretched, false, "0.027 s short is under the tolerance: held on its last frame");
  assert.ok(Math.abs(short.heldSeconds - (2.0689 - 49 / 24)) < 1e-12);
  const long = filmPlacement(4, 97 / 24);
  assert.equal(long.stretched, false);
  assert.ok(long.trimmedSeconds > 0.04 && long.trimmedSeconds < 0.042);
});

test("each cut is measured where the export tiles it, the first start is not a cut, and one frame off reads one frame", () => {
  const beats = [0, 0.5, 1, 1.5, 2, 2.5, 3];
  const offsets = filmCutOffsets([
    { shotId: "a", start: 0 },
    { shotId: "b", start: 1 },
    { shotId: "c", start: 2 + 1 / 24 },
    { shotId: "d", start: 2.5 + 0.004 },
  ], beats, 24);
  assert.equal(offsets.cuts, 3);
  assert.deepEqual(offsets.perCut.map((cut) => cut.shotId), ["b", "c", "d"]);
  assert.equal(offsets.perCut[0].offsetMs, 0);
  assert.ok(Math.abs(offsets.perCut[1].offsetMs - 1000 / 24) < 1e-9, "one frame late is 41.7 ms");
  assert.equal(offsets.perCut[2].offsetMs, 0, "4 ms after a beat rounds onto the beat's frame, as the export tiles it");
  assert.ok(Math.abs(offsets.worstMs - 1000 / 24) < 1e-9);
  assert.equal(offsets.medianMs, 0);
  assert.ok(Math.abs(offsets.frameMs - 41.6667) < 1e-3);
  assert.equal(offsets.withinFrame, 3, "a cut exactly one frame off is within one frame");
  assert.equal(filmCutOffsets([{ shotId: "a", start: 0 }], beats, 24), null, "one shot has no cut");
  assert.equal(filmCutOffsets([{ shotId: "a", start: 0 }, { shotId: "b", start: 1 }], [], 24), null, "no beats, no offsets");
});

test("the verdict is written by the data: counts, chance, not-yet, and a broken null said out loud", () => {
  const offsets = filmCutOffsets([{ shotId: "a", start: 0 }, { shotId: "b", start: 1 + 1 / 24 }], [0, 1], 24);
  const counts = { measurable: 44, withTrack: 44, beyondSong: 1, beyondTrack: 3, beyondControl: 2, expectedByChanceSong: 2.2, expectedByChanceTrack: 2.2 };
  const lines = filmVerdictLines({ offsets, beatSource: "measured", sync: counts, shots: 44, measuredClips: 44 });
  assert.equal(lines[0], "Cuts against the measured beats the cut follows: median 42 ms, worst 42 ms from the nearest; 1 of 1 cut within one 41.7 ms frame.");
  const late = filmCutOffsets([{ shotId: "a", start: 0 }, { shotId: "b", start: 1 + 2 / 24 }, { shotId: "c", start: 2 }], [0, 1, 2], 24);
  assert.equal(late.withinFrame, 1, "two frames off is not within one frame");
  assert.match(filmVerdictLines({ offsets: late, beatSource: "measured", sync: null, shots: 3, measuredClips: 0 })[0], /; 1 of 2 cuts within one 41\.7 ms frame\.$/);
  assert.equal(lines[1], "Motion beyond chance: 1 of 44 shots against the song, 3 of 44 against its own sound. Chance alone puts about 2.2 and 2.2 there; the control (another shot's sound) landed there 2 of 44 times.");
  assert.equal(lines.length, 2, "a null that holds adds no warning");
  const broken = { ...counts, beyondControl: 9 };
  assert.equal(controlTooOften(broken), true);
  const warned = filmVerdictLines({ offsets, beatSource: "measured", sync: broken, shots: 44, measuredClips: 44 });
  assert.match(warned[2], /^The control lands beyond chance 9 times where about 2\.2 is chance: the null is not holding on this film, so read no needle on it\.$/);
  const none = filmVerdictLines({ offsets: null, beatSource: null, sync: null, shots: 44, measuredClips: 12 });
  assert.deepEqual(none, [
    "Cuts against the beat: not measurable here (no beats, or fewer than two shots on song time).",
    "Motion beyond chance: not measured yet (12 of 44 clips measured).",
  ]);
  for (const line of [...lines, ...warned, ...none]) assert.doesNotMatch(line, /listen|hears|hearing|because|by construction/i, `no causal word, and no claim the numbers do not make: ${line}`);
});

test("the route's kinds and a needle's shape", () => {
  assert.equal(filmSoundtrackKind("sync"), "sync");
  assert.equal(filmSoundtrackKind("track"), "track");
  assert.equal(filmSoundtrackKind("bench"), null);
  assert.equal(isFilmNeedle({ state: "no generated track" }), false);
  assert.equal(isFilmNeedle({ r: 0.1, beyond: false }), true);
  assert.equal(isFilmNeedle(null), false);
});
