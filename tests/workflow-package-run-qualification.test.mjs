import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  createRecipeQualificationRecord,
} from "@/lib/qualification/recipe-qualification-record";
import {
  projectReceiptWithWorkflowPackageQualification,
  projectWorkflowPackageRunQualification,
  readWorkflowPackageRunQualification,
} from "@/lib/qualification/workflow-package-run-qualification";
import {
  CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import { characterManagedReferencePackage } from "@/lib/comfy/character-managed-reference-package";
import {
  createProjectKeyframeConditionedWorkflowPackagePayload,
  PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const SOURCE_SHA256 = "c".repeat(64);
const CONDITIONED_PROJECT_ID = "qualification-conditioned-project";
const CONDITIONED_SHOT_ID = "qualification-conditioned-shot";
const CONDITIONED_SOURCE_SHA256 = "e".repeat(64);

const digest = (value) => createHash("sha256").update(value).digest("hex");

function fixture(definition = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, source = SOURCE_SHA256) {
  const prompt = definition.exactPrompt;
  const inputSelector = `zerobandwidth-runs/${RUN_ID}/source-image-0-${source}.png`;
  const outputPrefix = `${definition.outputNamespace}/${RUN_ID}`;
  const sourceSnapshot = {
    candidate: {
      recipe: {
        id: definition.recipe.id,
        version: definition.recipe.version,
        promptOrigin: "recipe-authored-candidate",
        promptSubmission: "byte-exact-after-producer-acceptance",
      },
      intent: {
        exactPrompt: prompt,
        exactPromptSha256: definition.exactPromptSha256,
        seed: definition.seed,
      },
      sourceArtifact: { artifactSha256: source },
    },
    acceptance: { kind: "producer-input-acceptance" },
  };
  const payload = {
    contractVersion: 2,
    evidenceEpoch: definition.evidenceEpoch,
    resource: {
      type: definition.resourceType,
      id: "bandwidth",
      sourceSnapshot,
      sourceSha256: stableJsonSha256(sourceSnapshot),
    },
    intent: {
      recipeQualification: "candidate",
      runDiscipline: "experiment",
    },
    recipe: definition.recipe,
    package: {
      artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      expectedRevisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
    },
    bindings: [
      { slotId: "referenceImage", value: inputSelector },
      { slotId: "prompt", value: prompt },
      { slotId: "seed", value: definition.seed },
      { slotId: "outputPrefix", value: outputPrefix },
    ],
    engine: "qwen-image-edit",
    output: { role: "generated-image", mediaKind: "image", cardinality: "one" },
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  };
  const job = {
    id: RUN_ID,
    kind: "workflow-package",
    jobClass: "gpu",
    status: "succeeded",
    projectId: "__library__",
    resourceType: definition.resourceType,
    resourceId: "bandwidth",
    shotId: null,
    stage: null,
    parentId: null,
    mode: "generation",
    payload,
    result: {},
    promptId: RUN_ID,
    attempts: 1,
    lastError: null,
    stopRequested: false,
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    createdAt: "2026-07-15T01:00:00.000Z",
    updatedAt: "2026-07-15T01:05:00.000Z",
    startedAt: "2026-07-15T01:01:00.000Z",
    finishedAt: "2026-07-15T01:05:00.000Z",
  };
  const receipt = {
    status: "available",
    runId: RUN_ID,
    run: {
      id: RUN_ID,
      kind: "workflow-package",
      status: "succeeded",
      projectId: "__library__",
      shotId: null,
      stage: null,
      parentId: null,
      promptId: RUN_ID,
      lastError: null,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    },
    evidenceEpoch: definition.evidenceEpoch,
    links: {},
    artifacts: { inputs: [], outputs: [] },
    history: [],
    unavailableReason: null,
    message: null,
  };
  const checkpoint = {
    runId: RUN_ID,
    evidenceEpoch: definition.evidenceEpoch,
    packageId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
    revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
    rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
    sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    declaredArtifacts: [
      {
        id: "source-image",
        direction: "input",
        mediaKind: "image",
        cardinality: "one",
        slotId: "referenceImage",
        description: "Exact source image.",
      },
      {
        id: "generated-image",
        direction: "output",
        mediaKind: "image",
        cardinality: "one",
        description: "Generated output.",
      },
    ],
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
    slots: [
      { name: "referenceImage", path: ["1", "inputs", "image"], expected: inputSelector },
      { name: "prompt", path: ["8", "inputs", "prompt"], expected: prompt },
      { name: "seed", path: ["13", "inputs", "seed"], expected: definition.seed },
      { name: "outputPrefix", path: ["15", "inputs", "filename_prefix"], expected: outputPrefix },
    ],
    submitted: { state: "pending", candidateGraphSha256: "1".repeat(64), candidateGraph: {} },
    executed: { state: "pending" },
    inputs: [
      {
        direction: "input",
        bindingId: "input:source-image:0",
        contractVersion: 2,
        role: "source-image",
        ordinal: 0,
        mediaKind: "image",
        state: "present",
        identity: {
          artifactId: `sha256:${source}`,
          sha256: source,
          byteLength: 100,
          mediaKind: "image",
          locator: { filename: "source.png", subfolder: RUN_ID, type: "input" },
        },
        producer: { state: "missing", reason: "Source input." },
        derivedFrom: { state: "not-applicable", reason: "Source input." },
        latestEvent: {},
      },
    ],
    outputs: [],
  };
  return { definition, job, receipt, checkpoint };
}

function sideQualification() {
  const definition = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const settings = {
    exactPromptSha256: definition.exactPromptSha256,
    outputRole: "generated-image",
    seed: definition.seed,
  };
  const scope = {
    exactPromptSha256: definition.exactPromptSha256,
    seed: definition.seed,
    sourceArtifactSha256: SOURCE_SHA256,
  };
  return createRecipeQualificationRecord({
    scope: {
      id: "exact-side-runtime-fixture",
      statement: "Exact immutable Side Run fixture only.",
      constraints: scope,
      constraintsSha256: stableJsonSha256(scope),
      limitations: ["No transfer outside this exact immutable Run scope."],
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
        runId: RUN_ID,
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
    issuedAt: "2026-07-15T18:00:00.000Z",
  });
}

function conditionedFixture({
  width = 1536,
  height = 864,
  prompt = "The exact actor stands in a deep rehearsal hall under natural light.",
  promptAuthorship,
} = {}) {
  const sourceArtifact = {
    ref: ref("upload-front.png", "character-library/actor"),
    artifactId: `sha256:${CONDITIONED_SOURCE_SHA256}`,
    artifactSha256: CONDITIONED_SOURCE_SHA256,
    byteLength: 222_333,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T12:00:00.000Z",
  };
  const shot = mkShot({
    id: CONDITIONED_SHOT_ID,
    prompt,
    includeCharacter: true,
  });
  Object.assign(shot, { seed: 43, width, height });
  const project = mkProject([shot], {
    id: CONDITIONED_PROJECT_ID,
    slug: CONDITIONED_PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
  });
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: promptAuthorship ?? exactPromptAuthorshipEvidence({
      projectId: CONDITIONED_PROJECT_ID,
      shotId: CONDITIONED_SHOT_ID,
      prompt,
    }),
  });
  const base = fixture();
  const job = {
    ...base.job,
    projectId: CONDITIONED_PROJECT_ID,
    resourceType: "project-keyframe",
    resourceId: CONDITIONED_SHOT_ID,
    shotId: CONDITIONED_SHOT_ID,
    stage: "keyframe",
    payload,
  };
  const receipt = {
    ...base.receipt,
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    run: {
      ...base.receipt.run,
      projectId: CONDITIONED_PROJECT_ID,
      shotId: CONDITIONED_SHOT_ID,
      stage: "keyframe",
    },
  };
  const checkpoint = {
    ...base.checkpoint,
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    packageId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
    revisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
    rawSourceSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
    sourceGraphSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
    slots: payload.bindings.map((binding) => ({
      name: binding.slotId,
      path: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS[binding.slotId],
      expected: binding.value,
    })),
    inputs: [{
      ...base.checkpoint.inputs[0],
      identity: {
        ...base.checkpoint.inputs[0].identity,
        artifactId: `sha256:${CONDITIONED_SOURCE_SHA256}`,
        sha256: CONDITIONED_SOURCE_SHA256,
      },
    }],
  };
  return {
    job,
    receipt,
    checkpoint,
    records: [],
    prompt,
    seed: shot.seed,
    width,
    height,
    sourceArtifactSha256: CONDITIONED_SOURCE_SHA256,
  };
}

function conditionedQualification(
  run = conditionedFixture(),
  { settingsRun = run, scopeRun = run } = {},
) {
  const exactPromptSha256 = digest(settingsRun.prompt);
  const settings = {
    exactPromptSha256,
    height: settingsRun.height,
    outputRole: "generated-image",
    seed: settingsRun.seed,
    width: settingsRun.width,
  };
  const scope = {
    exactPromptSha256: digest(scopeRun.prompt),
    height: scopeRun.height,
    seed: scopeRun.seed,
    sourceArtifactSha256: scopeRun.sourceArtifactSha256,
    width: scopeRun.width,
  };
  return createRecipeQualificationRecord({
    scope: {
      id: "exact-conditioned-project-keyframe-runtime-fixture",
      statement: "Exact immutable conditioned project-keyframe fixture only.",
      constraints: scope,
      constraintsSha256: stableJsonSha256(scope),
      limitations: ["No transfer outside this exact source, prompt, seed, and raster."],
    },
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    recipe: run.job.payload.recipe,
    workflowPackage: {
      artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
    },
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
    declaredSettings: {
      snapshot: settings,
      snapshotSha256: stableJsonSha256(settings),
    },
    requiredInputs: [{
      role: "source-image",
      mediaKind: "image",
      cardinality: "one",
      slotId: "referenceImage",
    }],
    promptAuthorship: "exact",
    evidenceCriteria: [
      { id: "human-review", version: "1", statement: "Human pass required." },
    ],
    qualifyingRuns: [{
      runId: RUN_ID,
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
    }],
    issuedBy: "fixture-producer",
    issuedAt: "2026-07-15T18:00:00.000Z",
  });
}

test("exact immutable Side Run scope exposes a content-addressed Proven advisory", () => {
  const exact = fixture();
  const record = sideQualification();
  const projected = projectWorkflowPackageRunQualification({
    ...exact,
    records: [record],
  });

  assert.deepEqual(projected.resolution, {
    kind: "proven",
    qualificationId: record.qualificationId,
    qualificationSha256: record.qualificationSha256,
    scopeId: record.scope.id,
  });
  assert.equal(projected.authority.kind, "advisory-read-model");
  assert.deepEqual(Object.values(projected.authority).slice(1), [
    false, false, false, false, false, false, false,
  ]);
  assert.equal(
    projected.projectionId,
    `workflow-package-run-qualification@sha256:${projected.projectionSha256}`,
  );
  const { projectionId, projectionSha256, ...material } = projected;
  assert.equal(projectionSha256, stableJsonSha256(material));

  const receiptProjection = projectReceiptWithWorkflowPackageQualification({
    receipt: exact.receipt,
    qualification: projected,
  });
  assert.equal(receiptProjection.history, exact.receipt.history);
  assert.equal(receiptProjection.workflowPackageQualification, projected);
});

/*
 * THE ARTIST'S WORDS ON A KLEIN VIEW (2026-09-28). A Run whose candidate binds
 * words the artist edited is EXACT authorship, the project keyframe lane's
 * word for artist-typed text; before this it read as runtime-facts-unsupported,
 * true for the wrong reason. The same label on a lane that takes no words, or
 * over words that are not the ones bound, stays unsupported.
 */
const EDITED_WORDS = "  Turn the subject to show its back.\nKeep the whole figure down to its lowest point.  ";

function editedFixture(definition = CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE) {
  const base = fixture(definition);
  const expected = characterManagedReferencePackage(definition);
  const edited = structuredClone(base);
  const candidate = edited.job.payload.resource.sourceSnapshot.candidate;
  candidate.recipe.promptOrigin = "artist-edited";
  candidate.intent = {
    exactPrompt: EDITED_WORDS,
    exactPromptSha256: digest(EDITED_WORDS),
    seed: definition.seed,
    subjectDescription: null,
    recipeDefaultPromptSha256: digest(definition.exactPrompt),
  };
  edited.job.payload.resource.sourceSha256 = stableJsonSha256(edited.job.payload.resource.sourceSnapshot);
  edited.job.payload.bindings.find(({ slotId }) => slotId === "prompt").value = EDITED_WORDS;
  edited.checkpoint.slots.find(({ name }) => name === "prompt").expected = EDITED_WORDS;
  edited.job.payload.package = { artifactId: expected.packageId, expectedRevisionId: expected.packageRevision };
  edited.job.payload.modelManifest = expected.modelManifest;
  Object.assign(edited.checkpoint, {
    packageId: expected.packageId,
    revisionId: expected.packageRevision,
    rawSourceSha256: expected.rawSourceSha256,
    sourceGraphSha256: expected.sourceGraphSha256,
    modelManifest: expected.modelManifest,
  });
  return edited;
}

test("a klein Run that bound the artist's edited words is exact authorship and stays Candidate", () => {
  const edited = editedFixture();
  const projected = projectWorkflowPackageRunQualification({ ...edited, records: [] });
  assert.equal(projected.recipe.id, "character-back-klein");
  assert.deepEqual(projected.resolution, {
    kind: "candidate",
    qualificationId: null,
    qualificationSha256: null,
    scopeId: null,
    reason: "record-absent",
  });
});

test("the artist-edited label over other words, without its default, or on a lane that takes no words is unsupported", () => {
  const cases = {
    "snapshot words differ from the bound words": (run) => {
      run.job.payload.resource.sourceSnapshot.candidate.intent.exactPrompt = "other words";
    },
    "no recorded default": (run) => {
      delete run.job.payload.resource.sourceSnapshot.candidate.intent.recipeDefaultPromptSha256;
    },
    "the default is the bound words": (run) => {
      const intent = run.job.payload.resource.sourceSnapshot.candidate.intent;
      intent.recipeDefaultPromptSha256 = intent.exactPromptSha256;
    },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const forged = editedFixture();
    mutate(forged);
    const projected = projectWorkflowPackageRunQualification(forged);
    assert.equal(projected.resolution.kind, "unqualified", name);
    assert.equal(projected.resolution.reason, "runtime-facts-unsupported", name);
  }
  const qwen = editedFixture(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  const projected = projectWorkflowPackageRunQualification(qwen);
  assert.equal(projected.resolution.kind, "unqualified", "the 5090's Side cannot have bound edited words");
  assert.equal(projected.resolution.reason, "runtime-facts-unsupported");
});

test("Headshot remains Candidate when no exact persisted record exists", () => {
  const headshot = fixture(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE);
  const projected = projectWorkflowPackageRunQualification({
    ...headshot,
    records: [],
  });
  assert.equal(projected.recipe.id, "character-headshot");
  assert.deepEqual(projected.resolution, {
    kind: "candidate",
    qualificationId: null,
    qualificationSha256: null,
    scopeId: null,
    reason: "record-absent",
  });
});

test("strict Exact authorship and raster project the conditioned Run as Candidate", () => {
  const conditioned = conditionedFixture();
  const projected = projectWorkflowPackageRunQualification(conditioned);
  assert.equal(projected.recipe.id, "project-keyframe-character-qwen");
  assert.deepEqual(projected.resolution, {
    kind: "candidate",
    qualificationId: null,
    qualificationSha256: null,
    scopeId: null,
    reason: "record-absent",
  });
});

test("conditioned qualification is exact to strict authorship and raster", () => {
  const exact = conditionedFixture();
  const record = conditionedQualification(exact);
  const projected = projectWorkflowPackageRunQualification({
    ...exact,
    records: [record],
  });
  assert.equal(projected.resolution.kind, "proven");

  const rasterDrift = conditionedFixture({ width: 1024, height: 576 });
  const drifted = projectWorkflowPackageRunQualification({
    ...rasterDrift,
    records: [record],
  });
  assert.equal(drifted.resolution.kind, "candidate");
  assert.equal(drifted.resolution.reason, "declared-settings-drift");

  const scopeOnly = conditionedQualification(rasterDrift, { scopeRun: exact });
  const scopeDrifted = projectWorkflowPackageRunQualification({
    ...rasterDrift,
    records: [scopeOnly],
  });
  assert.equal(scopeDrifted.resolution.kind, "candidate");
  assert.equal(scopeDrifted.resolution.reason, "scope-constraints-drift");
});

test("conditioned qualification rejects forged strict authorship evidence", () => {
  const exact = conditionedFixture();
  const forged = structuredClone(exact);
  forged.job.payload.intent.promptAuthorship.currentPromptSha256 = "f".repeat(64);
  const projected = projectWorkflowPackageRunQualification(forged);
  assert.equal(projected.resolution.kind, "unqualified");
  assert.equal(projected.resolution.reason, "runtime-facts-unsupported");
});

test("conditioned runtime rejects legacy string authorship and malformed raster evidence", () => {
  const legacy = structuredClone(conditionedFixture());
  legacy.job.payload.intent.promptAuthorship = "exact";
  const legacyProjection = projectWorkflowPackageRunQualification(legacy);
  assert.equal(legacyProjection.resolution.kind, "unqualified");
  assert.equal(legacyProjection.resolution.reason, "runtime-facts-unsupported");

  for (const mutation of [
    { slot: "width", value: 0 },
    { slot: "height", value: 863.5 },
    { slot: "width", value: null },
  ]) {
    const malformed = structuredClone(conditionedFixture());
    const binding = malformed.job.payload.bindings.find(
      ({ slotId }) => slotId === mutation.slot,
    );
    const checkpoint = malformed.checkpoint.slots.find(
      ({ name }) => name === mutation.slot,
    );
    if (mutation.value === null) {
      malformed.job.payload.bindings = malformed.job.payload.bindings.filter(
        ({ slotId }) => slotId !== mutation.slot,
      );
      malformed.checkpoint.slots = malformed.checkpoint.slots.filter(
        ({ name }) => name !== mutation.slot,
      );
    } else {
      binding.value = mutation.value;
      checkpoint.expected = mutation.value;
    }
    const projected = projectWorkflowPackageRunQualification(malformed);
    assert.equal(projected.resolution.kind, "unqualified");
    assert.equal(projected.resolution.reason, "runtime-facts-unsupported");
  }
});

test("conditioned runtime rejects a tampered Source Artifact snapshot", () => {
  const tampered = structuredClone(conditionedFixture());
  tampered.job.payload.resource.sourceSnapshot.characterAuthority.snapshot
    .sourceArtifact.artifactSha256 = "d".repeat(64);
  const projected = projectWorkflowPackageRunQualification(tampered);
  assert.equal(projected.resolution.kind, "unqualified");
  assert.equal(projected.resolution.reason, "runtime-facts-unsupported");
});

test("source-scope drift cannot inherit the Side qualification", () => {
  const drifted = fixture(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, "d".repeat(64));
  const projected = projectWorkflowPackageRunQualification({
    ...drifted,
    records: [sideQualification()],
  });
  assert.equal(projected.resolution.kind, "candidate");
  assert.equal(projected.resolution.reason, "scope-constraints-drift");
});

test("read seam handles absent and malformed durable state without writing or throwing", () => {
  const exact = fixture();
  const absent = readWorkflowPackageRunQualification({
    runId: RUN_ID,
    receipt: exact.receipt,
    dependencies: {
      readReceipt: () => exact.receipt,
      readJob: () => ({ job: null, error: null }),
      readCheckpoint: () => exact.checkpoint,
      listRecords: () => [],
    },
  });
  assert.equal(absent.resolution.kind, "unqualified");
  assert.equal(absent.resolution.reason, "run-read-failed");

  const malformedQualificationStore = readWorkflowPackageRunQualification({
    runId: RUN_ID,
    receipt: exact.receipt,
    dependencies: {
      readReceipt: () => exact.receipt,
      readJob: () => ({ job: exact.job, error: null }),
      readCheckpoint: () => exact.checkpoint,
      listRecords: () => { throw new Error("malformed qualification table"); },
    },
  });
  assert.equal(malformedQualificationStore.resolution.kind, "unqualified");
  assert.equal(
    malformedQualificationStore.resolution.reason,
    "qualification-read-failed",
  );
});

test("runtime Qualification integration has no execution or mutation authority", async () => {
  const source = await readFile(
    new URL(
      "../lib/qualification/workflow-package-run-qualification.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /cockpitDb\(|prepareEngine|ensureGpuJobWorker|queuePrompt|fetch\(|INSERT INTO|UPDATE |DELETE FROM|appendGeneration/,
  );
  const route = await readFile(
    new URL("../app/api/receipts/[runId]/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /readWorkflowPackageRunQualification/);
  assert.match(route, /projectReceiptWithWorkflowPackageQualification/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/);
});
