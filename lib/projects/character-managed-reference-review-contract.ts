import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";

/** Client-safe review contract shared by the closed managed-reference Recipes. */
export const CHARACTER_MANAGED_REFERENCE_HUMAN_REVIEW_VERSION = 1 as const;

export const CHARACTER_MANAGED_REFERENCE_REVIEW_RESPONSES = Object.freeze([
  "yes",
  "no",
  "unable",
] as const);

export type CharacterManagedReferenceReviewResponse =
  (typeof CHARACTER_MANAGED_REFERENCE_REVIEW_RESPONSES)[number];

export type CharacterManagedReferenceReviewQuestionId<
  TDefinition extends CharacterManagedReferenceRecipe,
> = TDefinition["review"]["questions"][number]["id"];

export type CharacterManagedReferenceReviewAnswers<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Readonly<Record<
  CharacterManagedReferenceReviewQuestionId<TDefinition>,
  CharacterManagedReferenceReviewResponse
>>;

export type CharacterManagedReferenceHumanReviewVerdict =
  | "pass"
  | "partial"
  | "fail";

/** Product-facing review projection; this is never an adoption state. */
export type CharacterManagedReferenceHumanReviewDisposition =
  | "approved"
  | "inconclusive"
  | "rejected";

export interface CharacterManagedReferenceDerivedHumanReviewVerdict {
  readonly verdict: CharacterManagedReferenceHumanReviewVerdict;
  readonly disposition: CharacterManagedReferenceHumanReviewDisposition;
}

export interface CharacterManagedReferenceHumanReviewInput<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly characterId: string;
  readonly candidateId: string;
  readonly runId: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  /** Omitted on historical human inputs; an agent must explicitly disclaim human review. */
  readonly actor?: "human" | "agent";
  readonly humanAttestation: boolean;
  readonly reviewerId: string;
  readonly answers: CharacterManagedReferenceReviewAnswers<TDefinition>;
  /** Redundant by design and required to agree with `answers`. */
  readonly verdict: CharacterManagedReferenceHumanReviewVerdict;
  readonly note: string | null;
}

export type CharacterManagedReferenceHumanReviewDraft<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Omit<CharacterManagedReferenceHumanReviewInput<TDefinition>, "verdict">;

export class CharacterManagedReferenceReviewContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceReviewContractError";
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const RESPONSE_SET = new Set<CharacterManagedReferenceReviewResponse>(
  CHARACTER_MANAGED_REFERENCE_REVIEW_RESPONSES,
);
const REVIEW_INPUT_KEYS = Object.freeze([
  "characterId",
  "candidateId",
  "runId",
  "outputReceiptEventId",
  "outputSha256",
  "humanAttestation",
  "reviewerId",
  "answers",
  "verdict",
  "note",
] as const);

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceReviewContractError(
      "Managed Character reference review requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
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

function answerKeys<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): readonly CharacterManagedReferenceReviewQuestionId<TDefinition>[] {
  return definition.review.questions.map(({ id }) => id) as readonly
    CharacterManagedReferenceReviewQuestionId<TDefinition>[];
}

function parseAnswers<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceReviewAnswers<TDefinition> | null {
  const candidate = record(value);
  const keys = answerKeys(definition);
  if (!candidate || !hasExactKeys(candidate, keys)) return null;

  const parsed: Record<string, CharacterManagedReferenceReviewResponse> = {};
  for (const key of keys) {
    const response = candidate[key];
    if (!RESPONSE_SET.has(response as CharacterManagedReferenceReviewResponse)) {
      return null;
    }
    parsed[key] = response as CharacterManagedReferenceReviewResponse;
  }
  return Object.freeze(parsed) as CharacterManagedReferenceReviewAnswers<TDefinition>;
}

/** All yes passes; any no fails; otherwise the review remains partial. */
export function deriveCharacterManagedReferenceHumanReviewVerdict<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  answers: CharacterManagedReferenceReviewAnswers<TDefinition>,
): CharacterManagedReferenceDerivedHumanReviewVerdict {
  exactDefinition(definition);
  const parsed = parseAnswers(definition, answers);
  if (!parsed) {
    throw new CharacterManagedReferenceReviewContractError(
      `${subject(definition)} human-review answers do not match the exact question set.`,
    );
  }
  const responses = answerKeys(definition).map((key) => parsed[key]);
  if (responses.includes("no")) {
    return Object.freeze({ verdict: "fail", disposition: "rejected" });
  }
  if (responses.every((response) => response === "yes")) {
    return Object.freeze({ verdict: "pass", disposition: "approved" });
  }
  return Object.freeze({ verdict: "partial", disposition: "inconclusive" });
}

