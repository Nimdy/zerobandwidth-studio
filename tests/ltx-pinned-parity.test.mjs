import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertPinnedLtxReferenceParity,
  ltxReferenceSlots,
} from "@/lib/comfy/ltx-reference-lane";

/**
 * THE PINNED-PARITY REGRESSION.
 *
 * The pinned-source reconstruction used to reach into LTX 2.3 node ids
 * 2483/2004/4832/4852 by hand. On a 2.5 graph those nodes do not exist, so a
 * bare try/catch turned the TypeError into "Pinned LTX source slot structure is
 * missing or malformed".
 *
 * That throw lands AFTER the ComfyUI POST, while writing the submission receipt,
 * so the worker parked the run as submissionReceiptPending and returned — taking
 * its heartbeat with it. The lease lapsed, a successor re-claimed and hit the
 * same throw, indefinitely: attempts climbing past 59, last_error null, the
 * receipt frozen at submitted-graph, and a correctly rendered clip never
 * adopted. Every 2.5 render hit it.
 *
 * The check is now driven by the SLOT LIST, so a graph that renumbers its nodes
 * or binds a different number of slots cannot silently fall off it again.
 */
test("the lane reconstructs its own pinned source graph, and rejects any undeclared edit", async () => {
  const params = {
    prompt: "a slow push toward the singer",
    referenceImageName: "kf.png",
    seed: 4242,
    outputPrefix: "video/demo/shot-01_ltx_reference",
  };
  const timing = { width: 960, height: 512, fps: 24, durationSeconds: 6 };
  const source = JSON.parse(await readFile("templates/ltx25-i2v.json", "utf8"));
  const slots = ltxReferenceSlots(params, timing);

  // Compile exactly as the lane does: pinned source + declared substitutions.
  const submitted = structuredClone(source);
  for (const slot of slots) {
    let node = submitted;
    for (const part of slot.path.slice(0, -1)) node = node[part];
    node[slot.path.at(-1)] = slot.expected;
  }
  assert.doesNotThrow(() => assertPinnedLtxReferenceParity(submitted, slots));

  // Any value altered after compile must still be caught.
  const tampered = structuredClone(submitted);
  const seed = slots.find((s) => s.name === "seed");
  let target = tampered;
  for (const part of seed.path.slice(0, -1)) target = target[part];
  target[seed.path.at(-1)] = 999_999;
  assert.throws(() => assertPinnedLtxReferenceParity(tampered, slots));
});
