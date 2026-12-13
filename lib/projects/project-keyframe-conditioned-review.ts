import "server-only";

import {
  appendGenerationReceiptEvidence,
} from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import {
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptEvent,
  type JsonValue,
} from "@/lib/receipts/types";
import {
  readProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate-server";
import type {
  ProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION,
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
  deriveProjectKeyframeConditionedHumanReviewVerdict,
  parseProjectKeyframeConditionedHumanReviewInput,
  type ProjectKeyframeConditionedHumanReviewDisposition,
  type ProjectKeyframeConditionedHumanReviewInput,
  type ProjectKeyframeConditionedHumanReviewVerdict,
  type ProjectKeyframeConditionedReviewAnswers,
  type ProjectKeyframeConditionedReviewQuestionId,
  type ProjectKeyframeConditionedReviewResponse,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import {
  PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  readExactLocalArtifactBytes,
} from "@/lib/projects/local-artifact-identity";

export const PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_CONTRACT =
  "project-keyframe-conditioned-human-review" as const;

export interface ProjectKeyframeConditionedHumanReviewEvidence {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION;
  readonly eventId: string;
  readonly eventKey: string;
  readonly payloadSha256: string;
  readonly recordedAt: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly sourceSha256: string;
  readonly outputCandidateSha256: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  readonly outputByteLength: number;
  readonly reviewerId: string;
  readonly answers: ProjectKeyframeConditionedReviewAnswers;
  readonly verdict: ProjectKeyframeConditionedHumanReviewVerdict;
  readonly disposition: ProjectKeyframeConditionedHumanReviewDisposition;
  readonly note: string | null;
}

export interface ProjectKeyframeConditionedHumanReviewResult {
  readonly eventId: string;
  readonly eventKey: string;
  readonly inserted: boolean;
  readonly outputSha256: string;
  readonly verdict: ProjectKeyframeConditionedHumanReviewVerdict;
  readonly disposition: ProjectKeyframeConditionedHumanReviewDisposition;
}

export interface ProjectKeyframeConditionedHumanReviewDependencies {
  readonly readCandidate: typeof readProjectKeyframeConditionedOutputCandidate;
  readonly readReceipt: typeof readGenerationReceipt;
  readonly readExactArtifact: typeof readExactLocalArtifactBytes;
  readonly appendEvidence: typeof appendGenerationReceiptEvidence;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedHumanReviewDependencies = {
  readCandidate: readProjectKeyframeConditionedOutputCandidate,
  readReceipt: readGenerationReceipt,
  readExactArtifact: readExactLocalArtifactBytes,
  appendEvidence: appendGenerationReceiptEvidence,
};

export class ProjectKeyframeConditionedHumanReviewIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedHumanReviewIntegrityError";
  }
}

const PAYLOAD_KEYS = [
  "contractVersion",
  "contract",
  "reviewVersion",
  "artifactSha256",
  "verdict",
  "disposition",
  "actor",
  "humanAttestation",
  "reviewerId",
  "note",
  "binding",
  "outputReceipt",
  "answers",
  "authority",
  "claimBoundary",
] as const;
const BINDING_KEYS = [
  "projectId",
  "shotId",
  "runId",
  "sourceSha256",
  "outputCandidateSha256",
] as const;
const OUTPUT_KEYS = ["eventId", "sha256", "byteLength"] as const;
const ANSWER_KEYS = ["id", "question", "response"] as const;
const AUTHORITY_KEYS = [
  "automatedVerdictAllowed",
  "shotMutationWritten",
  "adoptionWritten",
] as const;
const CLAIM_KEYS = ["reviewScope", "adoptionRequired"] as const;
const RESPONSE_SET = new Set<ProjectKeyframeConditionedReviewResponse>([
  "yes",
  "no",
  "unable",
]);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function scopeFor(input: Pick<
  ProjectKeyframeConditionedHumanReviewInput,
  "projectId" | "shotId" | "runId"
>) {
  return { projectId: input.projectId, shotId: input.shotId, runId: input.runId };
}

function canonicalEventKey(candidate: ProjectKeyframeConditionedOutputCandidate): string {
  return `human-verdict:project-keyframe-conditioned-v1:${candidate.runId}`;
}

function exactCandidate(
  input: Pick<
    ProjectKeyframeConditionedHumanReviewInput,
    | "projectId"
    | "shotId"
    | "runId"
    | "sourceSha256"
    | "outputCandidateSha256"
    | "outputReceiptEventId"
    | "outputSha256"
  >,
  dependencies: ProjectKeyframeConditionedHumanReviewDependencies,
): ProjectKeyframeConditionedOutputCandidate {
  const candidate = dependencies.readCandidate(scopeFor(input));
  if (
    !candidate
    || candidate.projectId !== input.projectId
    || candidate.shotId !== input.shotId
    || candidate.runId !== input.runId
    || candidate.resourceSourceSha256 !== input.sourceSha256
    || candidate.outputCandidateSha256 !== input.outputCandidateSha256
    || candidate.outputReceiptEventId !== input.outputReceiptEventId
    || candidate.artifact.sha256 !== input.outputSha256
  ) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "Conditioned project-keyframe Human Review does not match the exact output Candidate.",
    );
  }
  return candidate;
}

