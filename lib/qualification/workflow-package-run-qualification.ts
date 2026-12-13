import "server-only";

import { createHash } from "node:crypto";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  readJobByIdReadOnly,
  type JobByIdReadProjection,
} from "@/lib/projects/workflow-package-job-read-store";
import type { JobRecord } from "@/lib/projects/gpu-job-store";
import {
  listRecipeQualificationRecords,
} from "@/lib/qualification/recipe-qualification-store";
import {
  resolveRecipeQualification,
  type RecipeQualificationResolution,
  type RecipeQualificationRuntimeFacts,
} from "@/lib/qualification/recipe-qualification-resolution";
import {
  projectKeyframeConditionedQualificationDeclaredSettings,
  projectKeyframeConditionedQualificationScopeConstraints,
} from "@/lib/qualification/project-keyframe-conditioned-qualification-facts";
import type {
  RecipeQualificationPromptAuthorship,
  RecipeQualificationRecord,
} from "@/lib/qualification/recipe-qualification-record";
import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  isProjectKeyframeConditionedRecipe,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import {
  parsePromptAuthorshipEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { characterManagedReferenceRecipeForIdentity } from "@/lib/projects/character-managed-reference-recipe";
import { characterManagedReferenceWordsEditable } from "@/lib/projects/character-managed-reference-words";
import type { GenerationReceiptProjection } from "@/lib/receipts/types";
import {
  readWorkflowPackageRuntimeCheckpoint,
  type WorkflowPackageRuntimeCheckpoint,
} from "@/lib/receipts/workflow-package-runtime";

export const WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_VERSION = 1 as const;
export const WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_KIND =
  "workflow-package-run-qualification" as const;

export type WorkflowPackageRunQualificationReadFailure =
  | "run-read-failed"
  | "run-evidence-invalid"
  | "receipt-unavailable"
  | "evidence-epoch-drift"
  | "runtime-facts-unsupported"
  | "qualification-read-failed";

export type WorkflowPackageRunQualificationResolution =
  | RecipeQualificationResolution
  | Readonly<{
      kind: "unqualified";
      qualificationId: null;
      qualificationSha256: null;
      scopeId: null;
      reason: WorkflowPackageRunQualificationReadFailure;
    }>;

export interface WorkflowPackageRunQualificationProjectionMaterial {
  readonly version: typeof WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_VERSION;
  readonly projection: typeof WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_KIND;
  readonly authority: Readonly<{
    readonly kind: "advisory-read-model";
    readonly queue: false;
    readonly bindings: false;
    readonly graph: false;
    readonly prompt: false;
    readonly models: false;
    readonly artifactAdoption: false;
    readonly receiptMutation: false;
  }>;
  readonly runId: string;
  readonly runPayloadSha256: string | null;
  readonly evidenceEpoch: string | null;
  readonly recipe: Readonly<{ id: string; version: string }> | null;
  readonly resolution: WorkflowPackageRunQualificationResolution;
}

export interface WorkflowPackageRunQualificationProjection
  extends WorkflowPackageRunQualificationProjectionMaterial {
  readonly projectionSha256: string;
  readonly projectionId: string;
}

export type WorkflowPackageReceiptReadProjection = GenerationReceiptProjection & Readonly<{
  /** Derived advisory evidence. This is not an append-only receipt link. */
  workflowPackageQualification?: WorkflowPackageRunQualificationProjection;
}>;

export interface WorkflowPackageRunQualificationDependencies {
  readonly readJob: (runId: string) => JobByIdReadProjection;
  readonly readReceipt: (runId: string) => GenerationReceiptProjection;
  readonly readCheckpoint: (input: {
    readonly runId: string;
    readonly evidenceEpoch: string;
  }) => WorkflowPackageRuntimeCheckpoint;
  readonly listRecords: (
    recipeId: string,
    recipeVersion: string,
  ) => readonly RecipeQualificationRecord[];
}

const DEFAULT_DEPENDENCIES: WorkflowPackageRunQualificationDependencies = {
  readJob: readJobByIdReadOnly,
  readReceipt: readGenerationReceipt,
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  listRecords: listRecipeQualificationRecords,
};

const AUTHORITY = Object.freeze({
  kind: "advisory-read-model" as const,
  queue: false as const,
  bindings: false as const,
  graph: false as const,
  prompt: false as const,
  models: false as const,
  artifactAdoption: false as const,
  receiptMutation: false as const,
});

const SHA256 = /^[a-f0-9]{64}$/;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function unqualified(
  reason: WorkflowPackageRunQualificationReadFailure,
): WorkflowPackageRunQualificationResolution {
  return Object.freeze({
    kind: "unqualified",
    qualificationId: null,
    qualificationSha256: null,
    scopeId: null,
    reason,
  });
}

function sealProjection(
  material: WorkflowPackageRunQualificationProjectionMaterial,
): WorkflowPackageRunQualificationProjection {
  const snapshot = Object.freeze({
    ...material,
    authority: AUTHORITY,
    recipe: material.recipe ? Object.freeze({ ...material.recipe }) : null,
    resolution: Object.freeze({ ...material.resolution }),
  });
  const projectionSha256 = stableJsonSha256(snapshot);
  return Object.freeze({
    ...snapshot,
    projectionSha256,
    projectionId:
      `${WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_KIND}@sha256:${projectionSha256}`,
  });
}

function failureProjection(input: {
  readonly runId: string;
  readonly runPayloadSha256?: string | null;
  readonly evidenceEpoch?: string | null;
  readonly recipe?: Readonly<{ id: string; version: string }> | null;
  readonly reason: WorkflowPackageRunQualificationReadFailure;
}): WorkflowPackageRunQualificationProjection {
  return sealProjection({
    version: WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_VERSION,
    projection: WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_KIND,
    authority: AUTHORITY,
    runId: input.runId,
    runPayloadSha256: input.runPayloadSha256 ?? null,
    evidenceEpoch: input.evidenceEpoch ?? null,
    recipe: input.recipe ?? null,
    resolution: unqualified(input.reason),
  });
}

function exactBinding(
  payload: WorkflowPackageJobPayload,
  slotId: string,
): unknown {
  return payload.bindings.find((binding) => binding.slotId === slotId)?.value;
}

function promptAuthorship(
  payload: WorkflowPackageJobPayload,
  exactPrompt: string,
  exactPromptSha256: string,
): Exclude<RecipeQualificationPromptAuthorship, "any"> | null {
  const immutableIntent = object(payload.intent);
  if (immutableIntent && Object.hasOwn(immutableIntent, "promptAuthorship")) {
    const evidence = parsePromptAuthorshipEvidence(
      immutableIntent.promptAuthorship,
    );
    return evidence?.currentPromptSha256 === exactPromptSha256
      ? evidence.kind
      : null;
  }

  const source = object(payload.resource.sourceSnapshot);
  const candidate = object(source?.candidate);
  const candidateIntent = object(candidate?.intent);
  const candidateRecipe = object(candidate?.recipe);
  if (
    candidateIntent?.exactPrompt === exactPrompt
    && candidateIntent.exactPromptSha256 === exactPromptSha256
    && (
      candidateRecipe?.promptOrigin === "recipe-authored-candidate"
      || candidateRecipe?.promptOrigin === "protocol-authored-candidate"
    )
    && candidateRecipe.promptSubmission === "byte-exact-after-producer-acceptance"
  ) return "guided";
  /*
   * THE ARTIST'S OWN WORDS (2026-09-28): a managed view whose candidate binds
   * words the artist edited is exact authorship, the project keyframe lane's
   * word for artist-typed text, never "guided". So a qualification scoped to
   * a Recipe's own words can never be claimed by a Run that bound others.
   */
  const ownRecipe = characterManagedReferenceRecipeForIdentity(payload.recipe);
  if (
    candidateIntent?.exactPrompt === exactPrompt
    && candidateIntent.exactPromptSha256 === exactPromptSha256
    && typeof candidateIntent.recipeDefaultPromptSha256 === "string"
    && candidateIntent.recipeDefaultPromptSha256 !== exactPromptSha256
    && candidateRecipe?.promptOrigin === "artist-edited"
    && candidateRecipe.promptSubmission === "byte-exact-after-producer-acceptance"
    // Only a lane that takes the artist's words can have bound them.
    && !!ownRecipe
    && characterManagedReferenceWordsEditable(ownRecipe)
  ) return "exact";
  return null;
}

function optionalRaster(
  payload: WorkflowPackageJobPayload,
): Readonly<{ width: number; height: number }> | null | undefined {
  const hasWidth = payload.bindings.some((binding) => binding.slotId === "width");
  const hasHeight = payload.bindings.some((binding) => binding.slotId === "height");
  if (!hasWidth && !hasHeight) return undefined;
  if (!hasWidth || !hasHeight) return null;
  const width = exactBinding(payload, "width");
  const height = exactBinding(payload, "height");
  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || (width as number) <= 0
    || (height as number) <= 0
  ) return null;
  return Object.freeze({ width: width as number, height: height as number });
}

