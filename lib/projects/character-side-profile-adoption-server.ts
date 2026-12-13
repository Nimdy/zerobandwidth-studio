import "server-only";

/** Concrete Side Adapter for explicit reviewed managed-reference adoption. */
import {
  adoptReviewedCharacterManagedReference,
  CharacterManagedReferenceAdoptionServiceError,
  type CharacterManagedReferenceAdoptionDependencies,
  type CharacterManagedReferenceAdoptionResult,
  type CharacterManagedReferenceAdoptionServiceErrorCode,
} from "@/lib/projects/character-managed-reference-adoption-server";
import type {
  CharacterSideProfileAdoptionProof,
} from "@/lib/projects/character-side-profile-adoption-contract";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterSideProfileAdoptionDependencies =
  CharacterManagedReferenceAdoptionDependencies<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export type CharacterSideProfileAdoptionServiceErrorCode =
  CharacterManagedReferenceAdoptionServiceErrorCode;

export class CharacterSideProfileAdoptionServiceError
  extends CharacterManagedReferenceAdoptionServiceError {
  constructor(input: {
    code: CharacterSideProfileAdoptionServiceErrorCode;
    message: string;
    status?: number;
    cause?: unknown;
  }) {
    super({
      definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      ...input,
    });
    this.name = "CharacterSideProfileAdoptionServiceError";
  }
}

export type CharacterSideProfileAdoptionResult =
  CharacterManagedReferenceAdoptionResult<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

function sideError(error: unknown): never {
  if (error instanceof CharacterManagedReferenceAdoptionServiceError) {
    throw new CharacterSideProfileAdoptionServiceError({
      code: error.code,
      message: error.message,
      status: error.status,
      cause: error.cause,
    });
  }
  throw error;
}

export async function adoptReviewedCharacterSideProfile(
  value: CharacterSideProfileAdoptionProof | unknown,
  dependencyOverrides: Partial<CharacterSideProfileAdoptionDependencies> = {},
): Promise<CharacterSideProfileAdoptionResult> {
  try {
    return await adoptReviewedCharacterManagedReference(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      value,
      dependencyOverrides,
    );
  } catch (error) {
    return sideError(error);
  }
}
