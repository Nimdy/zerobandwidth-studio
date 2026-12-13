/**
 * THE WATCH BEHIND THE TWO DURABLE VERBS (#111): "landed" means the picture
 * CHANGED, not merely exists. A Regenerate starts with a still; counting
 * that still as landed would report a regenerate done the instant it was
 * queued. Pure rules, held without a mounted component.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { renderVerbInFlight, renderVerbMediaKey } = await import("@/components/render-verbs-watch");
const { mkProject, mkShot } = await import("./helpers.mjs");

const REF = (filename) => ({ filename, subfolder: "x", type: "output" });

test("a watched shot is in flight until its picture changes, and a failure ends the wait", () => {
  const before = { a: renderVerbMediaKey(REF("old.png")), b: null };
  const watch = { phase: "keyframes", shotIds: ["a", "b"], before, startedAt: 0 };
  const unchanged = mkProject([mkShot({ id: "a", index: 1, keyframe: REF("old.png") }), mkShot({ id: "b", index: 2 })]);
  assert.equal(renderVerbInFlight(unchanged, watch, "a"), true, "a regenerate still owes a NEW picture");
  assert.equal(renderVerbInFlight(unchanged, watch, "b"), true);
  const landed = mkProject([mkShot({ id: "a", index: 1, keyframe: REF("new.png") }), mkShot({ id: "b", index: 2, keyframe: REF("b.png") })]);
  assert.equal(renderVerbInFlight(landed, watch, "a"), false);
  assert.equal(renderVerbInFlight(landed, watch, "b"), false);
  const failed = mkProject([{ ...mkShot({ id: "a", index: 1, keyframe: REF("old.png") }), status: "failed", error: "the render failed" }]);
  assert.equal(renderVerbInFlight(failed, watch, "a"), false, "a failure is an answer");
  assert.equal(renderVerbInFlight(landed, null, "a"), false, "no watch, nothing in flight");
  assert.equal(renderVerbInFlight(landed, watch, "zzz"), false, "not watched");
  assert.equal(renderVerbMediaKey(null), null);
  assert.notEqual(renderVerbMediaKey({ filename: "k.png", subfolder: "a" }), renderVerbMediaKey({ filename: "k.png", subfolder: "b" }), "the folder is part of the picture's identity");
});
