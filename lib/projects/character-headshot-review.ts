import "server-only";

/** Concrete Headshot Adapter for managed-reference Human Review evidence. */
import {
  CharacterManagedReferenceHumanReviewIntegrityError,
  readCharacterManagedReferenceHumanReview,
  recordCharacterManagedReferenceHumanReview,
  type CharacterManagedReferenceHumanReviewDependencies,
  type CharacterManagedReferenceHumanReviewResult,
} from "@/lib/projects/character-managed-reference-review";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterHeadshotHumanReviewInput,
} from "@/lib/projects/character-managed-reference-review-contract";
import type {
  CharacterHeadshotHumanReviewEvidence,
} from "@/lib/projects/character-managed-reference-run-output";

export type {
  CharacterHeadshotHumanReviewEvidence,
} from "@/lib/projects/character-managed-reference-run-output";

export const CHARACTER_HEADSHOT_HUMAN_REVIEW_CONTRACT =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.contractId;

export type CharacterHeadshotHumanReviewResult =
  CharacterManagedReferenceHumanReviewResult;

export type CharacterHeadshotHumanReviewDependencies =
  CharacterManagedReferenceHumanReviewDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterHeadshotHumanReviewIntegrityError
  extends CharacterManagedReferenceHumanReviewIntegrityError {
  constructor(message: string, options?: ErrorOptions) {
    super({
      definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      message,
      cause: options?.cause,
    });
    this.name = "CharacterHeadshotHumanReviewIntegrityError";
  }
}

function headshotError(error: unknown): never {
  if (error instanceof CharacterManagedReferenceHumanReviewIntegrityError) {
    throw new CharacterHeadshotHumanReviewIntegrityError(
      error.message,
      error.cause === undefined ? undefined : { cause: error.cause },
    );
  }
  throw error;
}

export function readCharacterHeadshotHumanReview(
  runId: string,
  dependencyOverrides: Partial<CharacterHeadshotHumanReviewDependencies> = {},
): CharacterHeadshotHumanReviewEvidence | null {
  try {
    return readCharacterManagedReferenceHumanReview(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      runId,
      dependencyOverrides,
    );
  } catch (error) {
    return headshotError(error);
  }
}

export async function recordCharacterHeadshotHumanReview(
  value: CharacterHeadshotHumanReviewInput,
  dependencyOverrides: Partial<CharacterHeadshotHumanReviewDependencies> = {},
): Promise<CharacterHeadshotHumanReviewResult> {
  try {
    return await recordCharacterManagedReferenceHumanReview(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      value,
      dependencyOverrides,
    );
  } catch (error) {
    return headshotError(error);
  }
}
