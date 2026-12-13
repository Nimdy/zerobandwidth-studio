/**
 * Compatibility Adapter for the existing Character Side output candidate.
 *
 * The closed generic module owns Side/Headshot immutable output evidence;
 * current Side names, shapes, hashes, and error behavior remain stable.
 */
import {
  CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION,
  CharacterManagedReferenceOutputCandidateIntegrityError,
  createCharacterManagedReferenceOutputCandidate,
  parseStoredCharacterManagedReferenceOutputCandidate,
  parseStoredCharacterManagedReferenceOutputCandidateJson,
  type CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export const CHARACTER_SIDE_PROFILE_OUTPUT_CANDIDATE_VERSION =
  CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION;

export type CharacterSideProfileOutputCandidate =
  CharacterManagedReferenceOutputCandidate<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterSideProfileOutputCandidateIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileOutputCandidateIntegrityError";
  }
}

function withSideProfileIntegrityError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceOutputCandidateIntegrityError) {
      throw new CharacterSideProfileOutputCandidateIntegrityError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function createCharacterSideProfileOutputCandidate(
  input: Omit<
    CharacterSideProfileOutputCandidate,
    "version" | "targetView" | "outputCandidateSha256"
  > & { readonly settledAt?: string },
): CharacterSideProfileOutputCandidate {
  return withSideProfileIntegrityError(() =>
    createCharacterManagedReferenceOutputCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterSideProfileOutputCandidate(
  value: unknown,
): CharacterSideProfileOutputCandidate | null {
  return parseStoredCharacterManagedReferenceOutputCandidate(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function parseStoredCharacterSideProfileOutputCandidateJson(
  value: string,
): CharacterSideProfileOutputCandidate | null {
  return parseStoredCharacterManagedReferenceOutputCandidateJson(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}
