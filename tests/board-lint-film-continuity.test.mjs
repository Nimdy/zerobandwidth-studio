import { test } from "node:test";
import assert from "node:assert/strict";
import { CASTING, ONE_POINT_ROAD } from "./fixtures/board-lint-fixtures.mjs";

/*
 * V2 IS NOT A FILM'S RULE (2026-11-19). Three alike panels in a row is a variety gate on a music board; on a Film board
 * the same three panels are a person who stays at one table, which the blocking asks for, and the board's push to vary
 * them made the person flip sides on almost every cut. A Film is held to its continuity findings instead.
 */
const lint = await import("@/lib/projects/board-lint");
const { sha256Hex } = await import("@/lib/comfy/template-parity");

function boardOf(timing) {
  const same = { shotSize: "medium", subjectPlacement: "left", subjectPosture: "profile" };
  const panels = [1, 2, 3, 4].map((n, order) => {
    const sketchPrompt = `Shot ${n} of the man by the wall. ${ONE_POINT_ROAD}`;
    return { id: `p${order}`, order, sceneNumber: 1, beat: "", sketchPrompt, seed: 1, camera: "static", subjectArrows: [], ...(n === 4 ? { shotSize: "wide" } : same),
      plan: { artifactId: "plan-1", slot: order, placeId: null, facetId: null, presence: { kind: "none" }, composerVersion: "test", timing, composedSha256: sha256Hex(sketchPrompt) } };
  });
  return { panels, casting: CASTING };
}
const v2 = (board) => lint.lintStoryboardBoard({ board, songDurationSeconds: null, fps: 24 }).filter((finding) => finding.code === "V2");

test("V2 still gates three alike panels on a music board", () => {
  assert.deepEqual(v2(boardOf("bars")).map((finding) => finding.scope.id), ["p0"]);
});

test("V2 is absent on a Film board, whose panels follow the blocking", () => {
  assert.deepEqual(v2(boardOf("frames")), []);
  const marked = boardOf("bars"); for (const panel of marked.panels) panel.film = { version: 1 };
  assert.deepEqual(v2(marked), [], "a panel carrying Film metadata makes it a Film board");
});
