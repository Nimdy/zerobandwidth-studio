/**
 * Compatibility Adapter for the existing Character Side public contract.
 *
 * Generic candidate/proof mechanics live in the closed managed-reference
 * contract. Every Side export name, literal value, JSON shape, and Side-named
 * error remains stable for current callers.
 */
import {
  CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION,
  CharacterManagedReferenceCandidateContractError,
  characterManagedReferenceAcceptanceProof,
  parseCharacterManagedReferenceAcceptanceProof,
  parseEmptyCharacterManagedReferenceCandidateRequest,
  type AcceptCharacterManagedReferenceCandidateResponse,
  type CharacterManagedReferenceAcceptanceProof,
  type CharacterManagedReferenceCandidate,
  type CharacterManagedReferenceCandidateAcceptance,
  type CharacterManagedReferenceOperationalStatus,
  type CharacterManagedReferenceProjection,
  type CharacterManagedReferenceProjectionState,
  type CharacterManagedReferenceRunStatus,
  type CharacterManagedReferenceRunSummary,
  type CharacterManagedReferenceTargetSlotSnapshot,
  type IssueCharacterManagedReferenceCandidateResponse,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

/** Client-safe contract for the first evidence-only Character Side Recipe. */
export const CHARACTER_SIDE_PROFILE_CANDIDATE_VERSION =
  CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION;
export const CHARACTER_SIDE_PROFILE_TARGET_VIEW =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.targetView;
export const CHARACTER_SIDE_PROFILE_RECIPE_ID =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.recipe.id;
export const CHARACTER_SIDE_PROFILE_RECIPE_VERSION =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.recipe.version;
export const CHARACTER_SIDE_PROFILE_FIXED_PROMPT =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.exactPrompt;
export const CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256 =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.exactPromptSha256;
export const CHARACTER_SIDE_PROFILE_FIXED_SEED =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.seed;

export type CharacterSideProfileOperationalStatus =
  CharacterManagedReferenceOperationalStatus;

export type CharacterSideProfileTargetSlotSnapshot =
  CharacterManagedReferenceTargetSlotSnapshot;

export type CharacterSideProfileCandidate = CharacterManagedReferenceCandidate<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
>;

/** Prompt-free hash identity retained under its established Side name. */
export type CharacterSideProfileAcceptanceProof =
  CharacterManagedReferenceAcceptanceProof;

export type CharacterSideProfileCandidateAcceptance =
  CharacterManagedReferenceCandidateAcceptance<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export type CharacterSideProfileProjectionState =
  CharacterManagedReferenceProjectionState;

export type CharacterSideProfileRunStatus = CharacterManagedReferenceRunStatus;

export type CharacterSideProfileRunSummary = CharacterManagedReferenceRunSummary;

export type CharacterSideProfileProjection = CharacterManagedReferenceProjection<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
>;

export type IssueCharacterSideProfileCandidateResponse =
  IssueCharacterManagedReferenceCandidateResponse<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export type AcceptCharacterSideProfileCandidateResponse =
  AcceptCharacterManagedReferenceCandidateResponse<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterSideProfileCandidateContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileCandidateContractError";
  }
}

/** Empty bytes and an exact `{}` are the same no-control issue command. */
export function parseIssueCharacterSideProfileCandidateRequest(
  rawBody: string,
): Readonly<Record<never, never>> {
  try {
    return parseEmptyCharacterManagedReferenceCandidateRequest(
      rawBody,
      "Character Side",
    );
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateContractError) {
      throw new CharacterSideProfileCandidateContractError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function characterSideProfileAcceptanceProof(
  candidate: CharacterSideProfileCandidate,
): CharacterSideProfileAcceptanceProof {
  return characterManagedReferenceAcceptanceProof(candidate);
}

export function parseCharacterSideProfileAcceptanceProof(
  value: unknown,
): CharacterSideProfileAcceptanceProof | null {
  return parseCharacterManagedReferenceAcceptanceProof(value);
}
