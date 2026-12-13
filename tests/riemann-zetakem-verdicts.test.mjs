// H-CRYPTO-2 / H-ZK-1: the FINAL per-endpoint verdict (lib/riemann/research/zetakem/nc12.ts finalVerdicts). The frozen
// validity rule (preregistration v1 §5, v2 §F) requires NC-1 and NC-2 as well as the build controls; before
// 2026-12-03 the build reported VALID from the build controls alone. Mutation proof (Spark, 2026-12-03, reverted):
// dropping the NC-1/NC-2 loop in finalVerdicts makes "a failed NC makes the endpoint invalid" fail.
import { test } from "node:test";
import assert from "node:assert/strict";

import { finalVerdicts } from "../lib/riemann/research/zetakem/nc12.ts";
import { HZK_PROTOCOL } from "../lib/riemann/research/zetakem/protocol.ts";

const analysis = {
  results: [
    { study: "1R", attack: "A2", status: "uninformative", tier2Verdict: "uninformative at the tested parameter scale" },
    { study: "1R", attack: "A3", status: "analysed", tier2Verdict: "inconclusive" },
    { study: "1N", attack: "A1full", status: "analysed", tier2Verdict: "no-added-value" },
  ],
};
const pass = { pass: true, deltaAucCi: [-0.01, 0.01] };
const VALID = { status: "VALID", reasons: [] };

test("an uninformative endpoint keeps its verdict and gets no design label", () => {
  const [v] = finalVerdicts(analysis, {}, VALID, HZK_PROTOCOL.heldOutDesign);
  assert.equal(v.verdict, "uninformative at the tested parameter scale");
  assert.equal(v.label, null);
});

test("a failed NC makes the endpoint invalid, whichever side the interval excludes", () => {
  const nc12 = {
    "1R/A3": { "NC-1": { pass: false, deltaAucCi: [-0.1, -0.006] }, "NC-2": pass },
    "1N/A1full": { "NC-1": pass, "NC-2": pass },
  };
  const v = finalVerdicts(analysis, nc12, VALID, HZK_PROTOCOL.heldOutDesign);
  assert.equal(v[1].verdict, "invalid");
  assert.equal(v[1].frozenTier2Verdict, "inconclusive");
  assert.match(v[1].reasons[0], /NC-1 failed/);
  assert.equal(v[2].verdict, "no-added-value");
  assert.equal(v[2].label, "underpowered");
  assert.deepEqual(v[2].achieved, HZK_PROTOCOL.heldOutDesign.achieved["1N/A1full"]);
});

test("a missing NC or invalid build controls never yield a Tier-2 verdict", () => {
  const v = finalVerdicts(analysis, { "1N/A1full": { "NC-1": pass, "NC-2": pass } }, VALID, HZK_PROTOCOL.heldOutDesign);
  assert.equal(v[1].verdict, "invalid");
  assert.match(v[1].reasons.join(" "), /NC-1 not run/);
  const w = finalVerdicts(analysis, { "1N/A1full": { "NC-1": pass, "NC-2": pass } }, { status: "INVALID", reasons: ["PC-2"] }, HZK_PROTOCOL.heldOutDesign);
  assert.equal(w[2].verdict, "invalid");
});
