import { test } from "node:test";
import assert from "node:assert/strict";

import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256 } from "@/lib/comfy/z-image-turbo";
import {
  assertProjectKeyframePlainWorkflowPackagePayload,
  assertProjectKeyframeWorkflowPackageBindings,
  createProjectKeyframeWorkflowPackagePayload,
  createProjectKeyframeWorkflowPackageBindings,
  parseProjectKeyframeWorkflowPackageRequest,
  PROJECT_KEYFRAME_BINDING_IDS,
  PROJECT_KEYFRAME_EVIDENCE_EPOCH,
  PROJECT_KEYFRAME_MAX_PIXELS,
  PROJECT_KEYFRAME_PACKAGE_REVISION,
  PROJECT_KEYFRAME_RECIPE_REVISION,
  projectKeyframeOutputPrefix,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  createProjectKeyframeWorkflowPackageSourceSnapshot,
  projectKeyframeWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import { parsePromptAuthorshipEvidence } from "@/lib/projects/prompt-authorship-evidence-server";
import { createLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";
import { WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION } from "@/lib/projects/workflow-package-job-contract";
import { exactPromptAuthorshipEvidence, mkProject, mkShot } from "./helpers.mjs";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";

const SCOPE = {
  projectId: "project-safe-123",
  shotId: "shot-safe-456",
};

test("the project keyframe command accepts only empty bytes or an empty JSON object", () => {
  assert.deepEqual(parseProjectKeyframeWorkflowPackageRequest(""), {});
  assert.deepEqual(parseProjectKeyframeWorkflowPackageRequest(" \n\t "), {});
  assert.deepEqual(parseProjectKeyframeWorkflowPackageRequest("{}"), {});

  for (const raw of [
    "null",
    "[]",
    '""',
    '{"seed":43}',
    '{"prompt":"hidden rewrite"}',
    '{"engine":"qwen"}',
    '{"pose":null}',
    '{"lora":null}',
    "{",
  ]) {
    assert.throws(
      () => parseProjectKeyframeWorkflowPackageRequest(raw),
      /request|JSON|setting|empty object/i,
      raw,
    );
  }
});

function bindings(overrides = {}) {
  return createProjectKeyframeWorkflowPackageBindings({
    ...SCOPE,
    prompt: "A precise cinematic medium portrait under soft window light.",
    seed: 43,
    width: 1536,
    height: 1024,
    ...overrides,
  });
}

function payload(overrides = {}) {
  const shot = mkShot({
    id: SCOPE.shotId,
    prompt: "A precise cinematic medium portrait under soft window light.",
    includeCharacter: false,
  });
  Object.assign(shot, { seed: 43, width: 1536, height: 1024 });
  const project = mkProject([shot], {
    id: SCOPE.projectId,
    slug: "slug-is-not-authority",
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  const source = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const exact = createProjectKeyframeWorkflowPackagePayload({
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
    }),
  });
  return { ...exact, ...overrides };
}

test("the project keyframe contract matches the pinned sovereign Z-Image manifest", async () => {
  const manifest = WORKFLOW_CATALOG_MANIFEST.find(
    (candidate) => candidate.id === "z-image-turbo",
  );
  assert.ok(manifest);
  assert.equal(PROJECT_KEYFRAME_RECIPE_REVISION, "project-keyframe-plain@1");
  assert.equal(
    PROJECT_KEYFRAME_PACKAGE_REVISION,
    "z-image-turbo@sha256:3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4",
  );
  assert.deepEqual(
    manifest.declaredSlots.map((slot) => slot.id),
    [...PROJECT_KEYFRAME_BINDING_IDS],
  );
  const job = payload();
  assert.equal(
    job.contractVersion,
    WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  );
  assert.equal(
    job.modelManifest.manifestSha256,
    Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
  );

  const compilation = await compileWorkflowPackage({
    artifactId: manifest.id,
    expectedRevisionId: PROJECT_KEYFRAME_PACKAGE_REVISION,
    bindings: bindings(),
  });
  assert.deepEqual(
    compilation.receipt.slots.map((slot) => slot.name),
    [...PROJECT_KEYFRAME_BINDING_IDS],
  );
  assert.deepEqual(
    compilation.declaredArtifacts,
    [{
      id: "generated-image",
      direction: "output",
      mediaKind: "image",
      cardinality: "one",
      description: "Generated keyframe image emitted by the workflow.",
    }],
  );
});

test("five exact bindings preserve prompt bytes and use the deterministic safe prefix", () => {
  const prompt = "  exact user text, including surrounding spaces\r\nand a tab\t ";
  const actual = bindings({ prompt, seed: 0, width: 2048, height: 1024 });
  assert.deepEqual(actual, [
    { slotId: "prompt", value: prompt },
    { slotId: "seed", value: 0 },
    { slotId: "width", value: 2048 },
    { slotId: "height", value: 1024 },
    {
      slotId: "outputPrefix",
      value: "keyframe/projects/project-safe-123/shots/shot-safe-456",
    },
  ]);
  assert.deepEqual(
    assertProjectKeyframeWorkflowPackageBindings(actual, SCOPE),
    {
      prompt,
      seed: 0,
      width: 2048,
      height: 1024,
      outputPrefix: projectKeyframeOutputPrefix(SCOPE),
    },
  );
  assert.equal(2048 * 1024, PROJECT_KEYFRAME_MAX_PIXELS);
  assert.equal(
    projectKeyframeOutputPrefix({ ...SCOPE, slug: "renamed-project" }),
    projectKeyframeOutputPrefix({ ...SCOPE, slug: "original-project" }),
    "project slug changes must not change Recipe output ownership",
  );
});

test("binding validation rejects prompt, seed, dimension, membership, and prefix drift", () => {
  const invalidInputs = [
    { prompt: "   " },
    { prompt: "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1) },
    { seed: -1 },
    { seed: 2_147_483_648 },
    { seed: 1.5 },
    { width: 255 },
    { width: 1000 },
    { width: 2048, height: 1056 },
    { width: 2048, height: 2048 },
  ];
  for (const invalid of invalidInputs) {
    assert.throws(
      () => bindings(invalid),
      /prompt|seed|dimension|pixels/i,
      JSON.stringify(invalid),
    );
  }
  for (const control of [
    "\0",
    "\u0001",
    "\u0008",
    "\u000b",
    "\u000c",
    "\u000e",
    "\u001f",
    "\u007f",
  ]) {
    assert.throws(
      () => bindings({ prompt: `before${control}after` }),
      /prompt.*control/i,
      `accepted ${JSON.stringify(control)}`,
    );
  }

  const exact = structuredClone(bindings());
  const cases = [
    [...exact.slice(0, 4)],
    [...exact, { slotId: "cfg", value: 1 }],
    [...exact, { ...exact[0] }],
    exact.map((binding, index) => index === 0
      ? { ...binding, hiddenMutation: true }
      : binding),
    exact.map((binding) => binding.slotId === "outputPrefix"
      ? { ...binding, value: "keyframe/projects/other/shots/other" }
      : binding),
  ];
  for (const candidate of cases) {
    assert.throws(
      () => assertProjectKeyframeWorkflowPackageBindings(candidate, SCOPE),
      /bind|prefix|duplicated|exactly/i,
    );
  }
});

test("unsafe project or shot tokens can never become ComfyUI paths", () => {
  for (const scope of [
    { ...SCOPE, projectId: "../escape" },
    { ...SCOPE, projectId: "project/child" },
    { ...SCOPE, projectId: "project with spaces" },
    { ...SCOPE, shotId: "../escape" },
    { ...SCOPE, shotId: "shot/child" },
    { ...SCOPE, shotId: "" },
    { ...SCOPE, shotId: `s${"x".repeat(128)}` },
  ]) {
    assert.throws(
      () => projectKeyframeOutputPrefix(scope),
      /safe.*path tokens/i,
      JSON.stringify(scope),
    );
  }
});

test("payload construction binds one canonical self-contained source and exact authorship intent", () => {
  const exact = payload();
  const parsed = assertProjectKeyframePlainWorkflowPackagePayload(exact, SCOPE);
  assert.equal(parsed.evidenceEpoch, PROJECT_KEYFRAME_EVIDENCE_EPOCH);
  assert.equal(
    parsed.resource.sourceSha256,
    projectKeyframeWorkflowPackageSourceSha256(parsed.resource.sourceSnapshot),
  );
  assert.equal(parsed.resource.sourceSnapshot.rawPrompt, bindings()[0].value);
  assert.deepEqual(parsed.intent.request, {});
  assert.equal(parsed.intent.projectId, SCOPE.projectId);
  assert.equal(parsed.intent.shotId, SCOPE.shotId);
  assert.equal(parsed.intent.promptAuthorship.kind, "exact");

  const cases = [
    { resource: { ...exact.resource, type: "item" } },
    { resource: { ...exact.resource, id: "another-shot" } },
    { recipe: { ...exact.recipe, id: "item-reference" } },
    { recipe: { ...exact.recipe, version: "2" } },
    {
      package: {
        ...exact.package,
        expectedRevisionId: `z-image-turbo@sha256:${"0".repeat(64)}`,
      },
    },
    { output: { ...exact.output, role: "other-image" } },
  ];
  for (const override of cases) {
    assert.throws(
      () => assertProjectKeyframePlainWorkflowPackagePayload(
        payload(override),
        SCOPE,
      ),
      /resource|Recipe|revision|output|unsupported/i,
    );
  }
});

test("payload recovery rejects forged source, authorship, intent, and binding cross-links", () => {
  const exact = payload();
  const reject = (candidate, label) => assert.throws(
    () => assertProjectKeyframePlainWorkflowPackagePayload(candidate),
    /payload|source|intent|authorship|binding|unsupported|cross-link/i,
    label,
  );

  reject({ ...exact, evidenceEpoch: "other-epoch" }, "epoch");
  reject({
    ...exact,
    resource: { ...exact.resource, sourceSha256: "0".repeat(64) },
  }, "source SHA");
  reject({
    ...exact,
    resource: {
      ...exact.resource,
      sourceSnapshot: { ...exact.resource.sourceSnapshot, hiddenControl: true },
    },
  }, "source extra field");
  reject({
    ...exact,
    intent: { ...exact.intent, hiddenControl: true },
  }, "intent extra field");
  reject({
    ...exact,
    intent: { ...exact.intent, projectId: "another-project" },
  }, "intent project");
  reject({
    ...exact,
    intent: {
      ...exact.intent,
      promptAuthorship: {
        ...exact.intent.promptAuthorship,
        currentPromptSha256: "0".repeat(64),
      },
    },
  }, "authorship prompt hash");
  reject({
    ...exact,
    bindings: exact.bindings.map((binding) => binding.slotId === "prompt"
      ? { ...binding, value: "a hidden rewritten prompt" }
      : binding),
  }, "prompt binding");

  const changedSource = {
    ...exact.resource.sourceSnapshot,
    rawPrompt: "a different exact source prompt",
  };
  reject({
    ...exact,
    resource: {
      ...exact.resource,
      sourceSnapshot: changedSource,
      sourceSha256: projectKeyframeWorkflowPackageSourceSha256(changedSource),
    },
  }, "self-consistent source rewrite with stale intent and bindings");
});

test("Guided authorship is durable only when the frozen pointer and complete evidence agree", () => {
  const fields = {
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: "She turns toward the soft window light." },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "static" },
    audio: { mode: "silence" },
    atmosphere: { mode: "source-owned" },
  };
  const candidate = createLtxI2vPromptCandidate({
    projectId: SCOPE.projectId,
    shotId: SCOPE.shotId,
    shotRevision: "2026-07-13T12:00:00.000Z",
    sourcePrompt: "The producer's prompt before guidance.",
    sourceFields: fields,
    keyframe: { filename: "source.png", subfolder: "keyframes", type: "output" },
    keyframeIdentity: { sha256: "b".repeat(64), byteLength: 1234 },
    id: "project-keyframe-guided-candidate",
    issuedAt: "2026-07-13T12:01:00.000Z",
  });
  const pointer = {
    version: 1,
    authorship: "guided",
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptedPromptSha256: candidate.exactPromptSha256,
    acceptedAt: "2026-07-13T12:02:00.000Z",
  };
  const evidence = parsePromptAuthorshipEvidence({
    version: 1,
    projectId: SCOPE.projectId,
    shotId: SCOPE.shotId,
    kind: "guided",
    state: "accepted-unmodified",
    currentPromptSha256: candidate.exactPromptSha256,
    acceptance: pointer,
    candidate,
  });
  assert.ok(evidence);

  const shot = mkShot({
    id: SCOPE.shotId,
    prompt: candidate.exactPrompt,
    includeCharacter: false,
  });
  Object.assign(shot, {
    seed: 43,
    width: 1536,
    height: 1024,
    promptAuthorship: pointer,
  });
  const project = mkProject([shot], {
    id: SCOPE.projectId,
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  const source = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const exact = createProjectKeyframeWorkflowPackagePayload({
    source,
    promptAuthorship: evidence,
  });
  assert.equal(exact.intent.promptAuthorship.kind, "guided");

  assert.throws(
    () => createProjectKeyframeWorkflowPackagePayload({
      source: {
        ...source,
        promptAuthorshipPointer: {
          ...source.promptAuthorshipPointer,
          candidateSha256: "f".repeat(64),
        },
      },
      promptAuthorship: evidence,
    }),
    /authorship|source prompt/i,
  );
});
