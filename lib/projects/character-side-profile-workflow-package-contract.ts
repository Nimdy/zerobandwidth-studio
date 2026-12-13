import "server-only";

/** Strict compatibility Adapter for the closed Character Side Recipe. */
import {
  CharacterManagedReferenceWorkflowPackageContractError,
  assertCharacterManagedReferenceWorkflowPackagePayload,
  assertCharacterManagedReferenceWorkflowPackageRunIdentity,
  characterManagedReferenceOutputPrefix,
  characterManagedReferenceWorkflowPackageSource,
  characterManagedReferenceWorkflowPackageSourceSha256,
  createCharacterManagedReferenceWorkflowPackagePayload,
  parseCharacterManagedReferenceRunAuthorizationRequest,
  type CharacterManagedReferenceWorkflowPackageSourceSnapshot,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import type {
  CharacterSideProfileCandidate,
  CharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import {
  characterSideProfileRunAuthorizationProof,
  type CharacterSideProfileRunAuthorizationProof,
} from "@/lib/projects/character-side-profile-run-authorization";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";

export const CHARACTER_SIDE_PROFILE_RESOURCE_TYPE =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.resourceType;
export const CHARACTER_SIDE_PROFILE_EVIDENCE_EPOCH =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.evidenceEpoch;
export const CHARACTER_SIDE_PROFILE_OUTPUT_ROLE =
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.artifacts.output.role;

export {
  characterSideProfileRunAuthorizationProof,
  type CharacterSideProfileRunAuthorizationProof,
} from "@/lib/projects/character-side-profile-run-authorization";

export type CharacterSideProfileWorkflowPackageSourceSnapshot =
  CharacterManagedReferenceWorkflowPackageSourceSnapshot<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterSideProfileWorkflowPackageContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";

  constructor(
    code: CharacterSideProfileWorkflowPackageContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CharacterSideProfileWorkflowPackageContractError";
    this.code = code;
  }
}

function withSideContractError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceWorkflowPackageContractError) {
      throw new CharacterSideProfileWorkflowPackageContractError(
        error.code,
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function parseCharacterSideProfileRunAuthorizationRequest(
  rawBody: string,
): CharacterSideProfileRunAuthorizationProof {
  return withSideContractError(() =>
    parseCharacterManagedReferenceRunAuthorizationRequest(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      rawBody,
    ));
}

export function characterSideProfileWorkflowPackageSourceSha256(
  source: CharacterSideProfileWorkflowPackageSourceSnapshot,
): string {
  return withSideContractError(() =>
    characterManagedReferenceWorkflowPackageSourceSha256(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      source,
    ));
}

export function characterSideProfileOutputPrefix(runId: string): string {
  return withSideContractError(() =>
    characterManagedReferenceOutputPrefix(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      runId,
    ));
}

export function assertCharacterSideProfileWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  return withSideContractError(() =>
    assertCharacterManagedReferenceWorkflowPackagePayload(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      value,
    ));
}

export function assertCharacterSideProfileWorkflowPackageRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: {
    readonly id: string;
    readonly projectId: string;
    readonly shotId: string | null;
    readonly stage: string | null;
    readonly resourceType: string;
    readonly resourceId: string;
  },
): void {
  return withSideContractError(() =>
    assertCharacterManagedReferenceWorkflowPackageRunIdentity(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      payload,
      run,
    ));
}

export function createCharacterSideProfileWorkflowPackagePayload(input: {
  readonly runId: string;
  readonly candidate: CharacterSideProfileCandidate;
  readonly acceptance: CharacterSideProfileCandidateAcceptance;
  readonly referenceImageSelector: string;
  /** Unused since Side v6 (single input); accepted so older callers still compile, ignored by the contract. */
  readonly wardrobeImageSelector?: string;
}): WorkflowPackageJobPayload {
  return withSideContractError(() =>
    createCharacterManagedReferenceWorkflowPackagePayload(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function characterSideProfileWorkflowPackageSource(
  payload: WorkflowPackageJobPayload,
): CharacterSideProfileWorkflowPackageSourceSnapshot {
  return withSideContractError(() =>
    characterManagedReferenceWorkflowPackageSource(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      payload,
    ));
}
