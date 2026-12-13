/**
 * The clip lane's prompt contract must describe LTX 2.5, not the deleted 2.3.
 *
 * WHY THIS EXISTS, AND WHY IT ASSERTS VALUES RATHER THAN SOURCE TEXT
 *
 * `CONTRACTS["ltx-motion"]` carried `label: "LTX-2.3 22B (cinematic)"` and a
 * lesson claiming a five-second ceiling per render. Ten-second takes are routine
 * on this rig and the declared cap is twenty. Those two strings survived the
 * deletion of 2.3 and kept teaching the wrong thing to every reader who greps
 * the codebase — which is a stronger signal than any handoff document, because
 * source reads as fact. Several sessions re-derived a "5s limit" from it.
 *
 * This asserts on the PARSED CONTRACT, never on file text. A source-text scanner
 * would match the do-not-restore comment sitting above the fixed values and fail
 * on its own explanation — that has happened five times on this branch. Reading
 * the exported object cannot make that mistake.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTRACTS } from "@/lib/comfy/prompt-contracts";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";

const ltx = CONTRACTS["ltx-motion"];

test("the LTX clip contract names the generation it actually runs", () => {
  assert.match(ltx.label, /2\.5/, "the sole clip lane is LTX 2.5");
  assert.doesNotMatch(ltx.label, /2\.3/, "2.3 is deleted from this product");
  assert.equal(ltx.engine, "ltx-motion");
});

test("no lesson asserts a take ceiling shorter than the lane actually allows", () => {
  // The residue said "~5s ceiling per render". Any seconds figure presented as a
  // per-render ceiling must be consistent with what the lane admits, so this
  // catches the specific false claim without banning the digit 5.
  assert.ok(LTX25_MAX_SECONDS >= 20, `guard assumes a >=20s cap, found ${LTX25_MAX_SECONDS}`);
  for (const lesson of ltx.lessons) {
    const ceiling = lesson.match(/~?(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?\s*(?:ceiling|limit|max|cap)/i);
    if (!ceiling) continue;
    assert.ok(
      Number(ceiling[1]) >= LTX25_MAX_SECONDS,
      `lesson claims a ${ceiling[1]}s ceiling while the lane admits ${LTX25_MAX_SECONDS}s: ${lesson}`,
    );
  }
});

test("the clip lane carries the vendor's camera-movement rule", () => {
  // The guide makes camera movement one of six required elements, and we ship no
  // prompt enhancer while the vendor templates enable one by default -- so an
  // underspecified move is never expanded for us. The rule was defined inline on
  // the deleted WAN contract only, leaving the sole shipping clip lane unchecked.
  const ids = ltx.rules.map((rule) => rule.id);
  assert.ok(ids.includes("motion-no-direction"), `ltx-motion rules: ${ids.join(", ")}`);

  // AGENTS.md 8a: one rule OBJECT, never two lookalike copies that drift. Written
  // over every contract rather than a named pair, so a future clip engine that
  // pastes its own "motion-no-direction" fails here instead of quietly diverging.
  const copies = Object.values(CONTRACTS)
    .flatMap((contract) => contract.rules)
    .filter((rule) => rule.id === "motion-no-direction");
  assert.ok(copies.length >= 1, "the shared camera-move rule is gone entirely");
  for (const copy of copies)
    assert.equal(copy, copies[0], "every contract must share ONE rule object, not a copy");
});

test("the guidance tells a producer the shape the vendor asks for", () => {
  const guidance = ltx.guidance.join(" ").toLowerCase();
  assert.match(guidance, /present tense/);
  assert.match(guidance, /paragraph/);
  const lessons = ltx.lessons.join(" ").toLowerCase();
  assert.match(lessons, /audio|heard/, "2.5 generates joint audio; the guide asks for it to be described");
  assert.match(lessons, /enhancer/, "our raw text is the encoded text — that changes how hard the rules bind");
});
