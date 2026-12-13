/**
 * EVERY SLOT A LANE BINDS HAS ITS SOURCE LITERAL (2026-09-25).
 *
 * The receipt check rebuilds the pinned graph by writing each bound slot's
 * SOURCE literal back over the submitted graph. A slot with no literal throws,
 * and it throws while writing the submission receipt, after the ComfyUI POST:
 * the clip renders, is never adopted, and a successor re-claims the Run every
 * 30 s forever. It has happened three times: on every 2.5 render, on the
 * Ingredients call site, and on the bridge, whose end-frame resize slot
 * (e77acd7a) never got a literal, so no bridge Run could finish for two days.
 *
 * So each lane package's OWN pinned template, at rest, must pass its own parity
 * check with every slot the lane can bind.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { LTX_PACKAGE_IDS } from "@/lib/comfy/ltx-package-selection";
import { assertPinnedLtxReferenceParity, ltxLaneParityExpectation } from "@/lib/comfy/ltx-reference-lane";

function valueAt(graph, path) {
  return path.reduce((node, key) => (node == null ? undefined : node[key]), graph);
}

test("each lane package's pinned template passes its own parity check with every slot the lane binds", () => {
  const checked = [];
  for (const packageId of LTX_PACKAGE_IDS) {
    const file = `templates/${packageId}.json`;
    let expectation;
    try {
      expectation = ltxLaneParityExpectation(packageId);
    } catch {
      continue; /* not a lane package: nothing to reconstruct */
    }
    assert.ok(existsSync(file), `${packageId} is a lane package with no template at ${file}`);
    const template = JSON.parse(readFileSync(file, "utf8"));
    const slots = [...expectation.required, ...expectation.optional]
      .map((slot) => ({ name: slot.name, path: slot.path, expected: valueAt(template, slot.path) }));
    assert.doesNotThrow(
      () => assertPinnedLtxReferenceParity(template, slots, packageId),
      `${packageId}: a slot the lane binds has no source literal, or its literal is not the template's`,
    );
    checked.push(packageId);
  }
  assert.ok(checked.includes("ltx25-i2v-bridge"), "the bridge is checked");
  assert.ok(checked.length >= 6, `only ${checked.length} lane packages were checked`);
});
