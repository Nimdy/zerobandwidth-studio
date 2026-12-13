/**
 * Compatibility Adapter for the client-safe Character Side review contract.
 * Generic Side/Headshot mechanics live in the closed managed-reference Module.
 */
import {
  CHARACTER_MANAGED_REFERENCE_HUMAN_REVIEW_VERSION,
  CHARACTER_MANAGED_REFERENCE_REVIEW_RESPONSES,
  CharacterManagedReferenceReviewContractError,
  characterManagedReferenceHumanReviewInput,
  deriveCharacterManagedReferenceHumanReviewVerdict,
  parseCharacterManagedReferenceHumanReviewInput,
  type CharacterManagedReferenceDerivedHumanReviewVerdict,
  type CharacterManagedReferenceHumanReviewDisposition,
  type CharacterManagedReferenceHumanReviewInput,
  type CharacterManagedReferenceHumanReviewVerdict,
  type CharacterManagedReferenceReviewAnswers,
  type CharacterManagedReferenceReviewQuestionId,
  type CharacterManagedReferenceReviewResponse,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export const CHARACTER_SIDE_PROFILE_HUMAN_REVIEW_VERSION =
  CHARACTER_MANAGED_REFERENCE_HUMAN_REVIEW_VERSION;
export const CHARACTER_SIDE_PROFILE_REVIEW_RESPONSES =
  CHARACTER_MANAGED_REFERENCE_REVIEW_RESPONSES;
export const CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.review.questions;

export type CharacterSideProfileReviewResponse =
  CharacterManagedReferenceReviewResponse;
export type CharacterSideProfileReviewQuestionId =
  CharacterManagedReferenceReviewQuestionId<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterSideProfileReviewAnswers =
  CharacterManagedReferenceReviewAnswers<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterSideProfileHumanReviewVerdict =
  CharacterManagedReferenceHumanReviewVerdict;
export type CharacterSideProfileHumanReviewDisposition =
  CharacterManagedReferenceHumanReviewDisposition;
export type CharacterSideProfileDerivedHumanReviewVerdict =
  CharacterManagedReferenceDerivedHumanReviewVerdict;
export type CharacterSideProfileHumanReviewInput =
  CharacterManagedReferenceHumanReviewInput<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterSideProfileHumanReviewDraft = Omit<
  CharacterSideProfileHumanReviewInput,
  "verdict"
>;

export class CharacterSideProfileReviewContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileReviewContractError";
  }
}

function withSideContractError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceReviewContractError) {
      throw new CharacterSideProfileReviewContractError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function deriveCharacterSideProfileHumanReviewVerdict(
  answers: CharacterSideProfileReviewAnswers,
): CharacterSideProfileDerivedHumanReviewVerdict {
  return withSideContractError(() =>
    deriveCharacterManagedReferenceHumanReviewVerdict(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      answers,
    ));
}

export function parseCharacterSideProfileHumanReviewInput(
  value: unknown,
): CharacterSideProfileHumanReviewInput | null {
  return parseCharacterManagedReferenceHumanReviewInput(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function characterSideProfileHumanReviewInput(
  draft: CharacterSideProfileHumanReviewDraft,
): CharacterSideProfileHumanReviewInput {
  return withSideContractError(() =>
    characterManagedReferenceHumanReviewInput(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      draft,
    ));
}
