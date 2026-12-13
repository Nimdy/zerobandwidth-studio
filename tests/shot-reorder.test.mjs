import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  planRestoreOrder,
  planShotReorder,
  ReorderError,
} from "../lib/projects/shot-reorder.ts";

/** Minimal shot stub — only the fields the planner reads. */
function shot(id, index, { start = null, end = null, dur = 8, scene } = {}) {
  return {
    id,
    index,
    audioStart: start,
    audioEnd: end,
    durationSeconds: dur,
    sceneNumber: scene,
  };
}

describe("planShotReorder", () => {
  it("re-flows scored shots through FIXED slots (durations resize, scenes follow slots)", () => {
    const shots = [
      shot("a", 0, { start: 0, end: 4, dur: 4, scene: 1 }),
      shot("b", 1, { start: 4, end: 10, dur: 6, scene: 1 }),
      shot("c", 2, { start: 10, end: 18, dur: 8, scene: 2 }),
    ];
    const plan = planShotReorder(shots, ["c", "a", "b"]);
    assert.deepEqual(
      plan.map((p) => [p.shotId, p.index, p.audioStart, p.audioEnd, p.durationSeconds, p.sceneNumber]),
      [
        ["c", 0, 0, 4, 4, 1], // c shrinks into the 4s slot
        ["a", 1, 4, 10, 6, 1],
        ["b", 2, 10, 18, 8, 2], // b stretches into the 8s slot, adopts scene 2
      ],
    );
  });

  it("silent projects: indexes change, shots carry their own duration + scene", () => {
    const shots = [
      shot("a", 0, { dur: 8, scene: 1 }),
      shot("b", 1, { dur: 3, scene: 2 }),
    ];
    const plan = planShotReorder(shots, ["b", "a"]);
    assert.deepEqual(
      plan.map((p) => [p.shotId, p.index, p.audioStart, p.durationSeconds, p.sceneNumber]),
      [
        ["b", 0, null, 3, 2],
        ["a", 1, null, 8, 1],
      ],
    );
  });

  it("mixed (remap-appended B-roll): scored slots re-flow, null tail keeps shot length", () => {
    const shots = [
      shot("a", 0, { start: 0, end: 5, dur: 5, scene: 1 }),
      shot("b", 1, { start: 5, end: 12, dur: 7, scene: 2 }),
      shot("bench", 2, { dur: 8 }), // appended, no range
    ];
    // Drag the benched shot into slot 0; a slides to slot 1; b lands on the bench.
    const plan = planShotReorder(shots, ["bench", "a", "b"]);
    assert.deepEqual(
      plan.map((p) => [p.shotId, p.audioStart, p.audioEnd, p.durationSeconds]),
      [
        ["bench", 0, 5, 5],
        ["a", 5, 12, 7],
        ["b", null, null, 7], // keeps the length it had, range cleared
      ],
    );
  });

  it("rejects bad permutations", () => {
    const shots = [shot("a", 0), shot("b", 1)];
    assert.throws(() => planShotReorder(shots, ["a"]), ReorderError);
    assert.throws(() => planShotReorder(shots, ["a", "a"]), ReorderError);
    assert.throws(() => planShotReorder(shots, ["a", "nope"]), ReorderError);
  });
});

describe("planRestoreOrder", () => {
  it("drops deleted ids and appends post-snapshot shots in current order", () => {
    const shots = [
      shot("new2", 0),
      shot("b", 1),
      shot("new1", 2),
      shot("a", 3),
    ];
    // Snapshot predates new1/new2 and still lists a deleted shot.
    assert.deepEqual(planRestoreOrder(shots, ["a", "deleted", "b"]), [
      "a",
      "b",
      "new2",
      "new1",
    ]);
  });
});

/*
 * THE TWO REORDER CONTROLS MUST MEAN THE SAME THING.
 *
 * `moveShot` (the up/down arrows on the workspace) used to swap `index` and
 * nothing else, while the timeline drag re-flowed shots through FIXED slots.
 * A nudged shot therefore moved position while keeping the PREVIOUS position's
 * slice of the song, kept its old `sceneNumber` across a scene boundary, and
 * left `originalShotOrder` unsnapshotted so "restore" could not undo it -- or
 * worse, a later drag snapshotted the already-nudged order as the original.
 *
 * `moveShot` now builds the swapped id list and hands it to the same planner,
 * so this asserts the property directly: a nudge is a drag of one place.
 */