function runtimeFacts(input: {
  readonly payload: WorkflowPackageJobPayload;
  readonly checkpoint: WorkflowPackageRuntimeCheckpoint;
}): RecipeQualificationRuntimeFacts | null {
  const { payload, checkpoint } = input;
  if (
    payload.contractVersion !== 2
    || payload.package.artifactId !== checkpoint.packageId
    || payload.package.expectedRevisionId !== checkpoint.revisionId
    || stableJsonSha256(payload.modelManifest)
      !== stableJsonSha256(checkpoint.modelManifest ?? null)
  ) return null;

  const payloadBindings = [...payload.bindings]
    .sort((left, right) => left.slotId.localeCompare(right.slotId));
  const checkpointBindings = checkpoint.slots
    .map((slot) => ({ slotId: slot.name, value: slot.expected }))
    .sort((left, right) => left.slotId.localeCompare(right.slotId));
  if (stableJsonSha256(payloadBindings) !== stableJsonSha256(checkpointBindings)) {
    return null;
  }

  const prompt = exactBinding(payload, "prompt");
  const seed = exactBinding(payload, "seed");
  if (
    typeof prompt !== "string"
    || !Number.isSafeInteger(seed)
  ) return null;
  const exactPromptSha256 = sha256Text(prompt);
  const authorship = promptAuthorship(payload, prompt, exactPromptSha256);
  if (!authorship) return null;
  const raster = optionalRaster(payload);
  if (raster === null) return null;

  const requiredInputs = checkpoint.declaredArtifacts
    .filter((artifact) => artifact.direction === "input")
    .map((artifact) => {
      if (artifact.cardinality !== "one" || !artifact.slotId) return null;
      return Object.freeze({
        role: artifact.id,
        mediaKind: artifact.mediaKind,
        cardinality: "one" as const,
        slotId: artifact.slotId,
      });
    });
  if (requiredInputs.some((artifact) => artifact === null)) return null;
  const canonicalInputs = (requiredInputs as NonNullable<(typeof requiredInputs)[number]>[])
    .sort((left, right) => left.role.localeCompare(right.role));

  const sourceArtifacts = checkpoint.inputs.filter((artifact) =>
    artifact.role === "source-image"
    && artifact.ordinal === 0
    && artifact.state === "present"
    && artifact.identity !== null);
  if (sourceArtifacts.length !== 1) return null;
  const sourceArtifactSha256 = sourceArtifacts[0].identity?.sha256;
  if (!sourceArtifactSha256 || !SHA256.test(sourceArtifactSha256)) return null;

  const isConditionedProjectKeyframe = isProjectKeyframeConditionedRecipe(payload.recipe);
  if (isConditionedProjectKeyframe) {
    if (!raster) return null;
    try {
      const source = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
        payload.resource.sourceSnapshot,
      );
      assertProjectKeyframeConditionedWorkflowPackagePayload(payload, {
        projectId: source.projectId,
        shotId: source.shotId,
        runId: checkpoint.runId,
      });
      if (
        source.characterAuthority.snapshot.sourceArtifact.artifactSha256
          !== sourceArtifactSha256
      ) return null;
    } catch {
      return null;
    }
  }

  const settings = isConditionedProjectKeyframe && raster
    ? projectKeyframeConditionedQualificationDeclaredSettings({
        exactPromptSha256,
        seed: seed as number,
        width: raster.width,
        height: raster.height,
        sourceArtifactSha256,
      })
    : Object.freeze({
        exactPromptSha256,
        ...(raster ? { height: raster.height } : {}),
        outputRole: payload.output.role,
        seed: seed as number,
        ...(raster ? { width: raster.width } : {}),
      });
  const scope = isConditionedProjectKeyframe && raster
    ? projectKeyframeConditionedQualificationScopeConstraints({
        exactPromptSha256,
        seed: seed as number,
        width: raster.width,
        height: raster.height,
        sourceArtifactSha256,
      })
    : Object.freeze({
        exactPromptSha256,
        ...(raster ? { height: raster.height } : {}),
        seed: seed as number,
        sourceArtifactSha256,
        ...(raster ? { width: raster.width } : {}),
      });
  return Object.freeze({
    recipe: Object.freeze({ ...payload.recipe }),
    workflowPackage: Object.freeze({
      artifactId: checkpoint.packageId,
      revisionId: checkpoint.revisionId,
      rawSourceSha256: checkpoint.rawSourceSha256,
      sourceGraphSha256: checkpoint.sourceGraphSha256,
    }),
    modelManifestSha256: payload.modelManifest.manifestSha256,
    declaredSettingsSha256: stableJsonSha256(settings),
    requiredInputs: Object.freeze(canonicalInputs),
    promptAuthorship: authorship,
    scopeConstraintsSha256: stableJsonSha256(scope),
  });
}

