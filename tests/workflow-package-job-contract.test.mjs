import { test } from "node:test";
import assert from "node:assert/strict";

const contract = await import("@/lib/projects/workflow-package-job-contract");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");

const SHA = "a".repeat(64);
const valid = {
  contractVersion: 1,
  evidenceEpoch: "generation-receipt-v1:2026-07-13",
  resource: {
    type: "item",
    id: "item-123",
    sourceSnapshot: {
      id: "item-123",
      type: "prop",
      name: "Glass telephone",
      description: "A clear glass telephone.",
    },
    sourceSha256: "b".repeat(64),
  },
  intent: {
    description: "A clear glass telephone.",
    requestedSeed: 42,
  },
  recipe: { id: "item-reference", version: "1" },
  package: {
    artifactId: "z-image-turbo",
    expectedRevisionId: `z-image-turbo@sha256:${SHA}`,
  },
  bindings: [
    { slotId: "prompt", value: "A clear glass telephone." },
    { slotId: "seed", value: 42 },
    { slotId: "outputPrefix", value: "item-library/item-123" },
  ],
  engine: "z-image",
  output: {
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
  },
};

const modelManifestContent = {
  version: 1,
  artifacts: [
    {
      role: "diffusion-model",
      locator: "diffusion_models/qwen_image_edit_2511_fp8_e4m3fn.safetensors",
      byteLength: 123,
      sha256: "c".repeat(64),
      uses: [
        { nodeId: "1", classType: "UNETLoader", input: "unet_name" },
      ],
    },
  ],
};
const modelManifest = {
  ...modelManifestContent,
  manifestSha256: stableJsonSha256(modelManifestContent),
};

test("parses a detached immutable Workflow Package Run payload", () => {
  const input = structuredClone(valid);
  const parsed = contract.parseWorkflowPackageJobPayload(input);
  input.bindings[0].value = "Later mutation";
  assert.deepEqual(parsed, valid);
  contract.assertWorkflowPackageJobResourceIdentity(parsed, {
    resourceType: "item",
    resourceId: "item-123",
  });
});

test("parses only the strict model-bound v2 root and snapshots its exact manifest", () => {
  const input = {
    ...structuredClone(valid),
    contractVersion: 2,
    modelManifest: structuredClone(modelManifest),
  };
  const parsed = contract.parseWorkflowPackageJobPayload(input);
  input.modelManifest.artifacts[0].locator = "diffusion_models/later.safetensors";

  assert.equal(parsed.contractVersion, 2);
  assert.deepEqual(parsed.modelManifest, modelManifest);
  assert.throws(
    () => contract.parseWorkflowPackageJobPayload({ ...valid, contractVersion: 2 }),
    /modelManifest|exactly|missing/i,
  );
  assert.throws(
    () => contract.parseWorkflowPackageJobPayload({ ...valid, modelManifest }),
    /exactly|unexpected/i,
  );
  assert.throws(
    () => contract.parseWorkflowPackageJobPayload({
      ...valid,
      contractVersion: 2,
      modelManifest: { ...modelManifest, hiddenControl: true },
    }),
    /manifest/i,
  );
});

test("requires payload and compiler authority to agree on the exact model manifest", () => {
  const legacy = contract.parseWorkflowPackageJobPayload(valid);
  const modelBound = contract.parseWorkflowPackageJobPayload({
    ...valid,
    contractVersion: 2,
    modelManifest,
  });

  assert.equal(
    contract.assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      legacy,
      {},
    ),
    null,
  );
  assert.deepEqual(
    contract.assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      modelBound,
      { modelManifest },
    ),
    modelManifest,
  );
  assert.throws(
    () => contract.assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      legacy,
      { modelManifest },
    ),
    /version 1|legacy|manifest/i,
  );
  assert.throws(
    () => contract.assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      modelBound,
      {},
    ),
    /manifest/i,
  );
  assert.throws(
    () => contract.assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      modelBound,
      {
        modelManifest: {
          ...modelManifestContent,
          artifacts: [
            { ...modelManifestContent.artifacts[0], sha256: "d".repeat(64) },
          ],
          manifestSha256: stableJsonSha256({
            ...modelManifestContent,
            artifacts: [
              { ...modelManifestContent.artifacts[0], sha256: "d".repeat(64) },
            ],
          }),
        },
      },
    ),
    /differ|manifest/i,
  );
});

test("parses the explicit heavy Qwen engine without treating arbitrary names as engines", () => {
  const parsed = contract.parseWorkflowPackageJobPayload({
    ...valid,
    engine: "qwen-image-edit",
  });
  assert.equal(parsed.engine, "qwen-image-edit");
  assert.throws(
    () => contract.parseWorkflowPackageJobPayload({ ...valid, engine: "qwen" }),
    /unsupported/i,
  );
});

test("parses the explicit LTX engine without accepting adjacent engine names", () => {
  const parsed = contract.parseWorkflowPackageJobPayload({
    ...valid,
    engine: "ltx",
  });
  assert.equal(parsed.engine, "ltx");
  assert.throws(
    () => contract.parseWorkflowPackageJobPayload({ ...valid, engine: "ltx-2.3" }),
    /unsupported/i,
  );
});

test("rejects malformed revision, duplicate slots, unsupported engine, and output cardinality", () => {
  const cases = [
    { ...valid, package: { ...valid.package, expectedRevisionId: `other@sha256:${SHA}` } },
    { ...valid, bindings: [...valid.bindings, { slotId: "seed", value: 99 }] },
    { ...valid, engine: "qwen" },
    { ...valid, output: { ...valid.output, cardinality: "many" } },
  ];
  for (const candidate of cases) {
    assert.throws(() => contract.parseWorkflowPackageJobPayload(candidate));
  }
});

test("rejects undeclared keys at every generic Workflow Package boundary", () => {
  const cases = [
    ["root", (candidate) => { candidate.hiddenControl = true; }],
    ["resource", (candidate) => { candidate.resource.hiddenControl = true; }],
    ["recipe", (candidate) => { candidate.recipe.hiddenControl = true; }],
    ["package", (candidate) => { candidate.package.hiddenControl = true; }],
    ["output", (candidate) => { candidate.output.hiddenControl = true; }],
    ["binding", (candidate) => { candidate.bindings[0].hiddenControl = true; }],
  ];

  for (const [label, mutate] of cases) {
    const candidate = structuredClone(valid);
    mutate(candidate);
    assert.throws(
      () => contract.parseWorkflowPackageJobPayload(candidate),
      /exactly|unexpected|unknown/i,
      label,
    );
  }
});

test("leaves intent and source snapshot shapes to resource-specific validators", () => {
  const candidate = structuredClone(valid);
  candidate.intent.resourceSpecificIntent = { camera: "low-angle" };
  candidate.resource.sourceSnapshot.resourceSpecificSource = ["glass", "telephone"];

  assert.deepEqual(contract.parseWorkflowPackageJobPayload(candidate), candidate);
});

test("rejects lossy non-JSON payloads and row/payload resource disagreement", () => {
  assert.throws(
    () => contract.parseWorkflowPackageJobPayload({ ...valid, intent: { seed: Number.NaN } }),
    /plain JSON/i,
  );
  const parsed = contract.parseWorkflowPackageJobPayload(valid);
  assert.throws(
    () => contract.assertWorkflowPackageJobResourceIdentity(parsed, {
      resourceType: "item",
      resourceId: "another-item",
    }),
    /disagree/i,
  );
});
