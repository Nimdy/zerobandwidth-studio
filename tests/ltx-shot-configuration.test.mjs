import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ref } from "./helpers.mjs";

import { projectLtxShotConfiguration } from "@/lib/projects/ltx-shot-configuration";
import { readLtxShotWorkflowPackage } from "@/lib/projects/ltx-shot-package-server";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";

const verifiedPackage = await readLtxShotWorkflowPackage();

test("the Canvas projection depends on a narrow client-safe contract, not the server Run snapshot", () => {
  const projection = readFileSync("lib/projects/ltx-shot-configuration.ts", "utf8");
  const contract = readFileSync("lib/projects/ltx-reference-contract.ts", "utf8");
  assert.doesNotMatch(projection, /ltx-reference-snapshot/);
  assert.match(projection, /ltx-reference-contract/);
  assert.doesNotMatch(contract, /from\s+["']node:/);
  assert.doesNotMatch(contract, /from\s+["']server-only["']/);
  assert.doesNotMatch(contract, /@\/lib\/comfy\/template-parity/);
});

function project(overrides = {}) {
  return projectLtxShotConfiguration(verifiedPackage, {
    projectSlug: "signal-film",
    shotLabel: "Hero Close Up",
    prompt: "RAW prompt; do not compose [this] or add a camera phrase.",
    seed: 4242,
    keyframe: ref("hero.png", "keyframes"),
    // The 2.5 render values. Omitting them makes the projection fail closed by
    // design — a panel that showed a value the render did not receive is the
    // defect this contract exists to prevent.
    ltx25: {
      renderWidth: 960,
      renderHeight: 512,
      canvasWidth: 1536,
      canvasHeight: 864,
      fps: 24,
      durationSeconds: 6,
      negativePrompt: "blurry",
      keyframeStrength: 0.7,
      inputCompression: 18,
      referenceLongestSide: 1536,
    },
    ...overrides,
  });
}

test("the server reader verifies and serializes the pinned sovereign package", () => {
  assert.equal(verifiedPackage.state, "verified");
  assert.equal(verifiedPackage.id, "ltx25-i2v");
  assert.match(verifiedPackage.revisionId, /^ltx25-i2v@sha256:[a-f0-9]{64}$/);
  assert.equal(verifiedPackage.rawSha256.length, 64);
  assert.deepEqual(
    verifiedPackage.capabilityAudit.map((item) => [item.id, item.state]),
    [
      ["i2v-start-frame", "declared-slot"],
      ["exact-motion-prompt", "declared-slot"],
      ["output-geometry", "declared-slot"],
      ["take-length", "declared-slot"],
      ["joint-audio", "workflow-owned"],
      ["sampler-recipe", "workflow-owned"],
      ["semantic-subshots", "app-planning"],
      ["v2v-union-control", "reference-only"],
      ["first-last-frame", "not-declared"],
      ["id-lora", "not-declared"],
      ["spatial-temporal-upscale", "not-declared"],
    ],
  );
  assert.deepEqual(
    verifiedPackage.declaredSlots.map((slot) => slot.id),
    [
      "prompt", "negativePrompt", "referenceImage", "seed",
      "width", "height", "durationSeconds", "fps",
      "keyframeStrength", "inputCompression", "referenceLongestSide", "outputPrefix",
    ],
  );
});

test("the Recipe projects every declared slot without rewriting user input", () => {
  const configuration = project();
  assert.equal(configuration.state, "ready");
  assert.equal(configuration.readyToQueue, true);
  const v2v = configuration.capabilityAudit.find((item) => item.id === "v2v-union-control");
  assert.equal(v2v.state, "reference-only");
  assert.match(v2v.evidence, /declares no source-video, depth, pose or edge slot/i);
  assert.match(
    configuration.capabilityAudit.find((item) => item.id === "semantic-subshots").evidence,
    /storytelling decision rather than a workaround/i,
  );
  // Twelve, not four. 2.3 exposed prompt/reference/seed/prefix because its graph
  // owned everything else; 2.5 declares geometry, take length, frame rate, the
  // negative prompt and the keyframe craft dials as real slots.
  assert.deepEqual(
    configuration.slots.map((slot) => [slot.id, slot.binding.mode]),
    [
      ["prompt", "editable"],
      // EDITABLE. It was "system" with a note promising the producer that "any
      // shot override" reached the render — while the only control that could
      // set an override sat behind a hardcoded `false`. On 2.3 a frozen negative
      // was almost defensible (it was baked into the graph); on 2.5 it is a
      // declared slot, so a per-shot negative is a capability the model has and
      // the panel simply did not offer.
      ["negativePrompt", "editable"],
      ["referenceImage", "system"],
      ["seed", "editable"],
      ["width", "system"],
      ["height", "system"],
      ["durationSeconds", "system"],
      ["fps", "system"],
      ["keyframeStrength", "editable"],
      ["inputCompression", "editable"],
      ["referenceLongestSide", "system"],
      ["outputPrefix", "system"],
    ],
  );

  const byId = Object.fromEntries(configuration.slots.map((slot) => [slot.id, slot]));
  assert.equal(
    byId.prompt.binding.value,
    "RAW prompt; do not compose [this] or add a camera phrase.",
  );
  assert.equal(byId.seed.binding.value, 4242);
  assert.equal(byId.referenceImage.binding.value, "output:keyframes/hero.png");
  assert.match(byId.referenceImage.binding.note, /current keyframe candidate/i);
  assert.match(byId.referenceImage.binding.note, /Run-owned input copy/i);
  assert.match(byId.referenceImage.binding.note, /SHA-256 and byte length/i);
  assert.match(byId.referenceImage.binding.note, /before submission and adoption/i);
  assert.equal(
    byId.outputPrefix.binding.value,
    "video/signal-film/hero-close-up_ltx_reference",
  );
});

test("missing system input keeps the exact Recipe visible but not queueable", () => {
  const configuration = project({ keyframe: null });
  assert.equal(configuration.state, "ready");
  assert.equal(configuration.readyToQueue, false);
  const image = configuration.slots.find((slot) => slot.id === "referenceImage");
  assert.equal(image.binding.ready, false);
  assert.equal(image.binding.value, "No keyframe selected");
});

test("only safe nonblank prompt bytes make the LTX Recipe queue-ready", () => {
  for (const prompt of ["", " \t\r\n ", "bad\0prompt", "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1)]) {
    const configuration = project({ prompt });
    assert.equal(configuration.state, "ready");
    assert.equal(configuration.readyToQueue, false, JSON.stringify(prompt));
    const binding = configuration.slots.find((slot) => slot.id === "prompt").binding;
    assert.equal(binding.value, prompt);
    assert.equal(binding.ready, false);
  }

  const exact = "  Subject moves.\r\nCamera holds.  ";
  const configuration = project({ prompt: exact });
  assert.equal(configuration.state, "ready");
  assert.equal(configuration.readyToQueue, true);
  const binding = configuration.slots.find((slot) => slot.id === "prompt").binding;
  assert.equal(binding.value, exact);
  assert.equal(binding.ready, true);
});

test("unverified or structurally changed packages fail closed instead of rendering a partial form", () => {
  const unavailable = projectLtxShotConfiguration(
    { state: "unavailable", id: "ltx25-i2v", message: "hash mismatch" },
    {
      projectSlug: "p",
      shotLabel: "Shot",
      prompt: "Prompt",
      seed: 1,
      keyframe: ref(),
    },
  );
  assert.equal(unavailable.state, "unavailable");
  assert.match(unavailable.message, /hash mismatch/);

  assert.equal(verifiedPackage.state, "verified");
  const slots = verifiedPackage.declaredSlots;
  const variants = [
    slots.slice(0, -1),
    [...slots, { ...slots[0], id: "mystery" }],
    [slots[0], slots[0], slots[1], slots[2]],
    slots.map((slot) =>
      slot.id === "seed" ? { ...slot, valueKind: "text" } : slot,
    ),
    slots.map((slot) =>
      slot.id === "prompt" ? { ...slot, path: ["wrong", "inputs", "text"] } : slot,
    ),
  ];
  for (const declaredSlots of variants) {
    const configuration = projectLtxShotConfiguration(
      { ...verifiedPackage, declaredSlots },
      {
        projectSlug: "p",
        shotLabel: "Shot",
        prompt: "Prompt",
        seed: 1,
        keyframe: ref(),
      },
    );
    assert.equal(configuration.state, "invalid");
    assert.match(configuration.message, /Rendering is disabled/i);
  }
});

test("the two-stage lane's capability audit describes the two-stage lane", async () => {
  /*
   * It ALIASED the single-stage audit, on the reasoning that both lanes make the
   * same capability claims. They do, for every row but two, and those two are
   * exactly what a producer reads to understand the lane they picked. The panel
   * contradicted itself on one screen: the fixed-facts box said "TWO-STAGE
   * decode: sampled at half the requested size, then upscaled 2x and refined",
   * and the audit directly beneath it said the geometry is "Single-stage: the
   * latent decodes 1:1" and that upscaling layers are not declared because
   * "it is single-stage ... A two-stage lane would be a separate package with
   * its own evidence."
   */
  const { ltxShotCapabilityAudit } = await import("@/lib/projects/ltx-shot-configuration");
  const row = (pkg, id) => ltxShotCapabilityAudit(pkg).find((item) => item.id === id);

  const single = row("ltx25-i2v", "spatial-temporal-upscale");
  const two = row("ltx25-i2v-two-stage", "spatial-temporal-upscale");
  assert.equal(single.state, "not-declared", "the single-stage lane genuinely does not upscale");
  assert.equal(two.state, "workflow-owned", "the two-stage lane does, and must say so");
  assert.match(two.evidence, /stage 2 upscales/i);
  assert.doesNotMatch(
    two.evidence,
    /it is single-stage|does not use them/i,
    "the two-stage lane must not inherit the single-stage denial",
  );

  const geometry = row("ltx25-i2v-two-stage", "output-geometry");
  assert.match(geometry.evidence, /multiples of 64/, "its axes are /64, not /32");
  assert.doesNotMatch(geometry.evidence, /Single-stage/i);

  // Every other row is deliberately shared: same model, same conditioning
  // channel, same producer contract. Only topology differs.
  const shared = (pkg) => ltxShotCapabilityAudit(pkg)
    .filter((r) => r.id !== "output-geometry" && r.id !== "spatial-temporal-upscale")
    .map((r) => `${r.id}:${r.state}`)
    .sort();
  assert.deepEqual(shared("ltx25-i2v-two-stage"), shared("ltx25-i2v"));
});