describe("a nudge is a drag of one place", () => {
  const base = () => [
    shot("a", 0, { start: 0, end: 4, dur: 4, scene: 1 }),
    shot("b", 1, { start: 4, end: 10, dur: 6, scene: 1 }),
    shot("c", 2, { start: 10, end: 18, dur: 8, scene: 2 }),
  ];

  /** Exactly what `store.moveShot` computes before delegating. */
  function nudgeOrder(shots, id, dir) {
    const order = [...shots].sort((x, y) => x.index - y.index).map((s) => s.id);
    const pos = order.indexOf(id);
    const target = pos + dir;
    if (pos < 0 || target < 0 || target >= order.length) return null;
    [order[pos], order[target]] = [order[target], order[pos]];
    return order;
  }

  it("moves the SLOT's audio window and scene onto the shot, not the shot's onto the slot", () => {
    const shots = base();
    const plan = planShotReorder(shots, nudgeOrder(shots, "c", -1));
    assert.deepEqual(
      plan.map((p) => [p.shotId, p.index, p.audioStart, p.audioEnd, p.durationSeconds, p.sceneNumber]),
      [
        ["a", 0, 0, 4, 4, 1],
        // c took slot 1: b's window and b's scene, NOT the 10-18/scene-2 it
        // carried. Under the old index swap it kept 10-18 while sitting here.
        ["c", 1, 4, 10, 6, 1],
        ["b", 2, 10, 18, 8, 2],
      ],
    );
  });

  it("nudging twice equals dragging two places", () => {
    const shots = base();
    const once = planShotReorder(shots, nudgeOrder(shots, "a", 1));
    // Apply the first plan, then nudge again from the resulting order.
    const after = shots.map((s) => {
      const p = once.find((q) => q.shotId === s.id);
      return { ...s, index: p.index, audioStart: p.audioStart, audioEnd: p.audioEnd, durationSeconds: p.durationSeconds, sceneNumber: p.sceneNumber };
    });
    const twice = planShotReorder(after, nudgeOrder(after, "a", 1));
    const dragged = planShotReorder(base(), ["b", "c", "a"]);
    assert.deepEqual(
      twice.map((p) => [p.shotId, p.index, p.audioStart, p.audioEnd, p.durationSeconds, p.sceneNumber]),
      dragged.map((p) => [p.shotId, p.index, p.audioStart, p.audioEnd, p.durationSeconds, p.sceneNumber]),
      "two nudges and one drag of two places must land in the same place",
    );
  });

  it("a nudge off either end is a no-op, so the arrows never error at the ends", () => {
    const shots = base();
    assert.equal(nudgeOrder(shots, "a", -1), null);
    assert.equal(nudgeOrder(shots, "c", 1), null);
  });
});

describe("the one-place move is the Shot order proposal's, through the same planner", () => {
  it("the Director's earlier or later plans exactly what a drag of one place plans", async () => {
    /*
     * `moveShot` and its route (POST /reorder) had no caller and were deleted with P3; the Director's earlier/later
     * is the one nudge left, and it is a Shot order proposal of one move. This holds that a nudge still means a drag
     * of one place: the proposal's preview is the planner's own re-flow through the slots.
     */
    const { directorReorderOps, planShotOrderChange } = await import("@/lib/director/reorder-proposal");
    const shots = [
      shot("a", 0, { start: 0, end: 4, dur: 4, scene: 1 }),
      shot("b", 1, { start: 4, end: 10, dur: 6, scene: 1 }),
      shot("c", 2, { start: 10, end: 18, dur: 8, scene: 2 }),
    ];
    const project = { id: "p", updatedAt: "2026-11-18T10:00:00.000Z", shots };
    const ops = directorReorderOps(project, { shotId: "c", direction: "earlier" });
    assert.deepEqual(ops, [{ op: "move", shot: "c", index: 1 }]);
    const plan = planShotOrderChange(project, ops);
    assert.equal(plan.ok, true, plan.error);
    assert.deepEqual(
      plan.preview.shots.map((row) => [row.id, row.index, row.audioStart, row.audioEnd, row.durationSeconds, row.sceneNumber]),
      planShotReorder(shots, ["a", "c", "b"]).map((p) => [p.shotId, p.index, p.audioStart, p.audioEnd, p.durationSeconds, p.sceneNumber]),
    );
    assert.throws(() => directorReorderOps(project, { shotId: "a", direction: "earlier" }), /already at this end/);
  });
});
