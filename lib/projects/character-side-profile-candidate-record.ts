import "server-only";

/**
 * Compatibility Adapter for the immutable Character Side evidence record.
 *
 * Generic Side/Headshot mechanics live in the closed managed-reference record
 * module. Existing Side exports, hashes, detached JSON shapes, and error copy
 * remain unchanged for storage and workflow consumers.
 */
import {
  CharacterManagedReferenceEvidenceIntegrityError,
  characterManagedReferenceAcceptanceSha256,
  characterManagedReferenceCandidateSha256,
  characterManagedReferenceProofMatchesCandidate,
  characterManagedReferenceSourceSnapshotSha256,
  characterManagedReferenceTargetSlotSnapshotSha256,
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  parseStoredCharacterManagedReferenceAcceptanceJson,
  parseStoredCharacterManagedReferenceCandidate,
  parseStoredCharacterManagedReferenceCandidateAcceptance,
  parseStoredCharacterManagedReferenceCandidateJson,
  type CharacterManagedReferencePackageEvidence,
  type CreateCharacterManagedReferenceCandidateInput,
} from "@/lib/projects/character-managed-reference-candidate-record";
import type {
  CharacterManagedReferenceSupportingArtifact,
} from "@/lib/projects/character-managed-reference-candidate";
import type {
  CharacterSideProfileAcceptanceProof,
  CharacterSideProfileCandidate,
  CharacterSideProfileCandidateAcceptance,
  CharacterSideProfileTargetSlotSnapshot,
} from "@/lib/projects/character-side-profile-candidate";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type { CharacterSourceArtifact } from "@/lib/projects/types";

export interface CharacterSideProfilePackageEvidence
  extends CharacterManagedReferencePackageEvidence {}

export interface CreateCharacterSideProfileCandidateInput
  extends CreateCharacterManagedReferenceCandidateInput {
  readonly targetSlot: CharacterSideProfileTargetSlotSnapshot;
  readonly packageEvidence: CharacterSideProfilePackageEvidence;
}

export interface CreateCharacterSideProfileAcceptanceInput {
  readonly id?: string;
  readonly acceptedAt?: string;
  readonly candidate: CharacterSideProfileCandidate;
  readonly proof: CharacterSideProfileAcceptanceProof;
}

export class CharacterSideProfileEvidenceIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileEvidenceIntegrityError";
  }
}

function withSideProfileIntegrityError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceEvidenceIntegrityError) {
      throw new CharacterSideProfileEvidenceIntegrityError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function characterSideProfileSourceSnapshotSha256(
  sourceArtifact: CharacterSourceArtifact,
  supportingArtifacts: readonly CharacterManagedReferenceSupportingArtifact[] = [],
): string {
  return withSideProfileIntegrityError(() =>
    characterManagedReferenceSourceSnapshotSha256(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      sourceArtifact,
      supportingArtifacts,
    ));
}

export function characterSideProfileTargetSlotSnapshotSha256(
  targetSlot: CharacterSideProfileTargetSlotSnapshot,
): string {
  return withSideProfileIntegrityError(() =>
    characterManagedReferenceTargetSlotSnapshotSha256(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      targetSlot,
    ));
}

export function characterSideProfileCandidateSha256(
  candidate: Omit<CharacterSideProfileCandidate, "candidateSha256">,
): string {
  return characterManagedReferenceCandidateSha256(candidate);
}

export function characterSideProfileAcceptanceSha256(
  acceptance: Omit<CharacterSideProfileCandidateAcceptance, "acceptanceSha256">,
): string {
  return characterManagedReferenceAcceptanceSha256(acceptance);
}

export function createCharacterSideProfileCandidate(
  input: CreateCharacterSideProfileCandidateInput,
): CharacterSideProfileCandidate {
  return withSideProfileIntegrityError(() =>
    createCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterSideProfileCandidate(
  value: unknown,
): CharacterSideProfileCandidate | null {
  return parseStoredCharacterManagedReferenceCandidate(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function characterSideProfileProofMatchesCandidate(
  proof: CharacterSideProfileAcceptanceProof,
  candidate: CharacterSideProfileCandidate,
): boolean {
  return characterManagedReferenceProofMatchesCandidate(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    proof,
    candidate,
  );
}

export function createCharacterSideProfileCandidateAcceptance(
  input: CreateCharacterSideProfileAcceptanceInput,
): CharacterSideProfileCandidateAcceptance {
  return withSideProfileIntegrityError(() =>
    createCharacterManagedReferenceCandidateAcceptance(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterSideProfileCandidateAcceptance(
  value: unknown,
): CharacterSideProfileCandidateAcceptance | null {
  return parseStoredCharacterManagedReferenceCandidateAcceptance(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function parseStoredCharacterSideProfileCandidateJson(
  json: string,
): CharacterSideProfileCandidate | null {
  return parseStoredCharacterManagedReferenceCandidateJson(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    json,
  );
}

export function parseStoredCharacterSideProfileAcceptanceJson(
  json: string,
): CharacterSideProfileCandidateAcceptance | null {
  return parseStoredCharacterManagedReferenceAcceptanceJson(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    json,
  );
}