function reviewEvent(
  candidate: ProjectKeyframeConditionedOutputCandidate,
  dependencies: ProjectKeyframeConditionedHumanReviewDependencies,
): GenerationReceiptEvent | null {
  const receipt = dependencies.readReceipt(candidate.runId);
  if (
    receipt.status !== "available"
    || receipt.evidenceEpoch !== PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH
    || receipt.run?.id !== candidate.runId
    || receipt.run.status !== "succeeded"
    || receipt.links["submitted-graph"].state !== "present"
    || receipt.links["executed-graph"].state !== "present"
    || receipt.links["output-artifact"].state !== "present"
  ) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "Conditioned project-keyframe Human Review requires one succeeded, fully receipted Run.",
    );
  }
  const eventKey = canonicalEventKey(candidate);
  const events = receipt.history.filter(
    (event) => event.link === "human-verdict"
      && event.eventKey !== "initial:human-verdict",
  );
  if (events.some((event) => event.eventKey !== eventKey) || events.length > 1) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "The conditioned project-keyframe Run has conflicting Human Verdict evidence.",
    );
  }
  if (events.length === 0) {
    if (receipt.links["human-verdict"].state !== "not-run") {
      throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
        "The conditioned project-keyframe Human Verdict projection is not canonical.",
      );
    }
    return null;
  }
  if (
    receipt.links["human-verdict"].state !== "present"
    || receipt.links["human-verdict"].latestEvent?.eventId !== events[0].eventId
  ) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "The conditioned project-keyframe Human Verdict projection disagrees with its event.",
    );
  }
  return events[0];
}

function parseEvidence(
  event: GenerationReceiptEvent,
  candidate: ProjectKeyframeConditionedOutputCandidate,
): ProjectKeyframeConditionedHumanReviewEvidence {
  const payload = record(event.payload);
  const binding = record(payload?.binding);
  const output = record(payload?.outputReceipt);
  const authority = record(payload?.authority);
  const boundary = record(payload?.claimBoundary);
  if (
    !payload
    || !exactKeys(payload, PAYLOAD_KEYS)
    || payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
    || payload.contract !== PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_CONTRACT
    || payload.reviewVersion !== PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION
    || payload.artifactSha256 !== candidate.artifact.sha256
    || payload.actor !== "human"
    || payload.humanAttestation !== true
    || typeof payload.reviewerId !== "string"
    || payload.reviewerId.trim().length === 0
    || (payload.note !== null && typeof payload.note !== "string")
    || !binding
    || !exactKeys(binding, BINDING_KEYS)
    || binding.projectId !== candidate.projectId
    || binding.shotId !== candidate.shotId
    || binding.runId !== candidate.runId
    || binding.sourceSha256 !== candidate.resourceSourceSha256
    || binding.outputCandidateSha256 !== candidate.outputCandidateSha256
    || !output
    || !exactKeys(output, OUTPUT_KEYS)
    || output.eventId !== candidate.outputReceiptEventId
    || output.sha256 !== candidate.artifact.sha256
    || output.byteLength !== candidate.artifact.byteLength
    || !authority
    || !exactKeys(authority, AUTHORITY_KEYS)
    || authority.automatedVerdictAllowed !== false
    || authority.shotMutationWritten !== false
    || authority.adoptionWritten !== false
    || !boundary
    || !exactKeys(boundary, CLAIM_KEYS)
    || boundary.reviewScope !== "output-eligibility-only"
    || boundary.adoptionRequired !== true
    || !Array.isArray(payload.answers)
    || payload.answers.length !== PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.length
  ) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "Conditioned project-keyframe Human Review evidence is malformed or cross-linked incorrectly.",
    );
  }
  const answers = {} as Record<
    ProjectKeyframeConditionedReviewQuestionId,
    ProjectKeyframeConditionedReviewResponse
  >;
  for (let index = 0; index < PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.length; index += 1) {
    const question = PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS[index];
    const answer = record(payload.answers[index]);
    if (
      !answer
      || !exactKeys(answer, ANSWER_KEYS)
      || answer.id !== question.id
      || answer.question !== question.question
      || !RESPONSE_SET.has(answer.response as ProjectKeyframeConditionedReviewResponse)
    ) {
      throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
        "Conditioned project-keyframe Human Review answers do not match the fixed protocol.",
      );
    }
    answers[question.id] = answer.response as ProjectKeyframeConditionedReviewResponse;
  }
  const frozenAnswers = Object.freeze(answers) as ProjectKeyframeConditionedReviewAnswers;
  const derived = deriveProjectKeyframeConditionedHumanReviewVerdict(frozenAnswers);
  if (payload.verdict !== derived.verdict || payload.disposition !== derived.disposition) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "Conditioned project-keyframe Human Review verdict does not follow its answers.",
    );
  }
  return Object.freeze({
    version: PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION,
    eventId: event.eventId,
    eventKey: event.eventKey,
    payloadSha256: event.payloadSha256,
    recordedAt: event.recordedAt,
    projectId: candidate.projectId,
    shotId: candidate.shotId,
    runId: candidate.runId,
    sourceSha256: candidate.resourceSourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.artifact.sha256,
    outputByteLength: candidate.artifact.byteLength,
    reviewerId: payload.reviewerId,
    answers: frozenAnswers,
    verdict: derived.verdict,
    disposition: derived.disposition,
    note: payload.note as string | null,
  });
}

