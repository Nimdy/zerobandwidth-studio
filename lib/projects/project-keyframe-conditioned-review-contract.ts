/**
 * Client-safe Human Review contract for one exact conditioned project-keyframe
 * output. Review records evidence only; it cannot rerun, adopt, or mutate a Shot.
 */
export const PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION = 1 as const;

export const PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES = [
  "yes",
  "no",
  "unable",
] as const;

export type ProjectKeyframeConditionedReviewResponse =
  (typeof PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES)[number];

export const PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS = Object.freeze([
  Object.freeze({
    id: "same-person-as-frozen-source",
    question: "Does the output depict the same person as the frozen Source Artifact?",
  }),
  Object.freeze({
    id: "identity-and-facial-detail-judgeable",
    question:
      "Are the person's identity and facial details clear enough to judge without guessing?",
  }),
  Object.freeze({
    id: "requested-composition-setting-action-represented",
    question:
      "Are the requested composition, setting, and action represented in the output?",
  }),
  Object.freeze({
    id: "anatomy-photorealism-detail-usable",
    question: "Are anatomy, photorealism, and image detail usable for this Shot?",
  }),
  Object.freeze({
    id: "no-duplication-layout-text-or-major-artifact",
    question:
      "Is the output free of duplicated subjects, source-layout remnants, added text, and other major artifacts?",
  }),
  Object.freeze({
    id: "acceptable-as-shot-keyframe",
    question: "Is the output acceptable as this Shot's keyframe?",
  }),
] as const);

export type ProjectKeyframeConditionedReviewQuestionId =
  (typeof PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS)[number]["id"];

export type ProjectKeyframeConditionedReviewAnswers = Readonly<
  Record<
    ProjectKeyframeConditionedReviewQuestionId,
    ProjectKeyframeConditionedReviewResponse
  >
>;

export type ProjectKeyframeConditionedHumanReviewVerdict =
  | "pass"
  | "partial"
  | "fail";

export type ProjectKeyframeConditionedHumanReviewDisposition =
  | "approved"
  | "inconclusive"
  | "rejected";

export interface ProjectKeyframeConditionedDerivedHumanReviewVerdict {
  readonly verdict: ProjectKeyframeConditionedHumanReviewVerdict;
  readonly disposition: ProjectKeyframeConditionedHumanReviewDisposition;
}

export interface ProjectKeyframeConditionedHumanReviewInput {
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly sourceSha256: string;
  readonly outputCandidateSha256: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  readonly humanAttestation: true;
  readonly reviewerId: string;
  readonly answers: ProjectKeyframeConditionedReviewAnswers;
  /** Redundant by design and required to agree with `answers`. */
  readonly verdict: ProjectKeyframeConditionedHumanReviewVerdict;
  readonly note: string | null;
}

export type ProjectKeyframeConditionedHumanReviewDraft = Omit<
  ProjectKeyframeConditionedHumanReviewInput,
  "note" | "verdict"
> & Readonly<{
  note?: string | null;
}>;

export class ProjectKeyframeConditionedReviewContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedReviewContractError";
  }
}

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFE_SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const RESPONSE_SET = new Set<ProjectKeyframeConditionedReviewResponse>(
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES,
);
const REVIEW_INPUT_KEYS = Object.freeze([
  "projectId",
  "shotId",
  "runId",
  "sourceSha256",
  "outputCandidateSha256",
  "outputReceiptEventId",
  "outputSha256",
  "humanAttestation",
  "reviewerId",
  "answers",
  "verdict",
  "note",
] as const);
const ANSWER_KEYS = Object.freeze(
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(({ id }) => id),
);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function requiredScopeId(value: unknown): string | null {
  return typeof value === "string" && SAFE_SCOPE_ID.test(value)
    ? value
    : null;
}

function requiredPlainText(value: unknown, maxLength: number): string | null {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value === value.trim()
    && !CONTROL_CHARACTER.test(value)
    ? value
    : null;
}

