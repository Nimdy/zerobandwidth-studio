import "server-only";

import {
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
  CharacterHeadshotCandidate,
  CharacterHeadshotCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate";
import { CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import {
  characterManagedReferenceRunAuthorizationProof,
  type CharacterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";

export const CHARACTER_HEADSHOT_RESOURCE_TYPE =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.resourceType;
export const CHARACTER_HEADSHOT_EVIDENCE_EPOCH =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.evidenceEpoch;
export const CHARACTER_HEADSHOT_OUTPUT_ROLE =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.artifacts.output.role;

export type CharacterHeadshotRunAuthorizationProof =
  CharacterManagedReferenceRunAuthorizationProof;
export type CharacterHeadshotWorkflowPackageSourceSnapshot =
  CharacterManagedReferenceWorkflowPackageSourceSnapshot<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export function characterHeadshotRunAuthorizationProof(
  candidate: CharacterHeadshotCandidate,
  acceptance: CharacterHeadshotCandidateAcceptance,
): CharacterHeadshotRunAuthorizationProof {
  return characterManagedReferenceRunAuthorizationProof(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    candidate,
    acceptance,
  );
}

export function parseCharacterHeadshotRunAuthorizationRequest(
  rawBody: string,
): CharacterHeadshotRunAuthorizationProof {
  return parseCharacterManagedReferenceRunAuthorizationRequest(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    rawBody,
  );
}

export function characterHeadshotWorkflowPackageSourceSha256(
  source: CharacterHeadshotWorkflowPackageSourceSnapshot,
): string {
  return characterManagedReferenceWorkflowPackageSourceSha256(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    source,
  );
}

export function characterHeadshotOutputPrefix(runId: string): string {
  return characterManagedReferenceOutputPrefix(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    runId,
  );
}

export function assertCharacterHeadshotWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  return assertCharacterManagedReferenceWorkflowPackagePayload(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function assertCharacterHeadshotWorkflowPackageRunIdentity(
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
  assertCharacterManagedReferenceWorkflowPackageRunIdentity(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    payload,
    run,
  );
}

export function createCharacterHeadshotWorkflowPackagePayload(input: {
  readonly runId: string;
  readonly candidate: CharacterHeadshotCandidate;
  readonly acceptance: CharacterHeadshotCandidateAcceptance;
  readonly referenceImageSelector: string;
}): WorkflowPackageJobPayload {
  return createCharacterManagedReferenceWorkflowPackagePayload(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    input,
  );
}

export function characterHeadshotWorkflowPackageSource(
  payload: WorkflowPackageJobPayload,
): CharacterHeadshotWorkflowPackageSourceSnapshot {
  return characterManagedReferenceWorkflowPackageSource(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    payload,
  );
}
