import "server-only";

import { createHash } from "node:crypto";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  projectKeyframeConditionedQualificationDeclaredSettings,
  projectKeyframeConditionedQualificationScopeConstraints,
} from "@/lib/qualification/project-keyframe-conditioned-qualification-facts";
import {
  createRecipeQualificationRecord,
  type RecipeQualificationRecord,
} from "@/lib/qualification/recipe-qualification-record";
import {
  appendRecipeQualificationRecordIdempotent,
  listRecipeQualificationRecords,
} from "@/lib/qualification/recipe-qualification-store";
import {
  projectWorkflowPackageRunQualification,
  type WorkflowPackageRunQualificationProjection,
} from "@/lib/qualification/workflow-package-run-qualification";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { isExecutionMemoryMeasurementEvent } from "@/lib/receipts/execution-memory";
import type {
  GenerationReceiptEvent,
  GenerationReceiptLink,
  GenerationReceiptProjection,
} from "@/lib/receipts/types";
import {
  readWorkflowPackageRuntimeCheckpoint,
  type WorkflowPackageRuntimeCheckpoint,
} from "@/lib/receipts/workflow-package-runtime";
import {
  parseProjectKeyframeConditionedQualificationInput,
  type ProjectKeyframeConditionedQualificationInput,
  type ProjectKeyframeConditionedQualificationIssueResult,
  type ProjectKeyframeConditionedQualificationProjection,
} from "@/lib/projects/project-keyframe-conditioned-qualification-contract";
import {
  readProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate-server";
import {
  readProjectKeyframeConditionedHumanReview,
} from "@/lib/projects/project-keyframe-conditioned-review";
import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  isProjectKeyframeConditionedRecipe,
  PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
  projectKeyframeConditionedWorkflowPackageSource,
  type ProjectKeyframeConditionedWorkflowPackageScope,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { parsePromptAuthorshipEvidence } from "@/lib/projects/prompt-authorship-evidence-server";
import {
  readJobByIdReadOnly,
  type JobByIdReadProjection,
} from "@/lib/projects/workflow-package-job-read-store";

type Scope = ProjectKeyframeConditionedWorkflowPackageScope;

export interface ProjectKeyframeConditionedQualificationDependencies {
  readonly readJob: (runId: string) => JobByIdReadProjection;
  readonly readReceipt: (runId: string) => GenerationReceiptProjection;
  readonly readCheckpoint: (input: {
    readonly runId: string;
    readonly evidenceEpoch: string;
  }) => WorkflowPackageRuntimeCheckpoint;
  readonly readCandidate: typeof readProjectKeyframeConditionedOutputCandidate;
  readonly readReview: typeof readProjectKeyframeConditionedHumanReview;
  readonly readArtifact: typeof readExactLocalArtifactBytes;
  readonly listRecords: typeof listRecipeQualificationRecords;
  readonly appendRecord: typeof appendRecipeQualificationRecordIdempotent;
  readonly now: () => string;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedQualificationDependencies = {
  readJob: readJobByIdReadOnly,
  readReceipt: readGenerationReceipt,
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  readCandidate: readProjectKeyframeConditionedOutputCandidate,
  readReview: readProjectKeyframeConditionedHumanReview,
  readArtifact: readExactLocalArtifactBytes,
  listRecords: listRecipeQualificationRecords,
  appendRecord: appendRecipeQualificationRecordIdempotent,
  now: () => new Date().toISOString(),
};

export class ProjectKeyframeConditionedQualificationError extends Error {
  readonly code:
    | "not-found"
    | "malformed-proof"
    | "path-mismatch"
    | "evidence-invalid"
    | "not-approved";
  readonly status: 400 | 404 | 409;

  constructor(input: {
    code: ProjectKeyframeConditionedQualificationError["code"];
    status: ProjectKeyframeConditionedQualificationError["status"];
    message: string;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "ProjectKeyframeConditionedQualificationError";
    this.code = input.code;
    this.status = input.status;
  }
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function binding(payload: { readonly bindings: readonly { readonly slotId: string; readonly value: unknown }[] }, slotId: string): unknown {
  return payload.bindings.find((entry) => entry.slotId === slotId)?.value;
}

function presentEvent(
  receipt: GenerationReceiptProjection,
  link: GenerationReceiptLink,
): GenerationReceiptEvent {
  const projection = receipt.links[link];
  if (projection.state !== "present" || !projection.latestEvent) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: `Conditioned project-keyframe qualification lacks present ${link} evidence.`,
    });
  }
  return projection.latestEvent;
}

function publicProjection(
  value: WorkflowPackageRunQualificationProjection,
): ProjectKeyframeConditionedQualificationProjection {
  if (!isProjectKeyframeConditionedRecipe(value.recipe)) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "The Run is not the conditioned project-keyframe Recipe.",
    });
  }
  return Object.freeze({
    version: 1 as const,
    runId: value.runId,
    recipe: Object.freeze({ ...value.recipe }),
    projectionId: value.projectionId,
    resolution: Object.freeze({ ...value.resolution }),
  }) as ProjectKeyframeConditionedQualificationProjection;
}

