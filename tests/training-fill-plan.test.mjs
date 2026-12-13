/**
 * FILL THE SET (owner 2026-11-12): which frames of the starter pack's rendered takes a press adds, and which
 * are kept to test. Pure; the Add sheet shows every one before anything is added (tests/lab-train-tab.test.mjs).
 *
 * Break-tested 2026-11-12, each seen red, reverted: frames handed out take by take instead of a round at a
 * time (the every-take-first test red); the hold-outs ignoring what the set already holds out (the
 * held-out test red).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { trainingFillPlan, trainingFillTakeId, TRAINING_FILL_HOLD_OUT } = await import("@/lib/training/training-fill-plan");

const PACK = ["turnaround", "back-to-front", "side-to-front", "laughing", "talking", "surprised", "over-shoulder", "arms", "walking", "look-1", "look-2"];
const takes = (ids) => ids.map((id, index) => ({ runId: `run-${index}`, tags: ["starter-pack", "pack-2374ec7aa64a", id] }));
const items = (train, heldOut = 0, dropped = 0) => [
  ...Array.from({ length: train }, () => ({ role: "train" })),
  ...Array.from({ length: heldOut }, () => ({ role: "held-out" })),
  ...Array.from({ length: dropped }, () => ({ role: "dropped" })),
];

test("Bandwidth's set of 11 middle frames is filled to 30 plus 3 to test from her 11 takes, every take giving one frame before any gives two", () => {
  const plan = trainingFillPlan({ takes: takes(PACK), items: items(11) });
  assert.equal(plan.goal, 30 + TRAINING_FILL_HOLD_OUT);
  assert.equal(plan.current, 11);
  assert.equal(plan.adding, 22);
  assert.equal(plan.short, 0);
  assert.deepEqual(plan.entries.map((entry) => entry.count), PACK.map(() => 2), "two from each take, not five from the first");
  assert.equal(plan.holdingOut, 3);
  const heldFrom = plan.entries.filter((entry) => entry.holdOut > 0).map((entry) => entry.takeId);
  assert.deepEqual(heldFrom, ["turnaround", "laughing", "over-shoulder"], "one angle, one expression, one move kept to test");
  assert.deepEqual(plan.entries.find((entry) => entry.takeId === "turnaround").prefer.slice(0, 2), [2, 6], "the three-quarter views first");
});

test("a short pack says how short; a full set adds nothing; dropped pictures do not count and held-out ones are not held out twice", () => {
  const few = trainingFillPlan({ takes: takes(["turnaround", "laughing", "walking"]), items: items(2) });
  assert.equal(few.adding, 5 + 3 + 3, "every frame the three takes offer");
  assert.equal(few.short, 33 - 2 - 11);
  assert.equal(trainingFillPlan({ takes: takes(PACK), items: items(30, 3) }).adding, 0);
  assert.equal(trainingFillPlan({ takes: takes(PACK), items: items(11, 0, 5) }).current, 11, "dropped pictures are not in the set's count");
  assert.equal(trainingFillPlan({ takes: takes(PACK), items: items(9, 2) }).holdingOut, 1, "two are held out already: one more");
});

test("a take is named by its pack tag; a take from elsewhere still gives frames", () => {
  assert.equal(trainingFillTakeId(["starter-pack", "pack-x", "look-2"]), "look-2");
  assert.equal(trainingFillTakeId(["mine"]), null);
  const plan = trainingFillPlan({ takes: [{ runId: "other", tags: ["mine"] }], items: items(31) });
  assert.deepEqual(plan.entries.map((entry) => [entry.runId, entry.count]), [["other", 2]]);
});
