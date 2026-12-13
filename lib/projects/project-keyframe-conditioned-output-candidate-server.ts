import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import {
  createProjectKeyframeConditionedOutputCandidate,
  type ProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  assertProjectKeyframeConditionedWorkflowPackageRunIdentity,
  isProjectKeyframeConditionedRecipeRevision,
  type ProjectKeyframeConditionedWorkflowPackageScope,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

const SAFE_PATH_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ProjectKeyframeConditionedOutputCandidateDependencies {
  readonly readJob: typeof readJobByIdReadOnly;
  readonly readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedOutputCandidateDependencies = {
  readJob: readJobByIdReadOnly,
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
};

export class ProjectKeyframeConditionedOutputCandidateAuthorityError extends Error {
  readonly code: "invalid-scope" | "evidence-unavailable" | "evidence-invalid";

  constructor(input: {
    code: ProjectKeyframeConditionedOutputCandidateAuthorityError["code"];
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "ProjectKeyframeConditionedOutputCandidateAuthorityError";
    this.code = input.code;
  }
}

function authorityError(
  code: ProjectKeyframeConditionedOutputCandidateAuthorityError["code"],
  message: string,
  cause?: unknown,
): ProjectKeyframeConditionedOutputCandidateAuthorityError {
  return new ProjectKeyframeConditionedOutputCandidateAuthorityError({
    code,
    message,
    cause,
  });
}

function assertScope(
  scope: ProjectKeyframeConditionedWorkflowPackageScope,
): ProjectKeyframeConditionedWorkflowPackageScope {
  const keys = scope && typeof scope === "object" && !Array.isArray(scope)
    ? Object.keys(scope).sort()
    : [];
  const expectedKeys = ["projectId", "runId", "shotId"];
  if (
    !scope
    || typeof scope !== "object"
    || Array.isArray(scope)
    || keys.length !== expectedKeys.length
    || keys.some((key, index) => key !== expectedKeys[index])
    || !SAFE_PATH_TOKEN.test(scope.projectId)
    || !SAFE_PATH_TOKEN.test(scope.shotId)
    || !UUID_V4.test(scope.runId)
  ) {
    throw authorityError(
      "invalid-scope",
      "Conditioned output-candidate scope requires exact project, Shot, and UUID-v4 Run ids.",
    );
  }
  return scope;
}

function exactOutputRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const ref = value as Partial<ComfyRef>;
  const keys = Object.keys(ref).sort();
  const expected = ["filename", "subfolder", "type"].sort();
  if (
    keys.length !== expected.length
    || keys.some((key, index) => key !== expected[index])
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || ref.type !== "output"
  ) return null;
  const result: ComfyRef = {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: "output",
  };
  return badRef(result) ? null : result;
}

/**
 * Read one exact terminal conditioned Run and derive its immutable candidate.
 * This uses only read-only Run/receipt projections and never reads or mutates
 * current project state. Absence is null; contradictory evidence fails closed.
 */
export function readProjectKeyframeConditionedOutputCandidate(
  scopeValue: ProjectKeyframeConditionedWorkflowPackageScope,
  dependencyOverrides: Partial<ProjectKeyframeConditionedOutputCandidateDependencies> = {},
): ProjectKeyframeConditionedOutputCandidate | null {
  const scope = assertScope(scopeValue);
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const runRead = dependencies.readJob(scope.runId);
  if (runRead.error) {
    throw authorityError(
      "evidence-unavailable",
      "Conditioned project-keyframe Run evidence is unavailable.",
    );
  }
  const job = runRead.job;
  if (!job) return null;
  if (
    job.id !== scope.runId
    || job.kind !== "workflow-package"
    || job.jobClass !== "gpu"
    || job.status !== "succeeded"
  ) {
    throw authorityError(
      "evidence-invalid",
      "The requested Run is not one exact succeeded conditioned Workflow Package Run.",
    );
  }

  let payload;
  try {
    payload = assertProjectKeyframeConditionedWorkflowPackagePayload(
      job.payload,
      scope,
    );
    assertProjectKeyframeConditionedWorkflowPackageRunIdentity(payload, {
      id: job.id,
      projectId: job.projectId,
      shotId: job.shotId,
      stage: job.stage,
      resourceType: job.resourceType ?? "",
      resourceId: job.resourceId ?? "",
    });
  } catch (error) {
    throw authorityError(
      "evidence-invalid",
      "The succeeded Run payload disagrees with the requested conditioned project-keyframe scope.",
      error,
    );
  }

  let checkpoint;
  try {
    checkpoint = dependencies.readCheckpoint({
      runId: scope.runId,
      evidenceEpoch: payload.evidenceEpoch,
    });
  } catch (error) {
    throw authorityError(
      "evidence-invalid",
      "The succeeded conditioned Run has no trustworthy terminal receipt checkpoint.",
      error,
    );
  }
  const expectedRawSourceSha256 = payload.package.expectedRevisionId.slice(
    payload.package.expectedRevisionId.indexOf("@sha256:") + "@sha256:".length,
  );
  if (
    checkpoint.runId !== scope.runId
    || checkpoint.evidenceEpoch !== payload.evidenceEpoch
    || checkpoint.packageId !== payload.package.artifactId
    || checkpoint.revisionId !== payload.package.expectedRevisionId
    || checkpoint.rawSourceSha256 !== expectedRawSourceSha256
    || checkpoint.submitted.state !== "present"
    || checkpoint.executed.state !== "present"
    || checkpoint.submitted.promptId !== checkpoint.executed.promptId
    || job.promptId !== checkpoint.executed.promptId
    || payload.contractVersion !== 2
    || !checkpoint.modelManifest
    || stableJsonSha256(checkpoint.modelManifest)
      !== stableJsonSha256(payload.modelManifest)
  ) {
    throw authorityError(
      "evidence-invalid",
      "The conditioned Run and terminal receipt package authority disagree.",
    );
  }

  const binding = checkpoint.outputs.length === 1
    ? checkpoint.outputs[0]
    : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const outputRef = exactOutputRef(identity?.locator);
  if (
    !binding
    || binding.direction !== "output"
    || binding.contractVersion !== 2
    || binding.role !== payload.output.role
    || binding.ordinal !== 0
    || binding.mediaKind !== payload.output.mediaKind
    || binding.state !== "present"
    || !identity
    || identity.mediaKind !== payload.output.mediaKind
    || !SHA256.test(identity.sha256)
    || identity.artifactId !== `sha256:${identity.sha256}`
    || !Number.isSafeInteger(identity.byteLength)
    || identity.byteLength <= 0
    || !outputRef
    || binding.latestEvent.runId !== scope.runId
    || binding.latestEvent.evidenceEpoch !== payload.evidenceEpoch
    || binding.latestEvent.link !== "output-artifact"
    || binding.latestEvent.state !== "present"
    || !SHA256.test(binding.latestEvent.eventId)
    || !Number.isFinite(Date.parse(binding.latestEvent.recordedAt))
  ) {
    throw authorityError(
      "evidence-invalid",
      "The conditioned Run must own one exact present generated-image ordinal-zero receipt output.",
    );
  }

  try {
    const recipeRevision = `${payload.recipe.id}@${payload.recipe.version}`;
    if (!isProjectKeyframeConditionedRecipeRevision(recipeRevision)) {
      throw new Error("Unsupported conditioned output recipe revision.");
    }
    return createProjectKeyframeConditionedOutputCandidate({
      runId: scope.runId,
      projectId: scope.projectId,
      shotId: scope.shotId,
      resourceSourceSha256: payload.resource.sourceSha256,
      recipeRevision,
      outputReceiptEventId: binding.latestEvent.eventId,
      artifact: {
        sha256: identity.sha256,
        byteLength: identity.byteLength,
        ref: outputRef,
      },
      settledAt: binding.latestEvent.recordedAt,
    });
  } catch (error) {
    throw authorityError(
      "evidence-invalid",
      "The conditioned Run output candidate could not be derived from its receipt.",
      error,
    );
  }
}
