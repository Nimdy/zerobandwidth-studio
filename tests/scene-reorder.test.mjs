import { test } from "node:test";
import assert from "node:assert/strict";
import { planSceneReorder, remapSceneRecord, ReorderError } from "@/lib/projects/shot-reorder";

const shot = (id, sceneNumber, index) => ({ id, sceneNumber, index, durationSeconds: 4, audioStart: null, audioEnd: null });

// Scenes 1 (shots a,b), 2 (c,d), 3 (e) in timeline order.
const SHOTS = [shot("a", 1, 0), shot("b", 1, 1), shot("c", 2, 2), shot("d", 2, 3), shot("e", 3, 4)];

test("moving scene 2 to the front renumbers 2→1, 1→2, 3→3", () => {
  const { remap } = planSceneReorder(SHOTS, [2, 1, 3]);
  assert.equal(remap.get(2), 1);
  assert.equal(remap.get(1), 2);
  assert.equal(remap.get(3), 3);
});

test("the new shot order follows the new scene order (scene 2's shots first)", () => {
  const { orderedShotIds } = planSceneReorder(SHOTS, [2, 1, 3]);
  assert.deepEqual(orderedShotIds, ["c", "d", "a", "b", "e"]); // scene2(c,d) → scene1(a,b) → scene3(e)
});

test("ungrouped shots (scene 0) sort LAST regardless of order", () => {
  const withUngrouped = [...SHOTS, shot("z", 0, 5)];
  const { orderedShotIds } = planSceneReorder(withUngrouped, [3, 2, 1]);
  assert.equal(orderedShotIds[orderedShotIds.length - 1], "z");
});

test("a scene's per-scene map follows it to the new number", () => {
  const { remap } = planSceneReorder(SHOTS, [2, 1, 3]);
  const cast = { "1": "nova", "2": "zero", "3": "bandwidth" };
  const remapped = remapSceneRecord(cast, remap);
  assert.equal(remapped["1"], "zero"); // scene 2's cast (zero) is now scene 1
  assert.equal(remapped["2"], "nova"); // scene 1's cast (nova) is now scene 2
  assert.equal(remapped["3"], "bandwidth");
});

test("remapSceneRecord passes through undefined + leaves unmapped keys", () => {
  assert.equal(remapSceneRecord(undefined, new Map()), undefined);
  assert.deepEqual(remapSceneRecord({ "5": "x" }, new Map([[1, 2]])), { "5": "x" });
});

test("a non-permutation order is rejected", () => {
  assert.throws(() => planSceneReorder(SHOTS, [1, 2]), ReorderError); // missing scene 3
  assert.throws(() => planSceneReorder(SHOTS, [1, 2, 2]), ReorderError); // dup
  assert.throws(() => planSceneReorder(SHOTS, [1, 2, 4]), ReorderError); // 4 doesn't exist
});

test("identity order is a valid no-op plan (remap maps each scene to itself)", () => {
  const { remap } = planSceneReorder(SHOTS, [1, 2, 3]);
  assert.ok([...remap.entries()].every(([o, n]) => o === n));
});
