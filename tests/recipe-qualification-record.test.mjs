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
  parseStoredRecipeQualificationRecord,
  parseStoredRecipeQualificationRecordJson,
  RecipeQualificationRecordIntegrityError,
} from "@/lib/qualification/recipe-qualification-record";

const SETTINGS = Object.freeze({
  exactPromptSha256:
    "daae8251cf113bda2e58114159843ff885cd16529a6b0da0fe01a673f0d9fac4",
  outputRole: "generated-image",
  seed: 424242,
});

function run(runId, offset) {
  const digest = (index) => ((offset + index) % 16).toString(16).repeat(64);
  return {
    runId,
    intentEventId: digest(0),
    workflowPackageEventId: digest(1),
    declaredBindingsEventId: digest(2),
    submittedGraphEventId: digest(3),
    executedGraphEventId: digest(4),
    outputArtifactEventId: digest(5),
    outputArtifactSha256: digest(6),
    measurementsEventId: null,
    measurementSetSha256: null,
    instrumentManifestSha256: null,
    humanVerdictEventId: digest(7),
    humanVerdictPayloadSha256: digest(8),
    verdict: "pass",
    disposition: "approved",
  };
}

function input(overrides = {}) {
  const scopeConstraints = {
    seed: 424242,
    sourceArtifactSha256:
      "c93136a4de6ee3aee1ee78a9f0ef33bffd6b3244e7b9842ad9c5ea3a9390f603",
  };
  return {
    scope: {
      id: "character-side-profile-source-c93136a4-seed-424242",
      statement:
        "The exact Character Side Recipe is approved for the named source artifact and fixed seed.",
      constraints: scopeConstraints,
      constraintsSha256: stableJsonSha256(scopeConstraints),
      limitations: [
        "Does not qualify another character or source artifact.",
        "Does not qualify another seed, prompt, package, graph, or model manifest.",
      ],
    },
    evidenceEpoch: "generation-receipt-v1:qwen-character-side-profile:2026-07-14",
    recipe: { id: "character-side-profile", version: "1" },
    workflowPackage: {
      artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    },
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
    declaredSettings: {
      snapshot: SETTINGS,
      snapshotSha256: stableJsonSha256(SETTINGS),
    },
    requiredInputs: [
      {
        role: "source-image",
        mediaKind: "image",
        cardinality: "one",
        slotId: "referenceImage",
      },
    ],
    promptAuthorship: "any",
    evidenceCriteria: [
      {
        id: "artifact-human-review",
        version: "1",
        statement: "Every qualifying output has an artifact-bound pass/approved Human Verdict.",
      },
      {
        id: "submitted-executed-parity",
        version: "1",
        statement: "Every qualifying Run has identical submitted and executed graph evidence.",
      },
    ],
    qualifyingRuns: [
      run("05890aab-d652-4e25-b3d5-55f60adea879", 1),
      run("5eb4c02d-e671-49de-870e-952b3d57037b", 2),
    ],
    issuedBy: "local-producer",
    issuedAt: "2026-07-15T15:00:00.000Z",
    ...overrides,
  };
}

test("creates one immutable, content-addressed, exact-scope Proven record", () => {
  const qualification = createRecipeQualificationRecord(input());
  const { qualificationSha256, qualificationId, ...material } = qualification;

  assert.equal(qualification.qualification, "proven");
  assert.equal(qualification.qualifyingDiscipline, "experiment");
  assert.equal(qualificationSha256, stableJsonSha256(material));
  assert.equal(
    qualificationId,
    `recipe-qualification@sha256:${qualificationSha256}`,
  );
  assert.deepEqual(parseStoredRecipeQualificationRecord(qualification), qualification);
  assert.deepEqual(
    parseStoredRecipeQualificationRecordJson(JSON.stringify(qualification)),
    qualification,
  );
  assert.ok(Object.isFrozen(qualification));
  assert.ok(Object.isFrozen(qualification.modelManifest.artifacts));
  assert.ok(Object.isFrozen(qualification.declaredSettings.snapshot));
  assert.ok(Object.isFrozen(qualification.qualifyingRuns));
});

test("record scope is explicit and cannot silently widen beyond its limitations", () => {
  const qualification = createRecipeQualificationRecord(input());
  assert.match(qualification.scope.id, /source-c93136a4-seed-424242/);
  assert.deepEqual(qualification.scope.limitations, [
    "Does not qualify another character or source artifact.",
    "Does not qualify another seed, prompt, package, graph, or model manifest.",
  ]);
  assert.equal(
    parseStoredRecipeQualificationRecord({
      ...qualification,
      scope: { ...qualification.scope, limitations: [] },
    }),
    null,
  );
});

test("creation rejects noncanonical order, duplicate identities, and partial measurement evidence", () => {
  const base = input();
  for (const changed of [
    { ...base, evidenceCriteria: [...base.evidenceCriteria].reverse() },
    { ...base, qualifyingRuns: [...base.qualifyingRuns].reverse() },
    { ...base, qualifyingRuns: [base.qualifyingRuns[0], base.qualifyingRuns[0]] },
    {
      ...base,
      qualifyingRuns: [
        {
          ...base.qualifyingRuns[0],
          measurementsEventId: "a".repeat(64),
        },
      ],
    },
  ]) {
    assert.throws(
      () => createRecipeQualificationRecord(changed),
      RecipeQualificationRecordIntegrityError,
    );
  }
});

test("creation rejects package, model, settings, verdict, and discipline drift", () => {
  const base = input();
  for (const changed of [
    {
      ...base,
      workflowPackage: {
        ...base.workflowPackage,
        revisionId: `${base.workflowPackage.artifactId}@sha256:${"f".repeat(64)}`,
      },
    },
    {
      ...base,
      modelManifest: {
        ...base.modelManifest,
        manifestSha256: "f".repeat(64),
      },
    },
    {
      ...base,
      declaredSettings: {
        ...base.declaredSettings,
        snapshot: { ...SETTINGS, seed: 7 },
      },
    },
    {
      ...base,
      qualifyingRuns: [
        { ...base.qualifyingRuns[0], verdict: "partial", disposition: "inconclusive" },
      ],
    },
  ]) {
    assert.throws(
      () => createRecipeQualificationRecord(changed),
      RecipeQualificationRecordIntegrityError,
    );
  }
});

test("stored parsing rejects hash, id, unknown-field, and nested evidence mutation", () => {
  const qualification = createRecipeQualificationRecord(input());
  for (const changed of [
    { ...qualification, qualificationSha256: "0".repeat(64) },
    { ...qualification, qualificationId: "recipe-qualification@sha256:bad" },
    { ...qualification, hiddenAuthority: true },
    {
      ...qualification,
      qualifyingRuns: qualification.qualifyingRuns.map((entry, index) =>
        index === 0 ? { ...entry, outputArtifactSha256: "f".repeat(64) } : entry),
    },
  ]) {
    assert.equal(parseStoredRecipeQualificationRecord(changed), null);
  }
});

test("the contract carries no runtime, queue, mutation, or inference authority", async () => {
  const source = await import("node:fs/promises").then((fs) =>
    fs.readFile(
      new URL("../lib/qualification/recipe-qualification-record.ts", import.meta.url),
      "utf8",
    ));
  assert.doesNotMatch(source, /cockpitDb|prepareEngine|ensureGpuJobWorker|fetch\(|app\/api/);
  assert.doesNotMatch(source, /qualifyingRuns\.length\s*[><=]|locator.*qualification\s*=/i);
});
