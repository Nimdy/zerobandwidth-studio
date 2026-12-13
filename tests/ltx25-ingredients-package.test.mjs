/**
 * The ltx25-ingredients package compiles against the real catalog and the real
 * models on disk.
 *
 * This is the cheap half of validating a cross-version adapter, and it must pass
 * before any GPU time is spent. It proves the pins match the bytes, the declared
 * slots address nodes that exist, and every model the graph names is present and
 * hashes to what the manifest claims. If any of that is wrong, a render would
 * discover it after loading 21GB — or worse, would not discover it at all and
 * would produce a take whose provenance is a fiction.
 *
 * What it deliberately does NOT prove: that a 2.3 IC-LoRA produces coherent
 * output on the 2.5 transformer. Lightricks says most carry over and asks for
 * validation; only a render answers that, and only through the orchestrator.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const {
  LTX25_INGREDIENTS_PACKAGE_ID,
  LTX25_INGREDIENTS_PACKAGE_REVISION,
  LTX25_INGREDIENTS_DECLARED_SLOTS,
  LTX25_INGREDIENTS_MODEL_DEPENDENCIES,
} = await import("@/lib/comfy/ltx25-ingredients-package");

/** A realistic full binding set at the vendor's own stage-1 baseline. */
const BINDINGS = [
  { slotId: "prompt", value: "Reference sheet: two panels.\n\nGenerated video: they stand still." },
  { slotId: "negativePrompt", value: "text, watermark, split screen, grid, contact sheet" },
  { slotId: "referenceSheet", value: "sheet.png" },
  { slotId: "referenceImage", value: "start.png" },
  { slotId: "seed", value: 424242 },
  // 960x544 is the LTX 2.5 card's own stage-1 example, not a stretch. Both
  // dimensions divisible by 32, as 2.5 requires.
  { slotId: "width", value: 960 },
  { slotId: "height", value: 544 },
  { slotId: "fps", value: 24 },
  { slotId: "durationSeconds", value: 4 },
  { slotId: "icLoraStrength", value: 1.0 },
  // Declared 2026-08-18. Values deliberately DIFFER from the template's own 0.7
  // and 18 so "the bound values actually reach the graph" can tell a real write
  // apart from the baked literal — the bug being fixed was a silent drop that
  // left the template value in place and looked identical to a successful bind.
  { slotId: "keyframeStrength", value: 0.95 },
  { slotId: "inputCompression", value: 30 },
  // Deliberately NOT the template's 1536: this slot is derived from the render
  // geometry now, so a fixture that matched the literal could not tell a real
  // write apart from the baked value.
  { slotId: "referenceLongestSide", value: 1920 },
  { slotId: "outputPrefix", value: "validation/ltx25-ingredients" },
];

test("the package compiles at the pinned revision with every slot bound", async () => {
  const compilation = await compileWorkflowPackage({
    artifactId: LTX25_INGREDIENTS_PACKAGE_ID,
    expectedRevisionId: LTX25_INGREDIENTS_PACKAGE_REVISION,
    bindings: BINDINGS,
  });
  assert.ok(compilation, "the package must compile");
  assert.ok(compilation.workflow, "compilation must produce a submittable graph");
});

test("a wrong revision is refused rather than compiled", async () => {
  // The pin is the point: if the bytes drift, the package must refuse rather
  // than render something the receipt would describe incorrectly.
  await assert.rejects(
    () =>
      compileWorkflowPackage({
        artifactId: LTX25_INGREDIENTS_PACKAGE_ID,
        expectedRevisionId: `${LTX25_INGREDIENTS_PACKAGE_ID}@sha256:${"0".repeat(64)}`,
        bindings: BINDINGS,
      }),
    /revision mismatch/i,
  );
});

test("every declared slot addresses a node that exists in the graph", async () => {
  const compilation = await compileWorkflowPackage({
    artifactId: LTX25_INGREDIENTS_PACKAGE_ID,
    expectedRevisionId: LTX25_INGREDIENTS_PACKAGE_REVISION,
    bindings: BINDINGS,
  });
  const graph = compilation.workflow;
  for (const slot of LTX25_INGREDIENTS_DECLARED_SLOTS) {
    const [nodeId, section, input] = slot.path;
    assert.ok(graph[nodeId], `slot ${slot.id} addresses missing node ${nodeId}`);
    assert.ok(
      graph[nodeId][section] && input in graph[nodeId][section],
      `slot ${slot.id} addresses missing input ${nodeId}.${section}.${input}`,
    );
  }
});

test("the bound values actually reach the graph", async () => {
  // A declared slot that compiles but does not carry its value is the worst
  // outcome: the receipt records an intent the graph never received. This is the
  // shape of the bug that made every 2.5 render report null geometry.
  const compilation = await compileWorkflowPackage({
    artifactId: LTX25_INGREDIENTS_PACKAGE_ID,
    expectedRevisionId: LTX25_INGREDIENTS_PACKAGE_REVISION,
    bindings: BINDINGS,
  });
  const graph = compilation.workflow;
  const at = (path) => path.reduce((node, key) => node?.[key], graph);
  const byId = new Map(LTX25_INGREDIENTS_DECLARED_SLOTS.map((s) => [s.id, s]));

  for (const binding of BINDINGS) {
    const slot = byId.get(binding.slotId);
    assert.ok(slot, `${binding.slotId} is not a declared slot`);
    assert.equal(
      at(slot.path),
      binding.value,
      `${binding.slotId} did not reach ${slot.path.join(".")}`,
    );
  }
});

test("the reference sheet and the start frame are separate inputs", async () => {
  // Conflating them was the first bug in the hand-built attempt. The sheet
  // carries identity; the start frame carries composition. They must land on
  // different LoadImage nodes or one silently overwrites the other.
  const sheet = LTX25_INGREDIENTS_DECLARED_SLOTS.find((s) => s.id === "referenceSheet");
  const start = LTX25_INGREDIENTS_DECLARED_SLOTS.find((s) => s.id === "referenceImage");
  assert.ok(sheet && start);
  assert.notEqual(
    sheet.path[0],
    start.path[0],
    "the sheet and the start frame must bind to different nodes",
  );
});

test("the IC-LoRA is pinned in the model manifest and wired to the loader", async () => {
  const lora = LTX25_INGREDIENTS_MODEL_DEPENDENCIES.find((a) => a.role === "ic-lora");
  assert.ok(lora, "the Ingredients IC-LoRA must be a pinned model dependency");
  assert.match(lora.locator, /ltx-2\.5-22b-ic-lora-ingredients/);
  assert.equal(lora.sha256.length, 64, "the adapter must be hash-pinned, not named only");
  assert.deepEqual(
    lora.uses.map((u) => `${u.nodeId}:${u.classType}`),
    ["2001:LTXICLoRALoaderModelOnly"],
    "the adapter must be consumed by the IC-LoRA loader and nowhere else",
  );
});

test("no separate distilled LoRA is loaded — the 2.5 transformer already contains it", async () => {
  // The 2.3 Ingredients graph chains CheckpointLoader -> distilled LoRA ->
  // IC-LoRA. Carrying that habit forward would double-apply a distillation the
  // 2.5 weights already have.
  const distilled = LTX25_INGREDIENTS_MODEL_DEPENDENCIES.filter(
    (a) => /distilled-lora/.test(a.locator),
  );
  assert.deepEqual(distilled, [], "2.5 must not load a separate distilled LoRA");
});
