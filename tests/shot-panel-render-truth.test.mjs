/**
 * What the Shot panel tells a producer about the Run it is about to queue.
 *
 * Two of these pin corrections made on 2026-08-23, and both were the same shape
 * -- the app knowing something true and saying something else. That shape
 * accounted for six of the eleven defects the owner found by hand-driving the
 * app, and none of them was visible to any test, scanner or review, because
 * every one was a true statement about the graph that was false about the
 * picture.
 *
 * RULE 8. This file strips comments before matching. The corrections left the
 * old wording in place as a comment explaining why it changed, so a naive
 * `doesNotMatch` over raw source would flag the very note that records the fix
 * -- which has happened five times on this project. Everything that can be
 * expressed as "X must be PRESENT" is written that way; the two absence checks
 * run on stripped source and exist because the old strings are specific claims
 * that must not come back.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

async function source(file) {
  return fs.readFile(path.join(process.cwd(), file), "utf8");
}

/** Source with JSX, block and line comments removed. */
function stripComments(text) {
  /*
   * ORDER MATTERS HERE, and getting it wrong fails silently.
   *
   * This used to strip JSX comments FIRST, with a pattern anchored on an opening
   * brace, an opening comment marker, a lazy body, a closing comment marker and
   * a closing brace. A preceding JSX comment then matched forward to the NEXT
   * closing-marker-plus-brace, swallowing every line of real code in between. An
   * ordinary block comment sitting between two JSX comments is enough to trigger
   * it.
   *
   * The damage runs in both directions and neither is visible: an assert.match
   * fails against code that IS present, and an assert.doesNotMatch PASSES
   * against code that IS present. Caught 2026-08-23 when a correct fix failed
   * its own test, then again immediately when the comment explaining the fix
   * contained a closing comment marker and terminated itself.
   *
   * Stripping block comments first handles both forms, because a JSX comment
   * contains an ordinary one. The leftover braces do not affect matching.
   */
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

async function template(name) {
  return JSON.parse(await source(`templates/${name}.json`));
}

test("the line above Animate names the size the graph will render, not the canvas", async () => {
  /*
   * It printed `shot.width`x`shot.height`. On the default 16:9 project that is
   * 1536x864 and the graph renders 960x544 -- a 1.6x overstatement of linear
   * size on the one number that decides how much of the start frame
   * LTXVImgToVideoInplace crops away, which AGENTS.md names as the real cause of
   * "identity drift". `ltxRenderDims` was already in scope and already shown
   * honestly by the Render resolution row, so one panel displayed two different
   * sizes for one Run and the wrong one sat next to the button.
   */
  const card = stripComments(await source("components/shot-card.tsx"));

  const summary = card.match(/\{ltxRenderDims\.width\}×\{ltxRenderDims\.height\}[^<]*joint audio[^<]*/);
  assert.ok(
    summary,
    "the arm-clip summary must lead with the RENDERED dimensions, next to the button that queues them",
  );
  assert.match(
    summary[0],
    /\{shot\.width\}×\{shot\.height\}/,
    "it must still name the canvas, so the producer can connect the two numbers rather than wondering which is real",
  );
});

test("negative guidance advice names an available positive-prompt remedy without promising an exclusion", async () => {
  // The package owner now supplies this caption. Actual panel rendering and
  // sampler connections are held by ltx-selected-contract.test.mjs; searching
  // JSX for the old inline words would reject a correctly shared rule.
  const { ltxShotPackageMetadata } = await import("@/lib/projects/ltx-shot-configuration");
  const { LTX_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");
  for (const packageId of LTX_PACKAGE_IDS) {
    const { explanation } = ltxShotPackageMetadata(packageId).negativePromptEffect;
    assert.match(explanation, /guidance is fixed at 1/);
    assert.match(explanation, /not applied/i);
    assert.match(explanation, /Describe the shape and motion you want in the positive prompt/);
    assert.doesNotMatch(explanation, /the text does reach the render/);
  }
});

test("the negative-fights-cast warning is rendered, not merely computed", async () => {
  /*
   * `negativeFightsCast` was computed in shot-card.tsx and rendered nowhere from
   * f3161f1 until 2026-08-23, while the computation's own comment claimed "both
   * facts are surfaced below". Rule 6: finish or revert. This pins the finish.
   */
  const [card, panel] = await Promise.all([
    source("components/shot-card.tsx"),
    source("components/ltx-shot-configuration.tsx"),
  ]);

  assert.match(
    stripComments(card),
    /negativeFightsCast=\{negativeFightsCast\}/,
    "the computed fact must be handed to the panel that owns the negative field",
  );
  assert.match(
    stripComments(panel),
    /\{negativeFightsCast\s*&&\s*\(/,
    "and the panel must actually render it",
  );
});

test("both offered lanes really do sample at guidance 1, and no package lets a producer change it", async () => {
  /*
   * The captions above are only honest while this holds. Asserted against the
   * PARSED template and the PARSED slot list rather than source text, because
   * the claim is about what the graph does, not about what a file says.
   */
  for (const name of ["ltx25-i2v", "ltx25-ingredients"]) {
    const graph = await template(name);
    const guider = graph["1022"];
    assert.ok(guider, `${name}: node 1022 must exist`);
    assert.equal(guider.class_type, "CFGGuider", `${name}: node 1022 is the guider`);
    assert.equal(
      guider.inputs.cfg,
      1,
      `${name}: cfg must be 1 -- if this ever changes, the negative-prompt caption becomes wrong and must be revisited`,
    );
  }

  const packages = await import("@/lib/comfy/ltx-package-selection");
  for (const id of packages.LTX_OFFERED_PACKAGE_IDS) {
    const file = id === "ltx25-i2v"
      ? "lib/comfy/ltx25-i2v-package.ts"
      : "lib/comfy/ltx25-ingredients-package.ts";
    const declared = [...(await source(file)).matchAll(/id: "([a-zA-Z]+)"/g)].map((m) => m[1]);
    assert.ok(declared.length > 0, `${id}: expected declared slots`);
    assert.equal(
      declared.includes("cfg"),
      false,
      `${id}: cfg must NOT be a declared slot -- it belongs to the distilled recipe, and a producer who could raise it would make the negative live`,
    );
  }
});

test("no producer-facing surface predicts a VRAM wall from take length", async () => {
  /*
   * Until 2026-08-23 the Shot panel told the producer "past 12s this rig is
   * projected to run out of VRAM" and the Director stated a 0.80 GiB/s slope as
   * measured fact. Both were fitted to two renders at the old 960x512 geometry.
   * Five takes at 960x544 refuted the slope outright: 6.04s three times (24,941
   * / 25,431 / 25,614 MiB), 10.04s (24,873), 16.04s (26,014). The LONGEST take
   * peaked below two of the shortest.
   *
   * The cost of that error was not precision. It was aimed squarely at the one
   * capability LTX 2.5 exists to give -- a single long take -- and told the
   * producer their card could not do it, on a projection the rig had already
   * disproven five times.
   *
   * Presence, not absence, wherever possible (rule 8): the surfaces must say
   * what they now know. The single absence check is on stripped source and
   * targets the specific refuted claim, because a re-derived per-second slope is
   * the exact regression that would undo this.
   */
  const [card, director, timing] = await Promise.all([
    source("components/shot-card.tsx"),
    source("lib/director/service.ts"),
    source("lib/comfy/ltx-timing.ts"),
  ]);

  const { LTX25_MEASURED_SAFE_SECONDS, LTX25_UNMEASURED_WARN_SECONDS, LTX25_MAX_SECONDS } =
    await import("@/lib/comfy/ltx-timing");

  assert.equal(
    LTX25_MEASURED_SAFE_SECONDS,
    16.04,
    "the longest take with a real measurement on this rig",
  );
  assert.ok(
    LTX25_MEASURED_SAFE_SECONDS < LTX25_UNMEASURED_WARN_SECONDS
      && LTX25_UNMEASURED_WARN_SECONDS < LTX25_MAX_SECONDS,
    "measured < warned < permitted must still hold, or a producer is warned about work known to succeed",
  );

  assert.match(
    stripComments(card),
    /no VRAM reason to expect a wall/,
    "the Shot panel must say the flat-VRAM finding out loud, not merely stop claiming the opposite",
  );
  assert.match(
    stripComments(director),
    /VRAM does not scale with duration here/,
    "the Director finding must state what the five takes actually showed",
  );

  for (const [name, text] of [["shot-card", card], ["director", director], ["ltx-timing", timing]]) {
    assert.doesNotMatch(
      stripComments(text),
      /0\.80 GiB per|0\.80 GiB\/s|wall near 14/,
      `${name}: the refuted per-second VRAM slope must not return`,
    );
  }
});

test("a shot with no cast is not offered the lane that refuses it, and is told what clears the blocker", async () => {
  /*
   * The ordinary establishing shot -- a room, a landscape, nobody in it -- had a
   * two-step dead end. `projectKeyframePlainEligibility` blocks it on
   * `character-authority`, the panel shows "No eligible keyframe Recipe" with a
   * Recipe picker beneath, and pinning ltx25-ingredients from that picker flips
   * the plain lane to eligible. So the KEYFRAME renders. Animate then throws 400
   * from render-stage-server.ts: "This lane conditions on a reference sheet and
   * the Shot has no cast to build one from."
   *
   * One wasted keyframe render, and the escape was a Toggle worded as a
   * preference: "Features lead character in the managed keyframe". The policy
   * reads `shot.includeCharacter !== false`, so unticking it IS the fix, and
   * nothing said so.
   */
  const card = stripComments(await source("components/shot-card.tsx"));

  assert.match(
    card,
    /LTX_OFFERED_PACKAGE_IDS\.filter\(\(id\) => id !== LTX_INGREDIENTS_PACKAGE_ID\)/,
    "a shot with no cast must not be offered the sheet lane",
  );
  assert.doesNotMatch(
    card,
    /\{LTX_OFFERED_PACKAGE_IDS\.map\(/,
    "neither Recipe picker may render the unfiltered set -- the clip picker is the worse of the two, since a pin made there is only discovered at Animate",
  );
  assert.equal(
    (card.match(/\{offeredLtxPackageIds\.map\(/g) ?? []).length,
    2,
    "both the keyframe-refusal picker and the arm-clip picker must use the filtered set",
  );
  /* The toggle that once cleared `character-authority` is gone with the blocker (#58). */
  assert.doesNotMatch(card, /Features lead character/, "the deleted toggle must not be named anywhere on the card");
  assert.doesNotMatch(card, /character-authority/, "the deleted blocker must not be special-cased on the card");
});

test("the refusal the picker filter protects against is still the one the server raises", async () => {
  /*
   * The filter above is only correct while the server still refuses this
   * combination. If that 400 ever moves or softens, the filter becomes a UI
   * restriction with no reason behind it -- so the guard is pinned to the
   * server, not to the panel.
   */
  const server = stripComments(await source("lib/projects/render-stage-server.ts"));
  assert.match(
    server,
    /conditions on a reference sheet and the Shot has no cast to build one from/,
    "render-stage-server must still refuse a sheet lane with no cast",
  );
  assert.match(server, /400/, "and refuse it as a client error, not a crash");
});

test("the receipt chip opens the receipt for the media on screen", async () => {
  /*
   * The chip promises "the exact generation receipt". It resolved
   * `promptId ?? keyframeRunId ?? clipRunId`, and clip adoption nulls promptId
   * while nothing clears keyframeRunId -- so on any shot that had reached a clip
   * the KEYFRAME run always won. A producer looking at a finished take opened
   * the receipt for the still it started from, which is a different render, a
   * different graph and a different set of bindings.
   *
   * promptId still leads: while a run is in flight that IS the exact receipt.
   */
  const card = stripComments(await source("components/shot-card.tsx"));

  assert.match(
    card,
    /shot\.promptId\s*\?\?\s*\(shot\.clip \? shot\.clipRunId : null\)\s*\?\?\s*shot\.keyframeRunId/,
    "a shot with a clip must resolve to the clip's run before the keyframe's",
  );
  assert.match(
    card,
    /evidenceStage/,
    "and the chip must know which stage it is opening, so its title can say so",
  );
  assert.doesNotMatch(
    card,
    /title="Open the exact generation receipt"/,
    "the unqualified promise must not return -- it was the part that was false",
  );
});
