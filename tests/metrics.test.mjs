import { test } from "node:test";
import assert from "node:assert/strict";
import { measured } from "@/lib/qa/metrics";

// ── measured(): "not measured" must be null, never a fake 0 ───────────────────

test("measured() maps absent values to null, NOT 0 (the Number(null)===0 trap)", () => {
  assert.equal(measured(null), null);
  assert.equal(measured(undefined), null);
  assert.equal(measured(""), null);
  assert.equal(measured(NaN), null);
  assert.equal(measured("not a number"), null);
});

test("measured() preserves genuine numbers, including a real 0", () => {
  assert.equal(measured(0), 0); // a real, measured zero survives
  assert.equal(measured(0.35), 0.35);
  assert.equal(measured("3.5"), 3.5);
  assert.equal(measured(-1.2), -1.2);
});

test("measured() does not turn an absent identity reading into a threshold-ready zero", () => {
  assert.equal(measured(null), null);
  assert.equal(measured(0.29), 0.29);
});
