import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * What a character reference upload must be, and WHY.
 *
 * The module guarded resolution from the day it was written and described
 * aspect without ever checking it -- its own opening comment said
 * `FluxKontextImageScale` "snaps the input to the nearest-aspect entry" while
 * the code looked only at pixels and edges. That gap passed a 1.98 MP headshot
 * that loses 90px off its height to the centre crop.
 */
const {
  KONTEXT_BUCKETS,
  kontextFit,
  CHARACTER_SOURCE_MAX_CROP_LOSS,
  CHARACTER_SOURCE_MIN_PIXELS,
  CHARACTER_SOURCE_PREFERRED_PIXELS,
  CHARACTER_SOURCE_MIN_EDGE,
  CHARACTER_SOURCE_REQUIREMENT,
  CHARACTER_SOURCE_SUGGESTED_SHAPES,
  judgeCharacterSourceDimensions,
} = await import("@/lib/projects/character-source-spec");

test("the bucket list still matches ComfyUI's, when that checkout is here", () => {
  /*
   * The list is COPIED, not imported: ComfyUI is filesystem-coupled to this app,
   * not a dependency of it. A copy goes stale silently, so it is checked against
   * the live file whenever the checkout is present -- and skipped, not failed,
   * when it is not, because CI has no ComfyUI.
   */
  const source = path.join(homedir(), "ComfyUI", "comfy_extras", "nodes_flux.py");
  if (!existsSync(source)) return;
  const text = readFileSync(source, "utf8");
  const block = /PREFERRED_KONTEXT_RESOLUTIONS = \[([\s\S]*?)\]/.exec(text);
  assert.ok(block, "ComfyUI no longer declares PREFERRED_KONTEXT_RESOLUTIONS where this expects it");
  const live = [...block[1].matchAll(/\((\d+),\s*(\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(
    KONTEXT_BUCKETS.map((b) => [b[0], b[1]]),
    live,
    "ComfyUI's Kontext buckets changed; the copy in character-source-quality.ts is now wrong",
  );
});

test("every bucket really is about a megapixel, which is why size is not the lever", () => {
  for (const [width, height] of KONTEXT_BUCKETS) {
    const mp = (width * height) / 1_000_000;
    assert.ok(mp > 1.0 && mp < 1.1, `${width}x${height} is ${mp.toFixed(3)} MP, outside the ~1.05 MP band`);
  }
  assert.ok(
    CHARACTER_SOURCE_PREFERRED_PIXELS <= 1_048_576,
    "the preferred floor must not exceed a bucket, or it demands what no bucket delivers",
  );
  assert.ok(CHARACTER_SOURCE_MIN_PIXELS < CHARACTER_SOURCE_PREFERRED_PIXELS);
});

test("a bucket-shaped image loses nothing", () => {
  for (const [width, height] of KONTEXT_BUCKETS) {
    const fit = kontextFit(width, height);
    assert.equal(fit.cropLoss, 0, `${width}x${height} is a bucket and must survive intact`);
    assert.equal(fit.width, width);
    assert.equal(fit.height, height);
  }
  // And a whole multiple of one is equally safe -- that is the advice given.
  const doubled = kontextFit(1760, 2368);
  assert.equal(doubled.cropLoss, 0, "2x 880x1184 must be lossless");
  assert.equal(doubled.width, 880);
});

test("the two real anchors, which is where this came from", () => {
  /*
   * Measured 2026-08-27 on the owner's own re-shot headshots. Both are 1.98 MP,
   * so the resolution guard passed both -- and they land very differently.
   */
  const bandwidth = kontextFit(1216, 1632);
  assert.deepEqual([bandwidth.width, bandwidth.height], [880, 1184]);
  assert.ok(
    bandwidth.cropLoss < CHARACTER_SOURCE_MAX_CROP_LOSS,
    `1216x1632 is near-perfect and must not warn, got ${(bandwidth.cropLoss * 100).toFixed(2)}%`,
  );

  const zero = kontextFit(1264, 1568);
  assert.deepEqual([zero.width, zero.height], [944, 1104]);
  assert.equal(zero.lostHeight, 90, "the centre crop takes 90px off the height, 45 from each edge");
  assert.equal(zero.lostWidth, 0);
  assert.ok(
    zero.cropLoss > CHARACTER_SOURCE_MAX_CROP_LOSS,
    `1264x1568 loses ${(zero.cropLoss * 100).toFixed(1)}% and must warn`,
  );
});

test("the crop is symmetric, matching common_upscale rather than approximating it", () => {
  // comfy/utils.py narrows by a rounded HALF-difference from both edges, so the
  // loss on each axis is always even. Reporting an odd number would be a number
  // that never happens.
  for (const [width, height] of [[1264, 1568], [1216, 1632], [1000, 1500], [1920, 1080], [3000, 1000]]) {
    const fit = kontextFit(width, height);
    assert.equal(fit.lostWidth % 2, 0, `${width}x${height} lostWidth must be even`);
    assert.equal(fit.lostHeight % 2, 0, `${width}x${height} lostHeight must be even`);
    assert.ok(!(fit.lostWidth > 0 && fit.lostHeight > 0), "only one axis is ever cropped");
  }
});

test("a wildly wrong aspect is cropped hard, and said so", () => {
  // A panorama is not a headshot. It still fits SOME bucket, because the bucket
  // is chosen by nearest aspect and there is always a nearest.
  const fit = kontextFit(3000, 1000);
  assert.deepEqual([fit.width, fit.height], [1568, 672]);
  assert.ok(fit.cropLoss > 0.2, `expected a heavy crop, got ${(fit.cropLoss * 100).toFixed(1)}%`);
});

test("the 324x324 case, and the floor generally", () => {
  /*
   * The owner's words: "so users do not upload a image that is 324x324 and
   * [and so on]". Asserted as a REFUSAL rather than an advisory, because a Source
   * Artifact is what every later render is conditioned on and hashed against.
   */
  const tiny = judgeCharacterSourceDimensions(324, 324);
  assert.ok(tiny.blocker, "324x324 must be refused outright");
  assert.match(tiny.blocker, /324x324/, "the refusal must name what was given");
  assert.match(tiny.blocker, /at least/, "and what is needed");
  assert.match(tiny.blocker, /scaling this one up/, "and why re-exporting it bigger is not the fix");
  assert.equal(tiny.advisory, null, "a refusal does not also advise");

  for (const [w, h] of [[640, 640], [700, 700], [800, 600]]) {
    assert.ok(judgeCharacterSourceDimensions(w, h).blocker, `${w}x${h} is under the floor and must be refused`);
  }
  assert.equal(judgeCharacterSourceDimensions(0, 0).blocker !== null, true);
});

test("every suggested shape passes its own guard, and loses nothing", () => {
  // A suggestion that the guard would complain about is worse than no
  // suggestion, and nothing else would ever catch that.
  for (const shape of CHARACTER_SOURCE_SUGGESTED_SHAPES) {
    const verdict = judgeCharacterSourceDimensions(shape.width, shape.height);
    assert.equal(verdict.blocker, null, `${shape.label} ${shape.width}x${shape.height} must be accepted`);
    assert.equal(verdict.fit.cropLoss, 0, `${shape.label} must be cropped by nothing`);
    assert.equal(verdict.advisory, null, `${shape.label} must be clean, got: ${verdict.advisory}`);
    const doubled = judgeCharacterSourceDimensions(shape.width * 2, shape.height * 2);
    assert.equal(doubled.advisory, null, "a whole multiple must be equally clean");
  }
});

test("the requirement shown in the UI is built from the enforced numbers", () => {
  /*
   * The UI promised nothing at all before, so a producer met the rule by
   * breaking it. Now one string is used by the hint and by the refusal, and this
   * asserts it still describes the constants rather than a remembered version of
   * them -- the exact drift AGENTS.md rule 11 warns about.
   */
  assert.match(CHARACTER_SOURCE_REQUIREMENT, new RegExp(String(CHARACTER_SOURCE_MIN_EDGE)));
  assert.match(CHARACTER_SOURCE_REQUIREMENT, /0\.5 MP/);
  assert.match(CHARACTER_SOURCE_REQUIREMENT, /PNG, JPEG or WebP/);
});

test("the real uploads, all four, land where the guard says", () => {
  // The owner's own re-shot references, 2026-08-27. These are the cases the
  // whole guard was built against, so they are pinned.
  const cases = [
    ["Bandwidth headshot", 1081, 1455, null],
    ["Bandwidth body", 1081, 1455, null],
    ["Zero headshot", 1082, 1454, null],
    ["Zero body", 879, 1789, null],
    ["Zero headshot, before the re-shoot", 1264, 1568, /centre-cropped/],
  ];
  for (const [name, w, h, expected] of cases) {
    const verdict = judgeCharacterSourceDimensions(w, h);
    assert.equal(verdict.blocker, null, `${name} must be accepted`);
    if (expected === null) {
      assert.equal(verdict.advisory, null, `${name} must be clean, got: ${verdict.advisory}`);
    } else {
      assert.match(verdict.advisory ?? "", expected, `${name} must warn about its crop`);
    }
  }
});