function nullableNote(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string"
    && value.length <= 4_000
    && !CONTROL_CHARACTER.test(value)
    ? value
    : undefined;
}

function parseAnswers(
  value: unknown,
): ProjectKeyframeConditionedReviewAnswers | null {
  const candidate = record(value);
  if (!candidate || !hasExactKeys(candidate, ANSWER_KEYS)) return null;
  const parsed = {} as Record<
    ProjectKeyframeConditionedReviewQuestionId,
    ProjectKeyframeConditionedReviewResponse
  >;
  for (const key of ANSWER_KEYS) {
    const response = candidate[key];
    if (!RESPONSE_SET.has(response as ProjectKeyframeConditionedReviewResponse)) {
      return null;
    }
    parsed[key] = response as ProjectKeyframeConditionedReviewResponse;
  }
  return Object.freeze(parsed);
}

/** All yes passes; any no fails; otherwise review remains partial. */
export function deriveProjectKeyframeConditionedHumanReviewVerdict(
  answers: ProjectKeyframeConditionedReviewAnswers,
): ProjectKeyframeConditionedDerivedHumanReviewVerdict {
  const responses = ANSWER_KEYS.map((key) => answers[key]);
  if (responses.includes("no")) {
    return Object.freeze({ verdict: "fail", disposition: "rejected" });
  }
  if (responses.every((response) => response === "yes")) {
    return Object.freeze({ verdict: "pass", disposition: "approved" });
  }
  return Object.freeze({ verdict: "partial", disposition: "inconclusive" });
}

/** Fail-closed parser for one exact-output, exact-source Human Review command. */
export function parseProjectKeyframeConditionedHumanReviewInput(
  value: unknown,
): ProjectKeyframeConditionedHumanReviewInput | null {
  const candidate = record(value);
  if (!candidate || !hasExactKeys(candidate, REVIEW_INPUT_KEYS)) return null;

  const projectId = requiredScopeId(candidate.projectId);
  const shotId = requiredScopeId(candidate.shotId);
  const reviewerId = requiredPlainText(candidate.reviewerId, 200);
  const answers = parseAnswers(candidate.answers);
  const note = nullableNote(candidate.note);
  if (
    projectId === null
    || shotId === null
    || reviewerId === null
    || answers === null
    || note === undefined
    || typeof candidate.runId !== "string"
    || !UUID_V4.test(candidate.runId)
    || typeof candidate.sourceSha256 !== "string"
    || !SHA256.test(candidate.sourceSha256)
    || typeof candidate.outputCandidateSha256 !== "string"
    || !SHA256.test(candidate.outputCandidateSha256)
    || typeof candidate.outputReceiptEventId !== "string"
    || !SHA256.test(candidate.outputReceiptEventId)
    || typeof candidate.outputSha256 !== "string"
    || !SHA256.test(candidate.outputSha256)
    || candidate.humanAttestation !== true
  ) return null;

  const derived = deriveProjectKeyframeConditionedHumanReviewVerdict(answers);
  if (candidate.verdict !== derived.verdict) return null;

  return Object.freeze({
    projectId,
    shotId,
    runId: candidate.runId,
    sourceSha256: candidate.sourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.outputSha256,
    humanAttestation: true,
    reviewerId,
    answers,
    verdict: derived.verdict,
    note,
  });
}

/** Canonical client proof builder; verdict is derived rather than trusted. */
export function projectKeyframeConditionedHumanReviewInput(
  draft: ProjectKeyframeConditionedHumanReviewDraft,
): ProjectKeyframeConditionedHumanReviewInput {
  const parsed = parseProjectKeyframeConditionedHumanReviewInput({
    ...draft,
    verdict: deriveProjectKeyframeConditionedHumanReviewVerdict(
      draft.answers,
    ).verdict,
    note: draft.note ?? null,
  });
  if (!parsed) {
    throw new ProjectKeyframeConditionedReviewContractError(
      "The conditioned project-keyframe Human Review does not match the exact review contract.",
    );
  }
  return parsed;
}
