import { test } from "node:test";
import assert from "node:assert/strict";

import { buildKeyframe } from "@/lib/comfy/pipeline-builder";
import {
  assertTemplateParity,
  sha256Hex,
  stableJsonSha256,
} from "@/lib/comfy/template-parity";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import { assertWorkflowModelManifestMatchesGraph } from "@/lib/comfy/workflow-model-dependencies";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";

const Z_IMAGE_TURBO_SHA256 =
  "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4";

const bindings = {
  prompt: "A documentary portrait under soft window light.",
  seed: 42,
  width: 768,
  height: 448,
  outputPrefix: "keyframes/parity/z-image",
};

test("buildKeyframe changes the exact 10-node Z-Image source only at its five Declared Slots", async () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find(
    (artifact) => artifact.id === "z-image-turbo",
  );
  assert.ok(entry);
  const source = await readWorkflowCatalogSource("z-image-turbo");

  assert.equal(entry.operationalStatus, "sovereign");
  assert.equal(entry.expectedRawSha256, Z_IMAGE_TURBO_SHA256);
  assert.equal(source.rawSha256, Z_IMAGE_TURBO_SHA256);
  assert.equal(sha256Hex(source.rawBytes), Z_IMAGE_TURBO_SHA256);
  assert.equal(Object.keys(source.parsed).length, 10);
  assert.deepEqual(entry.declaredSlots, [
    {
      id: "prompt",
      label: "Prompt",
      path: ["57:27", "inputs", "text"],
      valueKind: "text",
      description: "Exact prompt text supplied to Z-Image Turbo.",
    },
    {
      id: "seed",
      label: "Seed",
      path: ["57:3", "inputs", "seed"],
      valueKind: "integer",
      description: "Safe integer noise seed supplied to the sampler.",
    },
    {
      id: "width",
      label: "Width",
      path: ["57:13", "inputs", "width"],
      valueKind: "integer",
      description: "Output width in pixels.",
    },
    {
      id: "height",
      label: "Height",
      path: ["57:13", "inputs", "height"],
      valueKind: "integer",
      description: "Output height in pixels.",
    },
    {
      id: "outputPrefix",
      label: "Output prefix",
      path: ["9", "inputs", "filename_prefix"],
      valueKind: "text",
      description: "ComfyUI filename prefix for the generated image.",
    },
  ]);
  assert.ok(Object.isFrozen(entry.declaredSlots));
  assert.ok(entry.declaredSlots.every(Object.isFrozen));
  assert.ok(entry.declaredSlots.every((slot) => Object.isFrozen(slot.path)));
  assert.deepEqual(entry.declaredArtifacts, [
    {
      id: "generated-image",
      direction: "output",
      mediaKind: "image",
      cardinality: "one",
      description: "Generated keyframe image emitted by the workflow.",
    },
  ]);
  assert.ok(Object.isFrozen(entry.declaredArtifacts));
  assert.ok(entry.declaredArtifacts.every(Object.isFrozen));

  const built = buildKeyframe(source.parsed, bindings);
  const paritySlots = entry.declaredSlots.map((slot) => ({
    name: slot.id,
    path: slot.path,
    expected: bindings[slot.id],
  }));
  assert.doesNotThrow(() =>
    assertTemplateParity(source.parsed, built, paritySlots),
  );
  for (const slot of entry.declaredSlots) {
    assert.notDeepEqual(
      valueAtPath(source.parsed, slot.path),
      valueAtPath(built, slot.path),
      `${slot.id} must exercise a real substitution`,
    );
  }
  assert.equal(Object.keys(source.parsed).length, 10);
});

test("the generic compiler accepts the exact sovereign production Z-Image package", async () => {
  const compilation = await compileWorkflowPackage({
    artifactId: "z-image-turbo",
    expectedRevisionId: `z-image-turbo@sha256:${Z_IMAGE_TURBO_SHA256}`,
    bindings: Object.entries(bindings).map(([slotId, value]) => ({ slotId, value })),
  });

  assert.equal(compilation.artifactId, "z-image-turbo");
  assert.equal(
    compilation.revisionId,
    `z-image-turbo@sha256:${Z_IMAGE_TURBO_SHA256}`,
  );
  assert.equal(compilation.receipt.sourceSha256, Z_IMAGE_TURBO_SHA256);
  assert.equal(
    compilation.receipt.sourceGraphSha256,
    stableJsonSha256(compilation.sourceWorkflow),
  );
  assert.equal(
    compilation.receipt.submittedGraphSha256,
    stableJsonSha256(compilation.workflow),
  );
  assert.deepEqual(
    compilation.receipt.slots.map(({ name, expected }) => [name, expected]),
    Object.entries(bindings),
  );
  assert.doesNotThrow(() =>
    assertTemplateParity(
      compilation.sourceWorkflow,
      compilation.workflow,
      compilation.receipt.slots,
    ),
  );
});

test("the sovereign Z-Image package binds every loader to exact local model bytes", async () => {
  const source = await readWorkflowCatalogSource("z-image-turbo");
  assert.ok(source.modelManifest);
  assert.deepEqual(
    assertWorkflowModelManifestMatchesGraph(source.modelManifest, source.parsed),
    source.modelManifest,
  );
  assert.deepEqual(
    source.modelManifest.artifacts,
    [
      {
        role: "diffusion-model",
        locator: "diffusion_models/z_image_turbo_bf16.safetensors",
        byteLength: 12_309_866_400,
        sha256: "2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6",
        uses: [
          { nodeId: "57:28", classType: "UNETLoader", input: "unet_name" },
        ],
      },
      {
        role: "text-encoder",
        locator: "text_encoders/qwen_3_4b.safetensors",
        byteLength: 8_044_982_048,
        sha256: "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a",
        uses: [
          { nodeId: "57:30", classType: "CLIPLoader", input: "clip_name" },
        ],
      },
      {
        role: "vae",
        locator: "vae/ae.safetensors",
        byteLength: 335_304_388,
        sha256: "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38",
        uses: [
          { nodeId: "57:29", classType: "VAELoader", input: "vae_name" },
        ],
      },
    ],
  );

  const compilation = await compileWorkflowPackage({
    artifactId: "z-image-turbo",
    expectedRevisionId: `z-image-turbo@sha256:${Z_IMAGE_TURBO_SHA256}`,
    bindings: Object.entries(bindings).map(([slotId, value]) => ({ slotId, value })),
  });
  assert.equal(
    compilation.modelManifest?.manifestSha256,
    source.modelManifest.manifestSha256,
  );
});

function valueAtPath(root, path) {
  return path.reduce((value, segment) => value[segment], root);
}
