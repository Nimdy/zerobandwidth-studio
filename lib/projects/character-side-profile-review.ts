import "server-only";

/** Strict compatibility Adapter for Character Side Human Review evidence. */
import {
  CharacterManagedReferenceHumanReviewIntegrityError,
  readCharacterManagedReferenceHumanReview,
  recordCharacterManagedReferenceHumanReview,
  type CharacterManagedReferenceHumanReviewDependencies,
  type CharacterManagedReferenceHumanReviewResult,
} from "@/lib/projects/character-managed-reference-review";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterSideProfileHumanReviewInput,
} from "@/lib/projects/character-side-profile-review-contract";
import type {
  CharacterSideProfileHumanReviewEvidence,
} from "@/lib/projects/character-side-profile-run-output";

export type {
  CharacterSideProfileHumanReviewEvidence,
} from "@/lib/projects/character-side-profile-run-output";

export const CHARACTER_SIDE_PROFILE_HUMAN_REVIEW_CONTRACT =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.review.contractId;

export type CharacterSideProfileHumanReviewResult =
  CharacterManagedReferenceHumanReviewResult;

export type CharacterSideProfileHumanReviewDependencies =
  CharacterManagedReferenceHumanReviewDependencies<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterSideProfileHumanReviewIntegrityError
  extends CharacterManagedReferenceHumanReviewIntegrityError {
  constructor(message: string, options?: ErrorOptions) {
    super({
      definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      message,
      cause: options?.cause,
    });
    this.name = "CharacterSideProfileHumanReviewIntegrityError";
  }
}

function sideError(error: unknown): never {
  if (error instanceof CharacterManagedReferenceHumanReviewIntegrityError) {
    throw new CharacterSideProfileHumanReviewIntegrityError(
      error.message,
      error.cause === undefined ? undefined : { cause: error.cause },
    );
  }
  throw error;
}

/** Pure evidence projection; it never adopts or mutates Character state. */
export function readCharacterSideProfileHumanReview(
  runId: string,
  dependencyOverrides: Partial<CharacterSideProfileHumanReviewDependencies> = {},
): CharacterSideProfileHumanReviewEvidence | null {
  try {
    return readCharacterManagedReferenceHumanReview(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      runId,
      dependencyOverrides,
    );
  } catch (error) {
    return sideError(error);
  }
}

/** Append one exact-output Human Verdict; it grants no adoption authority. */
export async function recordCharacterSideProfileHumanReview(
  value: CharacterSideProfileHumanReviewInput,
  dependencyOverrides: Partial<CharacterSideProfileHumanReviewDependencies> = {},
): Promise<CharacterSideProfileHumanReviewResult> {
  try {
    return await recordCharacterManagedReferenceHumanReview(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      value,
      dependencyOverrides,
    );
  } catch (error) {
    return sideError(error);
  }
}
