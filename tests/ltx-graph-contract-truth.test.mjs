import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  LTX25_GRAPH_CONTRACT,
} from "@/lib/projects/ltx-recovery-lane";
import { LTX25_I2V_DECLARED_SLOTS } from "@/lib/comfy/ltx25-i2v-package";

/**
 * These contracts are hand-written constants that the UI prints to the producer as
 * statements of fact ("the template renders 960x544 at 24fps"). Nothing previously
 * tied them to the templates they describe, so the 2.3 one drifted into claiming
 * things that stopped being true — most damagingly that a producer's duration "was
 * not submitted as a graph change", which is false on the 2.5 lane.
 *
 * A hand copy is acceptable; an UNCHECKED hand copy is not.
 */

async function graph(file) {
  return JSON.parse(await readFile(file, "utf8"));
}


test("the 2.5 contract matches the bytes of templates/ltx25-i2v.json", async () => {
  const g = await graph("templates/ltx25-i2v.json");
  const c = LTX25_GRAPH_CONTRACT;
  assert.equal(g["1016"].inputs.width, c.width);
  assert.equal(g["1016"].inputs.height, c.height);
  assert.equal(g["1014"].inputs.value, c.fps);
});

test("the 2.5 contract claims exactly the slots the package declares", () => {
  // If these drift, the UI tells the producer they control something they do not,
  // or hides something they do. Both are worse than an error.
  assert.deepEqual(
    [...LTX25_GRAPH_CONTRACT.mutableSlots].sort(),
    LTX25_I2V_DECLARED_SLOTS.map((slot) => slot.id).sort(),
  );
});

test("the lane claims no fixed take", () => {
  // The 2.3 contract asserted 121 frames / 5.04s / 960x544 as facts. That whole
  // contract is deleted with the package. What remains must claim neither a frame
  // count nor a duration: the graph derives frames from duration x fps, and the
  // duration is a producer-set declared slot.
  assert.ok(!("frames" in LTX25_GRAPH_CONTRACT));
  assert.ok(!("durationSeconds" in LTX25_GRAPH_CONTRACT));
  assert.ok(LTX25_GRAPH_CONTRACT.mutableSlots.includes("durationSeconds"));
});
