import "server-only";

import {
  CharacterManagedReferenceCandidateSupersededError,
  CharacterManagedReferenceEvidenceStoreError,
  commitCharacterManagedReferenceAcceptance,
  insertCharacterManagedReferenceCandidate,
  latestCharacterManagedReferenceCandidate,
  readCharacterManagedReferenceAcceptance,
  readCharacterManagedReferenceCandidate,
  readCharacterManagedReferenceOutputCandidate,
  recordCharacterManagedReferenceOutputCandidate,
  type CommitCharacterManagedReferenceAcceptanceResult,
  type RecordCharacterManagedReferenceOutputCandidateResult,
} from "@/lib/projects/character-managed-reference-candidate-store";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterSideProfileCandidate,
  CharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate";
import type {
  CharacterSideProfileOutputCandidate,
} from "@/lib/projects/character-side-profile-output-candidate";

/**
 * Compatibility error identity for the shipped Side persistence surface.
 * The generic store remains hidden behind this exact adapter.
 */
export class CharacterSideProfileEvidenceStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileEvidenceStoreError";
  }
}

export class CharacterSideProfileCandidateSupersededError
  extends CharacterSideProfileEvidenceStoreError {
  constructor() {
    super("Character Side producer acceptance requires the latest immutable candidate.");
    this.name = "CharacterSideProfileCandidateSupersededError";
  }
}

function withSideStoreError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateSupersededError) {
      throw new CharacterSideProfileCandidateSupersededError();
    }
    if (error instanceof CharacterManagedReferenceEvidenceStoreError) {
      throw new CharacterSideProfileEvidenceStoreError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export type CommitCharacterSideProfileAcceptanceResult =
  CommitCharacterManagedReferenceAcceptanceResult<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export type RecordCharacterSideProfileOutputCandidateResult =
  RecordCharacterManagedReferenceOutputCandidateResult<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

/** Pure read: a missing database/table is ordinary no-candidate state. */
export function latestCharacterSideProfileCandidate(
  characterId: string,
): CharacterSideProfileCandidate | null {
  return withSideStoreError(() =>
    latestCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      characterId,
    ));
}

/** Pure read: no schema initialization, migration, receipt, or Run creation. */
export function readCharacterSideProfileCandidate(
  candidateId: string,
): CharacterSideProfileCandidate | null {
  return withSideStoreError(() =>
    readCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      candidateId,
    ));
}

export function readCharacterSideProfileAcceptance(
  candidateId: string,
): CharacterSideProfileCandidateAcceptance | null {
  return withSideStoreError(() =>
    readCharacterManagedReferenceAcceptance(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      candidateId,
    ));
}

/** Pure read of one exact receipt-bound output candidate; never adopts inventory. */
export function readCharacterSideProfileOutputCandidate(
  runId: string,
): CharacterSideProfileOutputCandidate | null {
  return withSideStoreError(() =>
    readCharacterManagedReferenceOutputCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      runId,
    ));
}

export function insertCharacterSideProfileCandidate(
  candidate: CharacterSideProfileCandidate,
): CharacterSideProfileCandidate {
  return withSideStoreError(() =>
    insertCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      candidate,
    ));
}

/**
 * Atomic append with exact-candidate replay while that candidate remains the
 * latest Side authority. No Character state is touched.
 */
export function commitCharacterSideProfileAcceptance(
  acceptance: CharacterSideProfileCandidateAcceptance,
): CommitCharacterSideProfileAcceptanceResult {
  return withSideStoreError(() =>
    commitCharacterManagedReferenceAcceptance(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      acceptance,
    ));
}

/**
 * Append one receipt-bound immutable Side output candidate. Adoption remains a
 * separate reviewed transition.
 */
export function recordCharacterSideProfileOutputCandidate(
  candidate: CharacterSideProfileOutputCandidate,
): RecordCharacterSideProfileOutputCandidateResult {
  return withSideStoreError(() =>
    recordCharacterManagedReferenceOutputCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      candidate,
    ));
}