export function readProjectKeyframeConditionedHumanReview(
  scope: { readonly projectId: string; readonly shotId: string; readonly runId: string },
  dependencyOverrides: Partial<ProjectKeyframeConditionedHumanReviewDependencies> = {},
): ProjectKeyframeConditionedHumanReviewEvidence | null {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const candidate = dependencies.readCandidate(scope);
  if (!candidate) return null;
  const event = reviewEvent(candidate, dependencies);
  return event ? parseEvidence(event, candidate) : null;
}

export async function recordProjectKeyframeConditionedHumanReview(
  value: ProjectKeyframeConditionedHumanReviewInput,
  dependencyOverrides: Partial<ProjectKeyframeConditionedHumanReviewDependencies> = {},
): Promise<ProjectKeyframeConditionedHumanReviewResult> {
  const input = parseProjectKeyframeConditionedHumanReviewInput(value);
  if (!input) {
    throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
      "Conditioned project-keyframe Human Review input is malformed or inconsistent.",
    );
  }
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const candidate = exactCandidate(input, dependencies);
  const existing = reviewEvent(candidate, dependencies);
  if (existing) {
    const prior = parseEvidence(existing, candidate);
    if (
      prior.reviewerId !== input.reviewerId
      || prior.note !== input.note
      || prior.verdict !== input.verdict
      || PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.some(
        ({ id }) => prior.answers[id] !== input.answers[id],
      )
    ) {
      throw new ProjectKeyframeConditionedHumanReviewIntegrityError(
        "The conditioned project-keyframe Run already has a conflicting Human Verdict.",
      );
    }
  }
  const current = await dependencies.readExactArtifact(candidate.artifact.ref, {
    sha256: candidate.artifact.sha256,
    byteLength: candidate.artifact.byteLength,
  });
  const derived = deriveProjectKeyframeConditionedHumanReviewVerdict(input.answers);
  const eventKey = canonicalEventKey(candidate);
  const result = dependencies.appendEvidence({
    runId: candidate.runId,
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    eventKey,
    link: "human-verdict",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      contract: PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_CONTRACT,
      reviewVersion: PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION,
      artifactSha256: current.sha256,
      verdict: derived.verdict,
      disposition: derived.disposition,
      actor: "human",
      humanAttestation: true,
      reviewerId: input.reviewerId,
      note: input.note,
      binding: {
        projectId: candidate.projectId,
        shotId: candidate.shotId,
        runId: candidate.runId,
        sourceSha256: candidate.resourceSourceSha256,
        outputCandidateSha256: candidate.outputCandidateSha256,
      },
      outputReceipt: {
        eventId: candidate.outputReceiptEventId,
        sha256: current.sha256,
        byteLength: current.byteLength,
      },
      answers: PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map((question) => ({
        id: question.id,
        question: question.question,
        response: input.answers[question.id],
      })),
      authority: {
        automatedVerdictAllowed: false,
        shotMutationWritten: false,
        adoptionWritten: false,
      },
      claimBoundary: {
        reviewScope: "output-eligibility-only",
        adoptionRequired: true,
      },
    } satisfies JsonValue,
  });
  parseEvidence(result.event, candidate);
  return Object.freeze({
    eventId: result.event.eventId,
    eventKey,
    inserted: result.inserted,
    outputSha256: current.sha256,
    verdict: derived.verdict,
    disposition: derived.disposition,
  });
}
