import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";

/*
 * 5.04s was LTX 2.3's FIXED take — 121 frames at 24fps — and it lived in
 * `LTX_DEFAULT_MAX_SECONDS`, which is deleted. The two call sites below used it
 * as a convenient "a duration around here" value, not as an assertion about it,
 * so they take the literal; the test that asserted the constant's VALUE is gone
 * with the constant, because that fact is no longer true of anything we run.
 */
const A_SHORT_TAKE = 5.04;

test("an explicit engine choice always wins (never overridden by the default)", () => {
  assert.equal(resolveMotionEngine("wan", 3), "wan");
  assert.equal(resolveMotionEngine("wan", 30), "wan");
  assert.equal(resolveMotionEngine("ltx", 3), "ltx");
  assert.equal(resolveMotionEngine("ltx", 30), "ltx");
});

test("an UNPINNED shot within the untouched-template reach defaults to LTX", () => {
  assert.equal(resolveMotionEngine(undefined, 5), "ltx");
  assert.equal(resolveMotionEngine(null, A_SHORT_TAKE), "ltx");
});

test("an UNPINNED long shot stays on LTX and is never routed to WAN", () => {
  // Was: anything over ~5.04s defaulted to WAN. That threshold was an LTX 2.3 VRAM
  // finding (the 121-frame ceiling), and it had become a live defect — WAN TI2V is
  // PAUSED, so a 6-second unpinned shot was routed to a fenced lane and failed
  // admission instead of rendering. LTX 2.5 takes duration as a declared slot, so
  // there is no app-side length ceiling left to route around.
  assert.equal(resolveMotionEngine(null, A_SHORT_TAKE + 1), "ltx");
  assert.equal(resolveMotionEngine(undefined, 30), "ltx");
});

test("unknown/zero duration resolves to LTX, not a paused lane", () => {
  // "Safe" used to mean WAN. It cannot mean that while WAN is paused: falling back
  // to a fenced lane turns missing data into a failed render.
  assert.equal(resolveMotionEngine(null, 0), "ltx");
  assert.equal(resolveMotionEngine(null, null), "ltx");
  assert.equal(resolveMotionEngine(undefined, undefined), "ltx");
});

test("the 2.5 lane returns the requested take and never silently shortens it", async () => {
  const { LTX25_DEFAULT_SECONDS, ltx25TakeSeconds } = await import("@/lib/comfy/ltx-timing");
  // This used to Math.min() to a ceiling, so a producer asking for 30s silently
  // received 10s. Rendering something other than what was asked for, without
  // saying so, is the defect — the ceiling belongs in validation, which rejects
  // with a message (see the badDuration test below).
  assert.equal(ltx25TakeSeconds(8), 8);
  assert.equal(ltx25TakeSeconds(30), 30);
  assert.equal(ltx25TakeSeconds(12.5), 12.5);

  // An unset duration falls back to the 2.5 default, NOT 2.3's fixed 5.04s take.
  // That fallback is how a 2.3 VRAM measurement ended up as a 2.5 product default.
  assert.equal(ltx25TakeSeconds(0), LTX25_DEFAULT_SECONDS);
  assert.equal(ltx25TakeSeconds(null), LTX25_DEFAULT_SECONDS);
  assert.equal(ltx25TakeSeconds(undefined), LTX25_DEFAULT_SECONDS);
  assert.notEqual(LTX25_DEFAULT_SECONDS, 121 / 24);
});

test("the take ceiling is enforced by rejection, with a message naming the bound", async () => {
  const { validateShotPatch } = await import("@/lib/projects/validate");
  const { MAX_SHOT_SECONDS } = await import("@/lib/projects/presets");
  const { LTX25_MAX_SECONDS } = await import("@/lib/comfy/ltx-timing");

  // The ceiling is a MODEL fact: LTX 2.5's temporal RoPE normaliser is 20s, and
  // past it the positional embedding aliases onto phase earlier frames already
  // used. It is not a VRAM guess, and it must match the engine constant.
  assert.equal(MAX_SHOT_SECONDS, LTX25_MAX_SECONDS);
  assert.equal(MAX_SHOT_SECONDS, 20);

  assert.equal(validateShotPatch({ durationSeconds: MAX_SHOT_SECONDS }), null);
  assert.equal(validateShotPatch({ durationSeconds: 12 }), null, "12s must be allowed now");
  const tooLong = validateShotPatch({ durationSeconds: MAX_SHOT_SECONDS + 1 });
  assert.ok(tooLong, "over the ceiling must be rejected, not clamped");
  assert.match(tooLong, new RegExp(String(MAX_SHOT_SECONDS)), "the message must name the bound");
});

