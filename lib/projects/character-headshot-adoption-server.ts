import "server-only";

/** Concrete Headshot Adapter for explicit reviewed managed-reference adoption. */
import {
  adoptReviewedCharacterManagedReference,
  CharacterManagedReferenceAdoptionServiceError,
  type CharacterManagedReferenceAdoptionDependencies,
  type CharacterManagedReferenceAdoptionResult,
  type CharacterManagedReferenceAdoptionServiceErrorCode,
} from "@/lib/projects/character-managed-reference-adoption-server";
import type {
  CharacterHeadshotAdoptionProof,
} from "@/lib/projects/character-managed-reference-adoption-contract";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterHeadshotAdoptionDependencies =
  CharacterManagedReferenceAdoptionDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export type CharacterHeadshotAdoptionServiceErrorCode =
  CharacterManagedReferenceAdoptionServiceErrorCode;

export class CharacterHeadshotAdoptionServiceError
  extends CharacterManagedReferenceAdoptionServiceError {
  constructor(input: {
    code: CharacterHeadshotAdoptionServiceErrorCode;
    message: string;
    status?: number;
    cause?: unknown;
  }) {
    super({
      definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      ...input,
    });
    this.name = "CharacterHeadshotAdoptionServiceError";
  }
}

export type CharacterHeadshotAdoptionResult =
  CharacterManagedReferenceAdoptionResult<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

function headshotError(error: unknown): never {
  if (error instanceof CharacterManagedReferenceAdoptionServiceError) {
    throw new CharacterHeadshotAdoptionServiceError({
      code: error.code,
      message: error.message,
      status: error.status,
      cause: error.cause,
    });
  }
  throw error;
}

export async function adoptReviewedCharacterHeadshot(
  value: CharacterHeadshotAdoptionProof | unknown,
  dependencyOverrides: Partial<CharacterHeadshotAdoptionDependencies> = {},
): Promise<CharacterHeadshotAdoptionResult> {
  try {
    return await adoptReviewedCharacterManagedReference(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      value,
      dependencyOverrides,
    );
  } catch (error) {
    return headshotError(error);
  }
}