function resolveRecords(input: {
  readonly records: readonly RecipeQualificationRecord[];
  readonly evidenceEpoch: string;
  readonly facts: RecipeQualificationRuntimeFacts;
}): WorkflowPackageRunQualificationResolution {
  if (input.records.length === 0) {
    return resolveRecipeQualification({
      record: null,
      fallback: "candidate",
      current: input.facts,
    });
  }
  const records = [...input.records]
    .sort((left, right) => left.qualificationId.localeCompare(right.qualificationId));
  let firstMismatch: RecipeQualificationResolution | null = null;
  let sawExactEpoch = false;
  for (const record of records) {
    if (record.evidenceEpoch !== input.evidenceEpoch) continue;
    sawExactEpoch = true;
    const resolution = resolveRecipeQualification({
      record,
      fallback: "candidate",
      current: input.facts,
    });
    if (resolution.kind === "proven") return resolution;
    firstMismatch ??= resolution;
  }
  if (!sawExactEpoch) return unqualified("evidence-epoch-drift");
  return firstMismatch ?? unqualified("runtime-facts-unsupported");
}

/**
 * Pure applicability projection over already-validated immutable Run facts.
 * It has no queue, graph, binding, model, artifact-adoption, or receipt-write
 * capability; a Proven result is only a content-addressed read-model claim.
 */
