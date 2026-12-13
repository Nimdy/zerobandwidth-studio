import type { projectKeyframeConditionedRecipeFor } from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";

/**
 * Client-safe proof for explicitly promoting one already-reviewed conditioned
 * project-keyframe Run. It contains identities only. The server reconstructs
 * every qualification field from immutable Run and receipt evidence.
 */
export const PROJECT_KEYFRAME_CONDITIONED_QUALIFICATION_INPUT_VERSION = 1 as const;

export interface ProjectKeyframeConditionedQualificationInput {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_QUALIFICATION_INPUT_VERSION;
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly resourceSourceSha256: string;
  readonly sourceArtifactSha256: string;
  readonly outputCandidateSha256: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  readonly outputByteLength: number;
  readonly humanReviewEventId: string;
  readonly humanReviewPayloadSha256: string;
  readonly humanQualificationAttestation: true;
  readonly issuerId: string;
}

export interface ProjectKeyframeConditionedQualificationProjection {
  readonly version: 1;
  readonly runId: string;
  readonly recipe: Readonly<ReturnType<typeof projectKeyframeConditionedRecipeFor>>;
  readonly projectionId: string;
  readonly resolution: Readonly<
    | {
        readonly kind: "proven";
        readonly qualificationId: string;
        readonly qualificationSha256: string;
        readonly scopeId: string;
      }
    | {
        readonly kind: "candidate" | "unqualified";
        readonly qualificationId: null;
        readonly qualificationSha256: null;
        readonly scopeId: null;
        readonly reason: string;
      }
  >;
}

export interface ProjectKeyframeConditionedQualificationIssueResult
  extends ProjectKeyframeConditionedQualificationProjection {
  readonly inserted: boolean;
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SAFE_SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const INPUT_KEYS = Object.freeze([
  "version",
  "projectId",
  "shotId",
  "runId",
  "resourceSourceSha256",
  "sourceArtifactSha256",
  "outputCandidateSha256",
  "outputReceiptEventId",
  "outputSha256",
  "outputByteLength",
  "humanReviewEventId",
  "humanReviewPayloadSha256",
  "humanQualificationAttestation",
  "issuerId",
] as const);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...INPUT_KEYS].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function plainText(value: unknown, maxLength = 200): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value === value.trim()
    && !CONTROL_CHARACTER.test(value);
}

export function parseProjectKeyframeConditionedQualificationInput(
  value: unknown,
): ProjectKeyframeConditionedQualificationInput | null {
  const input = record(value);
  if (
    !input
    || !exactKeys(input)
    || input.version !== PROJECT_KEYFRAME_CONDITIONED_QUALIFICATION_INPUT_VERSION
    || typeof input.projectId !== "string"
    || !SAFE_SCOPE_ID.test(input.projectId)
    || typeof input.shotId !== "string"
    || !SAFE_SCOPE_ID.test(input.shotId)
    || typeof input.runId !== "string"
    || !UUID_V4.test(input.runId)
    || ![
      input.resourceSourceSha256,
      input.sourceArtifactSha256,
      input.outputCandidateSha256,
      input.outputReceiptEventId,
      input.outputSha256,
      input.humanReviewEventId,
      input.humanReviewPayloadSha256,
    ].every((digest) => typeof digest === "string" && SHA256.test(digest))
    || !Number.isSafeInteger(input.outputByteLength)
    || (input.outputByteLength as number) <= 0
    || input.humanQualificationAttestation !== true
    || !plainText(input.issuerId)
  ) return null;

  return Object.freeze({
    version: PROJECT_KEYFRAME_CONDITIONED_QUALIFICATION_INPUT_VERSION,
    projectId: input.projectId,
    shotId: input.shotId,
    runId: input.runId,
    resourceSourceSha256: input.resourceSourceSha256 as string,
    sourceArtifactSha256: input.sourceArtifactSha256 as string,
    outputCandidateSha256: input.outputCandidateSha256 as string,
    outputReceiptEventId: input.outputReceiptEventId as string,
    outputSha256: input.outputSha256 as string,
    outputByteLength: input.outputByteLength as number,
    humanReviewEventId: input.humanReviewEventId as string,
    humanReviewPayloadSha256: input.humanReviewPayloadSha256 as string,
    humanQualificationAttestation: true,
    issuerId: input.issuerId,
  });
}

export function projectKeyframeConditionedQualificationInput(
  value: ProjectKeyframeConditionedQualificationInput,
): ProjectKeyframeConditionedQualificationInput {
  const parsed = parseProjectKeyframeConditionedQualificationInput(value);
  if (!parsed) {
    throw new Error(
      "Conditioned project-keyframe qualification proof is malformed or contains unsupported authority.",
    );
  }
  return parsed;
}
