import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  isProjectKeyframeConditionedRecipeRevision,
  type ProjectKeyframeConditionedRecipeRevision,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export const PROJECT_KEYFRAME_CONDITIONED_OUTPUT_CANDIDATE_VERSION = 1 as const;

const SAFE_PATH_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ProjectKeyframeConditionedOutputCandidate {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_OUTPUT_CANDIDATE_VERSION;
  readonly runId: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly resourceSourceSha256: string;
  readonly recipeRevision: ProjectKeyframeConditionedRecipeRevision;
  readonly outputReceiptEventId: string;
  readonly artifact: Readonly<{
    sha256: string;
    byteLength: number;
    ref: ComfyRef;
  }>;
  readonly settledAt: string;
  readonly outputCandidateSha256: string;
}

export class ProjectKeyframeConditionedOutputCandidateIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedOutputCandidateIntegrityError";
  }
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
  const snapshot: ComfyRef = {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: "output",
  };
  return badRef(snapshot) ? null : snapshot;
}

/**
 * Create the deterministic content-addressed view of one terminal output
 * receipt. This evidence is derived; it does not claim or mutate the Shot.
 */
export function createProjectKeyframeConditionedOutputCandidate(input: {
  readonly runId: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly resourceSourceSha256: string;
  readonly recipeRevision: ProjectKeyframeConditionedRecipeRevision;
  readonly outputReceiptEventId: string;
  readonly artifact: Readonly<{
    sha256: string;
    byteLength: number;
    ref: ComfyRef;
  }>;
  readonly settledAt: string;
}): ProjectKeyframeConditionedOutputCandidate {
  const ref = exactOutputRef(input.artifact.ref);
  if (
    !UUID_V4.test(input.runId)
    || !SAFE_PATH_TOKEN.test(input.projectId)
    || !SAFE_PATH_TOKEN.test(input.shotId)
    || !SHA256.test(input.resourceSourceSha256)
    || !isProjectKeyframeConditionedRecipeRevision(input.recipeRevision)
    || !SHA256.test(input.outputReceiptEventId)
    || !SHA256.test(input.artifact.sha256)
    || !Number.isSafeInteger(input.artifact.byteLength)
    || input.artifact.byteLength <= 0
    || !ref
    || typeof input.settledAt !== "string"
    || !Number.isFinite(Date.parse(input.settledAt))
  ) {
    throw new ProjectKeyframeConditionedOutputCandidateIntegrityError(
      "Conditioned project-keyframe output candidate evidence is malformed.",
    );
  }
  const material = Object.freeze({
    version: PROJECT_KEYFRAME_CONDITIONED_OUTPUT_CANDIDATE_VERSION,
    runId: input.runId,
    projectId: input.projectId,
    shotId: input.shotId,
    resourceSourceSha256: input.resourceSourceSha256,
    recipeRevision: input.recipeRevision,
    outputReceiptEventId: input.outputReceiptEventId,
    artifact: Object.freeze({
      sha256: input.artifact.sha256,
      byteLength: input.artifact.byteLength,
      ref: Object.freeze(ref),
    }),
    settledAt: input.settledAt,
  });
  return Object.freeze({
    ...material,
    outputCandidateSha256: stableJsonSha256(material),
  });
}
