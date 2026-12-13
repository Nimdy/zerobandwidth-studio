/** Strict compatibility Adapter for Character Side Run authorization. */
import {
  CharacterManagedReferenceRunAuthorizationError,
  characterManagedReferenceRunAuthorizationProof,
  type CharacterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import type {
  CharacterSideProfileCandidate,
  CharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";

export type CharacterSideProfileRunAuthorizationProof =
  CharacterManagedReferenceRunAuthorizationProof;

export class CharacterSideProfileRunAuthorizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileRunAuthorizationError";
  }
}

export function characterSideProfileRunAuthorizationProof(
  candidate: CharacterSideProfileCandidate,
  acceptance: CharacterSideProfileCandidateAcceptance,
): CharacterSideProfileRunAuthorizationProof {
  try {
    return characterManagedReferenceRunAuthorizationProof(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      candidate,
      acceptance,
    );
  } catch (error) {
    if (error instanceof CharacterManagedReferenceRunAuthorizationError) {
      throw new CharacterSideProfileRunAuthorizationError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}
