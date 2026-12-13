import { test } from "node:test";
import assert from "node:assert/strict";

import { Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256 } from "@/lib/comfy/z-image-turbo";
import { WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION } from "@/lib/projects/workflow-package-job-contract";

import {
  assertItemWorkflowPackagePayload,
  createItemWorkflowPackagePayload,
  ITEM_REFERENCE_DEFAULT_HEIGHT,
  ITEM_REFERENCE_DEFAULT_WIDTH,
  ITEM_REFERENCE_EVIDENCE_EPOCH,
  ITEM_REFERENCE_MAX_PIXELS,
  ITEM_REFERENCE_PACKAGE_REVISION,
  parseItemWorkflowPackageRequest,
} from "@/lib/projects/item-workflow-package-contract";

const SOURCE = {
  id: "item-safe-123",
  type: "prop",
  name: "Glass telephone",
  description: "A clear glass telephone on black velvet.",
};

test("strict item request parsing distinguishes omission from explicit values", () => {
  assert.deepEqual(parseItemWorkflowPackageRequest(""), {
    prompt: null,
    seed: null,
    width: null,
    height: null,
  });
  assert.deepEqual(parseItemWorkflowPackageRequest("  \n"), {
    prompt: null,
    seed: null,
    width: null,
    height: null,
  });
  const exactPrompt = "  user-authored framing, preserve these spaces  ";
  assert.deepEqual(
    parseItemWorkflowPackageRequest(JSON.stringify({
      prompt: exactPrompt,
      seed: 0,
      width: 2048,
      height: 1024,
    })),
    {
      prompt: exactPrompt,
      seed: 0,
      width: 2048,
      height: 1024,
    },
  );

  for (const body of [
    "null",
    "[]",
    "{",
    '{"prompt":null}',
    '{"seed":null}',
    '{"width":null,"height":null}',
    '{"prompt":"   "}',
    '{"seed":-1}',
    '{"seed":2147483648}',
    '{"width":1024}',
    '{"width":1000,"height":1024}',
    '{"width":2048,"height":2048}',
    '{"cfg":1}',
  ]) {
    assert.throws(
      () => parseItemWorkflowPackageRequest(body),
      /JSON|object|prompt|seed|width|height|pixels|unsupported/i,
      body,
    );
  }
  assert.equal(2048 * 1024, ITEM_REFERENCE_MAX_PIXELS);
});

test("item Recipe defaults bind the exact stored description without hidden prose", () => {
  const payload = createItemWorkflowPackagePayload({
    source: SOURCE,
    intent: parseItemWorkflowPackageRequest(""),
    generatedSeed: 43,
  });
  assert.equal(
    payload.contractVersion,
    WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  );
  assert.equal(
    payload.modelManifest.manifestSha256,
    Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
  );
  assert.equal(payload.evidenceEpoch, ITEM_REFERENCE_EVIDENCE_EPOCH);
  assert.equal(payload.package.expectedRevisionId, ITEM_REFERENCE_PACKAGE_REVISION);
  assert.deepEqual(payload.intent, {
    prompt: null,
    seed: null,
    width: null,
    height: null,
  });
  assert.deepEqual(payload.bindings, [
    { slotId: "prompt", value: SOURCE.description },
    { slotId: "seed", value: 43 },
    { slotId: "width", value: ITEM_REFERENCE_DEFAULT_WIDTH },
    { slotId: "height", value: ITEM_REFERENCE_DEFAULT_HEIGHT },
    { slotId: "outputPrefix", value: `item-library/${SOURCE.id}` },
  ]);
  assert.doesNotMatch(String(payload.bindings[0].value), /studio reference|photorealistic|high detail|no text/i);
  assert.deepEqual(assertItemWorkflowPackagePayload(payload), payload);
});

test("explicit item Recipe controls remain byte-exact and cross-linked", () => {
  const exactPrompt = "  a practical prop photographed from below  ";
  const intent = parseItemWorkflowPackageRequest(JSON.stringify({
    prompt: exactPrompt,
    seed: 7,
    width: 1536,
    height: 1024,
  }));
  const payload = createItemWorkflowPackagePayload({
    source: SOURCE,
    intent,
    generatedSeed: 999,
  });
  const values = Object.fromEntries(
    payload.bindings.map((binding) => [binding.slotId, binding.value]),
  );
  assert.equal(values.prompt, exactPrompt);
  assert.equal(values.seed, 7);
  assert.equal(values.width, 1536);
  assert.equal(values.height, 1024);
  assert.equal(values.outputPrefix, `item-library/${SOURCE.id}`);
});

test("item payload validation rejects internal cross-link drift", () => {
  const payload = createItemWorkflowPackagePayload({
    source: SOURCE,
    intent: parseItemWorkflowPackageRequest(""),
    generatedSeed: 43,
  });
  const cases = [
    (candidate) => { candidate.package.expectedRevisionId = `z-image-turbo@sha256:${"0".repeat(64)}`; },
    (candidate) => { candidate.resource.sourceSnapshot.name = "Another item"; },
    (candidate) => { candidate.intent.extra = true; },
    (candidate) => { candidate.bindings.find((binding) => binding.slotId === "prompt").value += ", high detail"; },
    (candidate) => { candidate.bindings.find((binding) => binding.slotId === "width").value = 512; },
    (candidate) => { candidate.bindings.find((binding) => binding.slotId === "outputPrefix").value = "item-library/other"; },
    (candidate) => { candidate.bindings.push({ slotId: "cfg", value: 1 }); },
  ];
  for (const mutate of cases) {
    const candidate = structuredClone(payload);
    mutate(candidate);
    assert.throws(
      () => assertItemWorkflowPackagePayload(candidate),
      /payload|source|intent|prompt|dimension|prefix|bind|revision|unsupported|malformed/i,
    );
  }
});

test("unsafe stored item ids cannot become output paths", () => {
  assert.throws(
    () => createItemWorkflowPackagePayload({
      source: { ...SOURCE, id: "../escape" },
      intent: parseItemWorkflowPackageRequest(""),
      generatedSeed: 1,
    }),
    /not safe/i,
  );
});
