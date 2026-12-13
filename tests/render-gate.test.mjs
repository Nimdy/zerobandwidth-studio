import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeKeyframe, GATE } from "@/lib/qa/render-gate";

// Real measurements from the flagship batch keyframes (2026-07-04) — the five
// a producer rejected on sight and the accepted close-up. The gate must agree.
const measure = (over) => ({
  width: 1536,
  height: 864,
  sharpness: 100,
  contrast: 45,
  faces: [],
  faceHeightRatio: 0,
  textRegions: [],
  textAreaRatio: 0,
  phash: "0",
  ...over,
});

const caption = (area) => ({ text: "Im still right here", conf: 0.9, areaRatio: area });

test("gate agrees with the producer on all six receipt keyframes", () => {
  // scene-01 old: lipsync, back turned (faceH .071), captions 16.7%
  let v = judgeKeyframe(measure({ sharpness: 80, contrast: 35.4, faceHeightRatio: 0.071, textRegions: [caption(0.1), caption(0.067)], textAreaRatio: 0.167 }), "lipsync");
  assert.equal(v.verdict, "fail");
  assert.ok(v.reasons.some((r) => r.includes("rendered text")));
  assert.ok(v.reasons.some((r) => r.includes("lip-sync")));

  // scene-02 old: motion, caption 5.95%
  v = judgeKeyframe(measure({ sharpness: 163, contrast: 32.8, textRegions: [caption(0.0595)], textAreaRatio: 0.0595 }), "motion");
  assert.equal(v.verdict, "fail");

  // scene-03 old: lipsync, no human (tiny false face .082), hint text 8.4%
  v = judgeKeyframe(measure({ sharpness: 152, contrast: 59.1, faceHeightRatio: 0.082, textRegions: [caption(0.084)], textAreaRatio: 0.084 }), "lipsync");
  assert.equal(v.verdict, "fail");

  // scene-04 old: motion, captions 2.77%
  v = judgeKeyframe(measure({ sharpness: 519, contrast: 46.1, textRegions: [caption(0.0277)], textAreaRatio: 0.0277 }), "motion");
  assert.equal(v.verdict, "fail");

  // scene-05 old: lipsync, two profiles → no frontal face, zero text
  v = judgeKeyframe(measure({ sharpness: 65, contrast: 36.7 }), "lipsync");
  assert.equal(v.verdict, "fail");
  assert.ok(v.reasons.some((r) => r.includes("no frontal face")));

  // scene-01 NEW: close-up singer (faceH .545), zero text — bokeh close-up
  // measures LOW Laplacian sharpness (39); the gate must not punish good DOF.
  v = judgeKeyframe(measure({ sharpness: 39, contrast: 47.2, faceHeightRatio: 0.545 }), "lipsync");
  assert.equal(v.verdict, "pass");
  assert.equal(v.score, 1);
});

test("same frame passes as motion b-roll but fails as lipsync", () => {
  const m = measure({ faceHeightRatio: 0.05 });
  assert.equal(judgeKeyframe(m, "motion").verdict, "pass");
  assert.equal(judgeKeyframe(m, "lipsync").verdict, "fail");
});

test("tiny low-area OCR noise does not fail the gate", () => {
  const m = measure({ textRegions: [{ text: "x", conf: 0.6, areaRatio: 0.001 }], textAreaRatio: 0.001 });
  assert.equal(judgeKeyframe(m, "motion").verdict, "pass");
});

test("degenerate blur and flat frames still fail", () => {
  assert.equal(judgeKeyframe(measure({ sharpness: GATE.minSharpness - 1 }), "motion").verdict, "fail");
  assert.equal(judgeKeyframe(measure({ contrast: GATE.minContrast - 1 }), "motion").verdict, "fail");
});

test("score ranks bad takes for best-of selection", () => {
  const textOnly = judgeKeyframe(measure({ textRegions: [caption(0.05)], textAreaRatio: 0.05 }), "lipsync");
  const textAndNoFace = judgeKeyframe(measure({ textRegions: [caption(0.05)], textAreaRatio: 0.05, faceHeightRatio: 0 }), "lipsync");
  const faceOk = judgeKeyframe(measure({ textRegions: [caption(0.05)], textAreaRatio: 0.05, faceHeightRatio: 0.4 }), "lipsync");
  assert.ok(faceOk.score > textAndNoFace.score);
  assert.equal(textOnly.score, textAndNoFace.score); // faceHeightRatio 0 in both
});
