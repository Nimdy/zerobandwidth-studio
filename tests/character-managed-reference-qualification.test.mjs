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
  characterManagedReferenceQualificationDeclaredSettings,
  characterManagedReferenceQualificationScopeConstraints,
  resolveCharacterManagedReferenceQualificationFromRecords,
} from "@/lib/qualification/character-managed-reference-qualification";
import {
  createRecipeQualificationRecord,
} from "@/lib/qualification/recipe-qualification-record";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

const SOURCE = "c".repeat(64);

function sideQualification() {
  const definition = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const scope = characterManagedReferenceQualificationScopeConstraints(
    definition,
    { sourceArtifactSha256: SOURCE },
  );
  const settings = characterManagedReferenceQualificationDeclaredSettings(
    definition,
  );
  return createRecipeQualificationRecord({
    scope: {
      id: "side-exact-scope",
      statement: "Exact Side fixture only.",
      constraints: scope,
      constraintsSha256: stableJsonSha256(scope),
      limitations: ["No transfer beyond this exact scope."],
    },
    evidenceEpoch: definition.evidenceEpoch,
    recipe: definition.recipe,
    workflowPackage: {
      artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    },
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
    declaredSettings: {
      snapshot: settings,
      snapshotSha256: stableJsonSha256(settings),
    },
    requiredInputs: [
      {
        role: "source-image",
        mediaKind: "image",
        cardinality: "one",
        slotId: "referenceImage",
      },
    ],
    promptAuthorship: "guided",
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
    issuedAt: "2026-07-15T17:00:00.000Z",
  });
}

test("only the exact Side execution context resolves its scoped record to Proven", () => {
  const record = sideQualification();
  const exact = resolveCharacterManagedReferenceQualificationFromRecords({
    definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    sourceArtifactSha256: SOURCE,
    records: [record],
  });
  assert.deepEqual(exact, {
    kind: "proven",
    qualificationId: record.qualificationId,
    qualificationSha256: record.qualificationSha256,
    scopeId: record.scope.id,
  });

  const sourceDrift = resolveCharacterManagedReferenceQualificationFromRecords({
    definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    sourceArtifactSha256: "d".repeat(64),
    records: [record],
  });
  assert.equal(sourceDrift.kind, "candidate");
  assert.equal(sourceDrift.reason, "scope-constraints-drift");
});

test("Side evidence never transfers to Headshot", () => {
  const resolution = resolveCharacterManagedReferenceQualificationFromRecords({
    definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    sourceArtifactSha256: SOURCE,
    records: [sideQualification()],
  });
  assert.equal(resolution.kind, "candidate");
  assert.equal(resolution.reason, "recipe-drift");
});

test("invalid Source Artifact identity fails before any applicability claim", () => {
  assert.throws(
    () => resolveCharacterManagedReferenceQualificationFromRecords({
      definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      sourceArtifactSha256: "not-a-hash",
      records: [],
    }),
    /Source Artifact SHA-256/,
  );
});

test("the applicability Module has no queue, mutation, or promotion command", async () => {
  const source = await import("node:fs/promises").then((fs) => fs.readFile(
    new URL(
      "../lib/qualification/character-managed-reference-qualification.ts",
      import.meta.url,
    ),
    "utf8",
  ));
  assert.doesNotMatch(
    source,
    /prepareEngine|ensureGpuJobWorker|INSERT INTO|UPDATE |DELETE FROM|fetch\(/,
  );
});