function exactRunEvidence(
  scope: Scope,
  dependencies: ProjectKeyframeConditionedQualificationDependencies,
) {
  const read = dependencies.readJob(scope.runId);
  if (read.error || !read.job) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "not-found",
      status: 404,
      message: "Conditioned project-keyframe Run was not found.",
    });
  }
  let payload;
  try {
    payload = assertProjectKeyframeConditionedWorkflowPackagePayload(
      read.job.payload,
      scope,
    );
  } catch (error) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe Run payload is invalid.",
      cause: error,
    });
  }
  if (payload.contractVersion !== 2) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe qualification requires a model-bound package payload.",
    });
  }
  const receipt = dependencies.readReceipt(scope.runId);
  let checkpoint;
  try {
    checkpoint = dependencies.readCheckpoint({
      runId: scope.runId,
      evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    });
  } catch (error) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe runtime checkpoint is invalid.",
      cause: error,
    });
  }
  if (
    read.job.status !== "succeeded"
    || receipt.status !== "available"
    || receipt.run?.id !== scope.runId
    || receipt.run.status !== "succeeded"
    || receipt.evidenceEpoch !== PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH
    || checkpoint.runId !== scope.runId
    || checkpoint.evidenceEpoch !== PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH
  ) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe qualification requires one succeeded fully receipted Run.",
    });
  }
  const records = dependencies.listRecords(payload.recipe.id, payload.recipe.version);
  return { job: read.job, payload, receipt, checkpoint, records };
}

function projectionFor(input: ReturnType<typeof exactRunEvidence>, records = input.records) {
  return projectWorkflowPackageRunQualification({
    job: input.job,
    receipt: input.receipt,
    checkpoint: input.checkpoint,
    records,
  });
}

export function readProjectKeyframeConditionedQualification(
  scope: Scope,
  dependencyOverrides: Partial<ProjectKeyframeConditionedQualificationDependencies> = {},
): ProjectKeyframeConditionedQualificationProjection {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  return publicProjection(projectionFor(exactRunEvidence(scope, dependencies)));
}

