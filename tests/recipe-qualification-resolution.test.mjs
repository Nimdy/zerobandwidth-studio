import assert from "node:assert/strict";
import { test } from "node:test";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  createRecipeQualificationRecord,
} from "@/lib/qualification/recipe-qualification-record";
import {
  resolveRecipeQualification,
} from "@/lib/qualification/recipe-qualification-resolution";

const REQUIRED_INPUTS = Object.freeze([
  Object.freeze({
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    slotId: "referenceImage",
  }),
]);
const SETTINGS = Object.freeze({ seed: 424242 });
const SCOPE = Object.freeze({
  seed: 424242,
  sourceArtifactSha256: "c".repeat(64),
});
const WORKFLOW_PACKAGE = Object.freeze({
  artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
});

function qualificationRecord(promptAuthorship = "any") {
  return createRecipeQualificationRecord({
    scope: {
      id: "exact-side-fixture",
      statement: "One exact source and fixed seed.",
      constraints: SCOPE,
      constraintsSha256: stableJsonSha256(SCOPE),
      limitations: ["No transfer beyond the named constraints."],
    },
    evidenceEpoch: "qualification-fixture-v1",
    recipe: { id: "character-side-profile", version: "1" },
    workflowPackage: WORKFLOW_PACKAGE,
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
    declaredSettings: {
      snapshot: SETTINGS,
      snapshotSha256: stableJsonSha256(SETTINGS),
    },
    requiredInputs: REQUIRED_INPUTS,
    promptAuthorship,
    evidenceCriteria: [
      { id: "human-review", version: "1", statement: "Human pass required." },
    ],
    qualifyingRuns: [
      {
        runId: "11111111-1111-4111-8111-111111111111",
        intentEventId: "1".repeat(64),
        workflowPackageEventId: "2".repeat(64),
        declaredBindingsEventId: "3".repeat(64),
        submittedGraphEventId: "4".repeat(64),
        executedGraphEventId: "5".repeat(64),
        outputArtifactEventId: "6".repeat(64),
        outputArtifactSha256: "7".repeat(64),
        measurementsEventId: null,
        measurementSetSha256: null,
        instrumentManifestSha256: null,
        humanVerdictEventId: "8".repeat(64),
        humanVerdictPayloadSha256: "9".repeat(64),
        verdict: "pass",
        disposition: "approved",
      },
    ],
    issuedBy: "fixture-producer",
    issuedAt: "2026-07-15T15:30:00.000Z",
  });
}

function current(overrides = {}) {
  return {
    recipe: { id: "character-side-profile", version: "1" },
    workflowPackage: WORKFLOW_PACKAGE,
    modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST.manifestSha256,
    declaredSettingsSha256: stableJsonSha256(SETTINGS),
    requiredInputs: REQUIRED_INPUTS,
    promptAuthorship: "exact",
    scopeConstraintsSha256: stableJsonSha256(SCOPE),
    ...overrides,
  };
}

test("exact current identities resolve one applicable record to Proven", () => {
  const record = qualificationRecord();
  assert.deepEqual(resolveRecipeQualification({
    record,
    fallback: "candidate",
    current: current(),
  }), {
    kind: "proven",
    qualificationId: record.qualificationId,
    qualificationSha256: record.qualificationSha256,
    scopeId: record.scope.id,
  });
});

test("absence and malformed evidence preserve the declared fallback", () => {
  assert.deepEqual(resolveRecipeQualification({
    record: null,
    fallback: "candidate",
    current: current(),
  }), {
    kind: "candidate",
    qualificationId: null,
    qualificationSha256: null,
    scopeId: null,
    reason: "record-absent",
  });
  assert.equal(resolveRecipeQualification({
    record: { forged: true },
    fallback: "unqualified",
    current: current(),
  }).kind, "unqualified");
});

test("every recipe/package/model/settings/input/scope drift fails closed", () => {
  const record = qualificationRecord();
  const cases = [
    ["recipe-drift", current({ recipe: { id: "character-headshot", version: "1" } })],
    ["workflow-package-drift", current({
      workflowPackage: { ...WORKFLOW_PACKAGE, sourceGraphSha256: "f".repeat(64) },
    })],
    ["model-manifest-drift", current({ modelManifestSha256: "f".repeat(64) })],
    ["declared-settings-drift", current({ declaredSettingsSha256: "f".repeat(64) })],
    ["required-inputs-drift", current({ requiredInputs: [] })],
    ["scope-constraints-drift", current({ scopeConstraintsSha256: "f".repeat(64) })],
  ];
  for (const [reason, facts] of cases) {
    assert.equal(resolveRecipeQualification({
      record,
      fallback: "candidate",
      current: facts,
    }).reason, reason);
  }
});

test("prompt-authorship scope is independent of Recipe identity and Run discipline", () => {
  const exactOnly = qualificationRecord("exact");
  assert.equal(resolveRecipeQualification({
    record: exactOnly,
    fallback: "candidate",
    current: current({ promptAuthorship: "exact" }),
  }).kind, "proven");
  assert.equal(resolveRecipeQualification({
    record: exactOnly,
    fallback: "candidate",
    current: current({ promptAuthorship: "guided" }),
  }).reason, "prompt-authorship-out-of-scope");
});

test("resolution source has no execution, mutation, or storage authority", async () => {
  const source = await import("node:fs/promises").then((fs) => fs.readFile(
    new URL("../lib/qualification/recipe-qualification-resolution.ts", import.meta.url),
    "utf8",
  ));
  assert.doesNotMatch(source, /cockpitDb|prepareEngine|ensureGpuJobWorker|fetch\(|INSERT INTO|UPDATE /);
});