export function projectWorkflowPackageRunQualification(input: {
  readonly job: JobRecord;
  readonly receipt: GenerationReceiptProjection;
  readonly checkpoint: WorkflowPackageRuntimeCheckpoint;
  readonly records: readonly RecipeQualificationRecord[];
}): WorkflowPackageRunQualificationProjection {
  let payload: WorkflowPackageJobPayload;
  let runPayloadSha256: string;
  try {
    if (input.job.kind !== "workflow-package") {
      throw new Error("Run is not a Workflow Package.");
    }
    payload = parseWorkflowPackageJobPayload(input.job.payload);
    runPayloadSha256 = stableJsonSha256(payload);
  } catch {
    return failureProjection({
      runId: input.job.id,
      reason: "run-evidence-invalid",
    });
  }
  const identity = {
    runId: input.job.id,
    runPayloadSha256,
    evidenceEpoch: payload.evidenceEpoch,
    recipe: payload.recipe,
  } as const;
  if (
    input.receipt.status !== "available"
    || input.receipt.run?.id !== input.job.id
    || input.receipt.run.kind !== "workflow-package"
  ) return failureProjection({ ...identity, reason: "receipt-unavailable" });
  if (
    input.receipt.evidenceEpoch !== payload.evidenceEpoch
    || input.checkpoint.runId !== input.job.id
    || input.checkpoint.evidenceEpoch !== payload.evidenceEpoch
  ) return failureProjection({ ...identity, reason: "evidence-epoch-drift" });
  const facts = runtimeFacts({ payload, checkpoint: input.checkpoint });
  if (!facts) {
    return failureProjection({ ...identity, reason: "runtime-facts-unsupported" });
  }
  return sealProjection({
    version: WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_VERSION,
    projection: WORKFLOW_PACKAGE_RUN_QUALIFICATION_PROJECTION_KIND,
    authority: AUTHORITY,
    ...identity,
    resolution: resolveRecords({
      records: input.records,
      evidenceEpoch: payload.evidenceEpoch,
      facts,
    }),
  });
}

