import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CONTRACTS,
  applyContract,
  engineFor,
  lintPrompt,
} from "@/lib/comfy/prompt-contracts";

const source = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("prompt lint is read-only", () => {
  it("reports a replacement candidate without silently rewriting the prompt", () => {
    const raw = "Time is frozen as rain hangs over the singer.";
    const finding = lintPrompt(raw, "ltx-motion").violations.find(
      (entry) => entry.ruleId === "extreme-slowmo",
    );

    assert.equal(finding?.severity, "warn");
    assert.match(finding?.candidate ?? "", /imperceptible drift/i);

    const submitted = applyContract(raw, "ltx-motion");
    assert.match(submitted, /Time is frozen/);
    assert.doesNotMatch(submitted, /ultra-slow, imperceptible drift/);
  });

  it("warns about a legacy lyric annotation but preserves explicit raw text", () => {
    const raw = 'Singer at dusk ♪ sung: "still here"';
    const finding = lintPrompt(raw, "ltx-motion").violations.find(
      (entry) => entry.ruleId === "lyric-annotation",
    );

    assert.equal(finding?.severity, "warn");
    assert.equal(finding?.candidate, "Singer at dusk");
    assert.match(applyContract(raw, "ltx-motion"), /♪ sung: "still here"/u);
  });

  it("does not inject no-text language into Z-Image's positive prompt", () => {
    assert.ok(
      CONTRACTS["z-image"].guidance.every(
        (line) => !/no text|no captions|no lettering|no watermark/i.test(line),
      ),
    );
    assert.doesNotMatch(
      applyContract("A portrait in window light", "z-image"),
      /no text|no captions|no lettering|no watermark/i,
    );
  });
});

describe("prompt findings remain visible", () => {
  it("allows chronological I2V action but warns about an editorial cut", () => {
    const chronological = lintPrompt(
      "She crosses the platform and then turns toward the arriving train.",
      "ltx-motion",
    );
    assert.ok(
      !chronological.violations.some((entry) => entry.ruleId === "scene-discontinuity"),
    );

    const discontinuous = lintPrompt(
      "She crosses the platform, then cut to a different station at dawn.",
      "ltx-motion",
    );
    assert.ok(
      discontinuous.violations.some((entry) => entry.ruleId === "scene-discontinuity"),
    );
  });

  it("warns when a raw positive prompt names screen-graphics prohibitions", () => {
    const raw = "A portrait in window light. No text, labels, logos, or watermarks.";
    const result = lintPrompt(raw, "ltx-motion");
    const finding = result.violations.find(
      (entry) => entry.ruleId === "positive-screen-graphics-prohibition",
    );
    assert.equal(finding?.match, "No text, labels, logos, or watermarks");
    assert.match(finding?.suggestion ?? "", /Delete the matched prohibition/);
    assert.match(finding?.suggestion ?? "", /declared negative conditioning/);
    assert.match(
      applyContract(raw, "ltx-motion"),
      /No text, labels, logos, or watermarks/,
    );
  });

  it("does not hide candidate findings in either shot surface", () => {
    for (const path of [
      "components/shot-card.tsx",
      "components/scene-detail.tsx",
      "components/ltx-shot-configuration.tsx",
    ]) {
      const body = source(path);
      assert.doesNotMatch(body, /severity\s*!==\s*["']auto["']/);
      assert.doesNotMatch(body, /severity\s*===\s*["']auto["']/);
      assert.match(body, /candidate/);
    }
  });

  it("keeps the legacy instant-overwrite suggester out of the sovereign Exact lane", () => {
    const body = source("components/ltx-shot-configuration.tsx");
    assert.doesNotMatch(body, /SuggestButton/);
    assert.match(body, /Exact execution text/);
    assert.match(body, /Found in Prompt:/);
    assert.match(body, /violation\.match/);
    assert.match(body, /Recommendation:/);
  });
});

/*
 * A four-test `describe("lyrics stay separate from render prompts")` stood here.
 * It guarded a real and subtle property: the lyric transcript could PLAN a shot's
 * method, but its text must never reach a render prompt — no LYRIC_SUFFIX, no
 * prompt patch, no "lyric-themed prompts" — and the UI had to label timed words
 * as "not submitted" so a producer never believed otherwise.
 *
 * Its subjects are gone. The lyrics route, the Music Track panel and the Lyric
 * evidence blocks were deleted on 2026-08-18 with the project music feature, so
 * no transcript exists to leak. `LYRIC_SUFFIX` survives in
 * `lib/projects/lyrics.ts` because the prompt contract still repairs against it,
 * and `tests/prompt-contracts` covers that.
 */

describe("a deleted lane gets a refusal, not craft advice", () => {
  // The WAN motion and lip-sync contracts were cut on 2026-08-30 with their
  // lanes. What replaced them is a NULL from `engineFor`, and the two halves of
  // that have to be asserted together: the deleted pins must go silent, and the
  // LIVE default must NOT -- a null that swallowed lint on an ordinary shot
  // would look exactly like this change working.
  it("refuses a stored wan pin and a stored lipsync method", () => {
    assert.equal(engineFor("clip", "motion", "wan"), null);
    assert.equal(engineFor("clip", "lipsync", "ltx"), null);
    const quiet = lintPrompt("she sings, camera drifts nowhere in particular", null);
    assert.deepEqual(quiet.violations, []);
    assert.equal(quiet.blocked, false);
    assert.equal(quiet.engine, null);
  });

  it("still lints the live clip lane, however the engine arrives", () => {
    for (const stored of ["ltx", null, undefined])
      assert.equal(engineFor("clip", "motion", stored), "ltx-motion",
        `an unpinned or ltx-pinned Shot must reach the live contract (got ${stored})`);
    // A real rule must actually fire, or the assertion above proves nothing.
    const fired = lintPrompt("she walks", engineFor("clip", "motion", null)).violations;
    assert.ok(fired.some((v) => v.ruleId === "motion-no-direction"),
      `live lane went silent: ${fired.map((v) => v.ruleId).join(", ") || "(no violations at all)"}`);
  });

  it("keeps the keyframe stage on z-image whatever the clip pin says", () => {
    assert.equal(engineFor("keyframe", "lipsync", "wan"), "z-image");
  });

  it("offers no contract for a deleted engine", () => {
    for (const dead of ["wan-motion", "wan-lipsync"])
      assert.equal(CONTRACTS[dead], undefined, `${dead} is still offered as a contract`);
  });
});
