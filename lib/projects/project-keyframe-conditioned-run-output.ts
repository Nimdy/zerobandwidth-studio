import type {
  ProjectKeyframeConditionedHumanReviewDisposition,
  ProjectKeyframeConditionedHumanReviewVerdict,
  ProjectKeyframeConditionedReviewAnswers,
  ProjectKeyframeConditionedReviewResponse,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";

export const PROJECT_KEYFRAME_CONDITIONED_RUN_OUTPUT_PROJECTION_VERSION = 1 as const;

export interface ProjectKeyframeConditionedRunOutputProjection {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_RUN_OUTPUT_PROJECTION_VERSION;
  readonly status: "awaiting-human-review" | "reviewed" | "adopted";
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly sourceSha256: string;
  readonly outputCandidateSha256: string;
  readonly source: Readonly<{
    href: string;
    artifactSha256: string;
    byteLength: number;
    characterId: string;
    characterName: string | null;
  }>;
  readonly outputReceipt: Readonly<{
    eventId: string;
    sha256: string;
    byteLength: number;
    mediaKind: "image";
  }>;
  readonly output: Readonly<{
    href: string;
    contentSha256: string;
  }>;
  readonly receiptHref: string;
  readonly humanReviewProtocol: Readonly<{
    version: 1;
    responses: readonly ProjectKeyframeConditionedReviewResponse[];
    questions: readonly Readonly<{ id: string; question: string }>[];
    deterministicRule: Readonly<{
      pass: "all answers are yes";
      fail: "at least one answer is no";
      partial: "no answer is no and at least one answer is unable";
    }>;
  }>;
  readonly review: Readonly<{
    eventId: string;
    payloadSha256: string;
    recordedAt: string;
    reviewerId: string;
    answers: ProjectKeyframeConditionedReviewAnswers;
    verdict: ProjectKeyframeConditionedHumanReviewVerdict;
    disposition: ProjectKeyframeConditionedHumanReviewDisposition;
    note: string | null;
  }> | null;
  readonly adoption: Readonly<{
    recordSha256: string;
    commandId: string;
    commandSha256: string;
    adopterId: string;
    adoptedAt: string;
  }> | null;
}