export async function issueProjectKeyframeConditionedQualification(
  value: ProjectKeyframeConditionedQualificationInput,
  dependencyOverrides: Partial<ProjectKeyframeConditionedQualificationDependencies> = {},
): Promise<ProjectKeyframeConditionedQualificationIssueResult> {
  const input = parseProjectKeyframeConditionedQualificationInput(value);
  if (!input) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "malformed-proof",
      status: 400,
      message: "Conditioned project-keyframe qualification proof is malformed.",
    });
  }
  const scope = {
    projectId: input.projectId,
    shotId: input.shotId,
    runId: input.runId,
  };
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const run = exactRunEvidence(scope, dependencies);
  const source = projectKeyframeConditionedWorkflowPackageSource(run.payload);
  const sourceArtifact = source.characterAuthority.snapshot.sourceArtifact;
  const candidate = dependencies.readCandidate(scope);
  const review = dependencies.readReview(scope);
  if (!candidate || !review) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "not-approved",
      status: 409,
      message: "Conditioned project-keyframe qualification requires an immutable Human Review.",
    });
  }
  if (
    input.resourceSourceSha256 !== candidate.resourceSourceSha256
    || input.resourceSourceSha256 !== run.payload.resource.sourceSha256
    || input.sourceArtifactSha256 !== sourceArtifact.artifactSha256
    || input.outputCandidateSha256 !== candidate.outputCandidateSha256
    || input.outputReceiptEventId !== candidate.outputReceiptEventId
    || input.outputSha256 !== candidate.artifact.sha256
    || input.outputByteLength !== candidate.artifact.byteLength
    || input.humanReviewEventId !== review.eventId
    || input.humanReviewPayloadSha256 !== review.payloadSha256
    || review.projectId !== input.projectId
    || review.shotId !== input.shotId
    || review.runId !== input.runId
    || review.sourceSha256 !== candidate.resourceSourceSha256
    || review.outputCandidateSha256 !== candidate.outputCandidateSha256
    || review.outputReceiptEventId !== candidate.outputReceiptEventId
    || review.outputSha256 !== candidate.artifact.sha256
    || review.outputByteLength !== candidate.artifact.byteLength
    || review.verdict !== "pass"
    || review.disposition !== "approved"
  ) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "not-approved",
      status: 409,
      message: "Conditioned project-keyframe qualification proof is stale, conflicting, or not approved.",
    });
  }
  try {
    await dependencies.readArtifact(candidate.artifact.ref, {
      sha256: candidate.artifact.sha256,
      byteLength: candidate.artifact.byteLength,
    });
  } catch (error) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe output bytes drifted after Human Review.",
      cause: error,
    });
  }

  const current = projectionFor(run);
  if (current.resolution.kind === "unqualified") {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: `Conditioned project-keyframe runtime facts are unsupported (${current.resolution.reason}).`,
    });
  }
  const citing = run.records.filter((record) =>
    record.qualifyingRuns.some(({ runId }) => runId === input.runId));
  for (const record of citing) {
    const existing = projectionFor(run, [record]);
    if (existing.resolution.kind === "proven") {
      return Object.freeze({
        ...publicProjection(existing),
        inserted: false,
      });
    }
  }
  if (citing.length > 0) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "An existing qualification cites this Run but is outside its current immutable scope.",
    });
  }

  const prompt = binding(run.payload, "prompt");
  const seed = binding(run.payload, "seed");
  const width = binding(run.payload, "width");
  const height = binding(run.payload, "height");
  const authorship = parsePromptAuthorshipEvidence(run.payload.intent.promptAuthorship);
  if (
    typeof prompt !== "string"
    || !Number.isSafeInteger(seed)
    || !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || !authorship
    || authorship.currentPromptSha256 !== sha256Text(prompt)
  ) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe prompt, seed, raster, or authorship evidence is invalid.",
    });
  }
  const facts = {
    exactPromptSha256: authorship.currentPromptSha256,
    seed: seed as number,
    width: width as number,
    height: height as number,
    sourceArtifactSha256: sourceArtifact.artifactSha256,
  };
  const settings = projectKeyframeConditionedQualificationDeclaredSettings(facts);
  const constraints = projectKeyframeConditionedQualificationScopeConstraints(facts);
  const intentEvent = presentEvent(run.receipt, "intent");
  const workflowPackageEvent = presentEvent(run.receipt, "workflow-package");
  const bindingsEvent = presentEvent(run.receipt, "declared-bindings");
  const submittedEvent = presentEvent(run.receipt, "submitted-graph");
  const executedEvent = presentEvent(run.receipt, "executed-graph");
  const outputEvent = presentEvent(run.receipt, "output-artifact");
  const verdictEvent = presentEvent(run.receipt, "human-verdict");
  const measurementEvents = run.receipt.history.filter((event) => event.link === "measurements");
  const onlyExecutionMeasurements = measurementEvents.some(isExecutionMemoryMeasurementEvent)
    && measurementEvents.every((event) => event.state === "not-run" || isExecutionMemoryMeasurementEvent(event));
  if (
    outputEvent.eventId !== candidate.outputReceiptEventId
    || verdictEvent.eventId !== review.eventId
    || verdictEvent.payloadSha256 !== review.payloadSha256
    || (run.receipt.links.measurements.state !== "not-run" && !onlyExecutionMeasurements)
  ) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe receipt links disagree with the reviewed output.",
    });
  }
  const record = createRecipeQualificationRecord({
    scope: {
      id: "project-keyframe-character-qwen-exact-source-prompt-seed-raster",
      statement: "The conditioned project-keyframe Recipe is proven only for this exact source, prompt, seed, and raster.",
      constraints,
      constraintsSha256: stableJsonSha256(constraints),
      limitations: [
        "Does not qualify another source, prompt, seed, raster, package, graph, model manifest, or unreviewed output.",
      ],
    },
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    recipe: run.payload.recipe,
    workflowPackage: {
      artifactId: run.checkpoint.packageId,
      revisionId: run.checkpoint.revisionId,
      rawSourceSha256: run.checkpoint.rawSourceSha256,
      sourceGraphSha256: run.checkpoint.sourceGraphSha256,
    },
    modelManifest: run.payload.modelManifest,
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
    promptAuthorship: authorship.kind,
    evidenceCriteria: [
      {
        id: "artifact-human-review",
        version: "1",
        statement: "The exact output has an artifact-bound pass/approved Human Verdict.",
      },
      {
        id: "submitted-executed-parity",
        version: "1",
        statement: "The Run has identical submitted and executed graph evidence.",
      },
    ],
    qualifyingRuns: [{
      runId: input.runId,
      intentEventId: intentEvent.eventId,
      workflowPackageEventId: workflowPackageEvent.eventId,
      declaredBindingsEventId: bindingsEvent.eventId,
      submittedGraphEventId: submittedEvent.eventId,
      executedGraphEventId: executedEvent.eventId,
      outputArtifactEventId: outputEvent.eventId,
      outputArtifactSha256: candidate.artifact.sha256,
      measurementsEventId: null,
      measurementSetSha256: null,
      instrumentManifestSha256: null,
      humanVerdictEventId: verdictEvent.eventId,
      humanVerdictPayloadSha256: verdictEvent.payloadSha256,
      verdict: "pass",
      disposition: "approved",
    }],
    issuedBy: input.issuerId,
    issuedAt: dependencies.now(),
  });
  const preflight = projectionFor(run, [record]);
  if (preflight.resolution.kind !== "proven") {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Constructed qualification does not resolve against the exact immutable Run.",
    });
  }
  let persisted: RecipeQualificationRecord;
  let inserted: boolean;
  try {
    const append = dependencies.appendRecord(record);
    persisted = append.record;
    inserted = append.inserted;
  } catch (error) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned project-keyframe qualification could not be appended from receipt authority.",
      cause: error,
    });
  }
  const finalProjection = projectionFor(run, [persisted]);
  if (
    finalProjection.resolution.kind !== "proven"
    || finalProjection.resolution.qualificationId !== persisted.qualificationId
  ) {
    throw new ProjectKeyframeConditionedQualificationError({
      code: "evidence-invalid",
      status: 409,
      message: "Persisted qualification does not resolve against the exact immutable Run.",
    });
  }
  return Object.freeze({
    ...publicProjection(finalProjection),
    inserted,
  });
}