/**
 * One generic pure-read seam for every Workflow Package receipt. Missing DB or
 * schema stays ordinary fail-closed evidence and never initializes SQLite.
 */
export function readWorkflowPackageRunQualification(input: {
  readonly runId: string;
  readonly receipt?: GenerationReceiptProjection;
  readonly dependencies?: WorkflowPackageRunQualificationDependencies;
}): WorkflowPackageRunQualificationProjection | null {
  const dependencies = input.dependencies ?? DEFAULT_DEPENDENCIES;
  const receipt = input.receipt ?? dependencies.readReceipt(input.runId);
  if (receipt.run?.kind !== "workflow-package") return null;

  const jobRead = dependencies.readJob(input.runId);
  if (jobRead.error || !jobRead.job) {
    return failureProjection({ runId: input.runId, reason: "run-read-failed" });
  }
  let payload: WorkflowPackageJobPayload;
  let runPayloadSha256: string | null = null;
  try {
    payload = parseWorkflowPackageJobPayload(jobRead.job.payload);
    runPayloadSha256 = stableJsonSha256(payload);
  } catch {
    return failureProjection({
      runId: input.runId,
      runPayloadSha256,
      evidenceEpoch: receipt.evidenceEpoch,
      reason: "run-evidence-invalid",
    });
  }

  let checkpoint: WorkflowPackageRuntimeCheckpoint;
  try {
    checkpoint = dependencies.readCheckpoint({
      runId: input.runId,
      evidenceEpoch: payload.evidenceEpoch,
    });
  } catch {
    return failureProjection({
      runId: input.runId,
      runPayloadSha256,
      evidenceEpoch: payload.evidenceEpoch,
      recipe: payload.recipe,
      reason: receipt.status === "available"
        ? "run-evidence-invalid"
        : "receipt-unavailable",
    });
  }

  let records: readonly RecipeQualificationRecord[];
  try {
    records = dependencies.listRecords(payload.recipe.id, payload.recipe.version);
  } catch {
    return failureProjection({
      runId: input.runId,
      runPayloadSha256,
      evidenceEpoch: payload.evidenceEpoch,
      recipe: payload.recipe,
      reason: "qualification-read-failed",
    });
  }
  return projectWorkflowPackageRunQualification({
    job: jobRead.job,
    receipt,
    checkpoint,
    records,
  });
}

/** Add the advisory projection without changing or appending receipt events. */
export function projectReceiptWithWorkflowPackageQualification(input: {
  readonly receipt: GenerationReceiptProjection;
  readonly qualification: WorkflowPackageRunQualificationProjection | null;
}): WorkflowPackageReceiptReadProjection {
  return input.qualification
    ? Object.freeze({
        ...input.receipt,
        workflowPackageQualification: input.qualification,
      })
    : input.receipt;
}