test("the default take is a length this rig has actually rendered", async () => {
  const { LTX25_DEFAULT_SECONDS, LTX25_MEASURED_SAFE_SECONDS, ltx25Frames } = await import(
    "@/lib/comfy/ltx-timing"
  );
  // 6s declared -> the graph's own `1 + floor(fps*sec/8)*8` -> 145 frames -> 6.04s,
  // measured three times at 24,941 / 25,431 / 25,614 MiB. MEASURED_SAFE has since
  // moved to 16.04s (26,014 MiB, first attempt), so the default sits well inside
  // measured territory rather than on its edge.
  //
  // The 25.57 / 28.76 GiB pair this comment used to quote came from two renders at
  // the old 960x512 geometry and was the evidence behind a 0.80 GiB/s slope that
  // five takes at 960x544 refuted on 2026-08-23 - the 16.04s take peaked LOWER
  // than two of the 6.04s ones. Quoted numbers in a comment outlive the reasoning
  // that produced them, which is why this one now names the geometry too.
  assert.equal(LTX25_DEFAULT_SECONDS, 6);
  assert.equal(ltx25Frames(LTX25_DEFAULT_SECONDS, 24), 145);
  assert.ok(
    LTX25_DEFAULT_SECONDS <= LTX25_MEASURED_SAFE_SECONDS,
    "the default must be a take we have actually rendered",
  );
  assert.equal(ltx25Frames(10, 24), 241, "the 10.04s measured take is 241 frames");
  assert.equal(ltx25Frames(16, 24), 385, "the 16.04s measured take is 385 frames");
});


test("the three 2.5 length constants are ordered and mean different things", async () => {
  const {
    LTX25_DEFAULT_SECONDS,
    LTX25_MEASURED_SAFE_SECONDS,
    LTX25_UNMEASURED_WARN_SECONDS,
    LTX25_MAX_SECONDS,
  } = await import("@/lib/comfy/ltx-timing");

  // 2.3 had ONE number because its take was fixed. Collapsing these four back
  // into one is exactly how a VRAM measurement became a product default.
  assert.ok(
    LTX25_DEFAULT_SECONDS <= LTX25_MEASURED_SAFE_SECONDS,
    "the default must be a take we have actually rendered",
  );
  assert.ok(
    LTX25_MEASURED_SAFE_SECONDS < LTX25_UNMEASURED_WARN_SECONDS,
    "warning at the measured point would fire on nearly every render",
  );
  assert.ok(
    LTX25_UNMEASURED_WARN_SECONDS < LTX25_MAX_SECONDS,
    "there must be a band where a producer is warned but still allowed",
  );

  /*
   * The default a producer actually gets must sit under the warn threshold, or
   * the warning fires on ordinary work and stops being read.
   *
   * This looped over VIDEO_PRESETS, which had no production importer -- so it
   * held the invariant on eight presets nothing shipped while the LIVE default
   * went unchecked. Both the array and this loop are gone; the assertion now
   * reads the two places a duration is actually chosen, by source, because both
   * are inline literals rather than exported constants.
   */
  const store = readFileSync("lib/projects/store.ts", "utf8");
  const created = Number(
    store.match(/defaultDurationSeconds:\s*input\.defaultDurationSeconds\s*\?\?\s*(\d+)/)?.[1],
  );
  assert.ok(
    Number.isFinite(created),
    "createProject's fallback duration moved; this guard can no longer find it",
  );
  assert.ok(
    created <= LTX25_UNMEASURED_WARN_SECONDS,
    `a new project defaults to ${created}s, past the ${LTX25_UNMEASURED_WARN_SECONDS}s warn threshold`,
  );

  const draft = readFileSync("app/api/projects/[projectId]/storyboard-draft/route.ts", "utf8");
  const clamp = draft.match(/Math\.min\((\d+),\s*Math\.max\((\d+),\s*project\.defaultDurationSeconds/);
  assert.ok(clamp, "the storyboard draft's per-beat clamp moved; this guard can no longer find it");
  assert.ok(
    Number(clamp[1]) <= LTX25_UNMEASURED_WARN_SECONDS,
    `the storyboard draft clamps a beat to ${clamp[1]}s, past the warn threshold`,
  );
});