/** Fail-closed boundary parser for one exact-output human review command. */
export function parseCharacterManagedReferenceHumanReviewInput<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceHumanReviewInput<TDefinition> | null {
  exactDefinition(definition);
  const candidate = record(value);
  if (!candidate || !hasExactKeys(candidate, REVIEW_INPUT_KEYS)
    && !hasExactKeys(candidate, [...REVIEW_INPUT_KEYS, "actor"])) return null;

  const actor = candidate.actor ?? "human";
  if (actor !== "human" && actor !== "agent") return null;

  const characterId = requiredPlainText(candidate.characterId, 200);
  const reviewerId = requiredPlainText(candidate.reviewerId, 200);
  const answers = parseAnswers(definition, candidate.answers);
  const note = nullableNote(candidate.note);
  if (
    characterId === null
    || reviewerId === null
    || answers === null
    || note === undefined
    || typeof candidate.candidateId !== "string"
    || !UUID_V4.test(candidate.candidateId)
    || typeof candidate.runId !== "string"
    || !UUID_V4.test(candidate.runId)
    || typeof candidate.outputReceiptEventId !== "string"
    || !SHA256.test(candidate.outputReceiptEventId)
    || typeof candidate.outputSha256 !== "string"
    || !SHA256.test(candidate.outputSha256)
    || candidate.humanAttestation !== (actor === "human")
  ) return null;

  const derived = deriveCharacterManagedReferenceHumanReviewVerdict(
    definition,
    answers,
  );
  if (candidate.verdict !== derived.verdict) return null;

  return Object.freeze({
    characterId,
    candidateId: candidate.candidateId,
    runId: candidate.runId,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.outputSha256,
    ...(actor === "agent" ? { actor: "agent" as const } : {}),
    humanAttestation: actor === "human",
    reviewerId,
    answers,
    verdict: derived.verdict,
    note,
  });
}

/** Canonical proof builder; verdict is derived rather than trusted. */
export function characterManagedReferenceHumanReviewInput<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  draft: CharacterManagedReferenceHumanReviewDraft<TDefinition>,
): CharacterManagedReferenceHumanReviewInput<TDefinition> {
  const parsed = parseCharacterManagedReferenceHumanReviewInput(definition, {
    ...draft,
    verdict: deriveCharacterManagedReferenceHumanReviewVerdict(
      definition,
      draft.answers,
    ).verdict,
  });
  if (!parsed) {
    throw new CharacterManagedReferenceReviewContractError(
      `The ${subject(definition)} human review does not match the exact review contract.`,
    );
  }
  return parsed;
}

// Headshot-specific client contract. This exposes no route, persistence, Run,
// qualification, or adoption authority.
export const CHARACTER_HEADSHOT_HUMAN_REVIEW_VERSION =
  CHARACTER_MANAGED_REFERENCE_HUMAN_REVIEW_VERSION;
export const CHARACTER_HEADSHOT_REVIEW_RESPONSES =
  CHARACTER_MANAGED_REFERENCE_REVIEW_RESPONSES;
export const CHARACTER_HEADSHOT_REVIEW_QUESTIONS =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.questions;

export type CharacterHeadshotReviewResponse =
  CharacterManagedReferenceReviewResponse;
export type CharacterHeadshotReviewQuestionId =
  CharacterManagedReferenceReviewQuestionId<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotReviewAnswers =
  CharacterManagedReferenceReviewAnswers<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotHumanReviewVerdict =
  CharacterManagedReferenceHumanReviewVerdict;
export type CharacterHeadshotHumanReviewDisposition =
  CharacterManagedReferenceHumanReviewDisposition;
export type CharacterHeadshotDerivedHumanReviewVerdict =
  CharacterManagedReferenceDerivedHumanReviewVerdict;
export type CharacterHeadshotHumanReviewInput =
  CharacterManagedReferenceHumanReviewInput<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotHumanReviewDraft = Omit<
  CharacterHeadshotHumanReviewInput,
  "verdict"
>;

export class CharacterHeadshotReviewContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotReviewContractError";
  }
}

function withHeadshotContractError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceReviewContractError) {
      throw new CharacterHeadshotReviewContractError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function deriveCharacterHeadshotHumanReviewVerdict(
  answers: CharacterHeadshotReviewAnswers,
): CharacterHeadshotDerivedHumanReviewVerdict {
  return withHeadshotContractError(() =>
    deriveCharacterManagedReferenceHumanReviewVerdict(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      answers,
    ));
}

export function parseCharacterHeadshotHumanReviewInput(
  value: unknown,
): CharacterHeadshotHumanReviewInput | null {
  return parseCharacterManagedReferenceHumanReviewInput(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function characterHeadshotHumanReviewInput(
  draft: CharacterHeadshotHumanReviewDraft,
): CharacterHeadshotHumanReviewInput {
  return withHeadshotContractError(() =>
    characterManagedReferenceHumanReviewInput(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      draft,
    ));
}
