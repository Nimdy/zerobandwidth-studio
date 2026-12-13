import "server-only";

import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterHeadshotRunAuthorizationProof,
} from "@/lib/projects/character-headshot-workflow-package-contract";
import {
  admitCharacterManagedReferenceWorkflowPackage,
  type CharacterManagedReferenceWorkflowPackageAdmissionDependencies,
  type CharacterManagedReferenceWorkflowPackageAdmissionResult,
} from "@/lib/projects/character-managed-reference-workflow-package-server";

export type CharacterHeadshotWorkflowPackageAdmissionDependencies =
  CharacterManagedReferenceWorkflowPackageAdmissionDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotWorkflowPackageAdmissionResult =
  CharacterManagedReferenceWorkflowPackageAdmissionResult<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export function admitCharacterHeadshotWorkflowPackage(input: {
  readonly characterId: string;
  readonly candidateId: string;
  readonly authorization: CharacterHeadshotRunAuthorizationProof;
}, dependencyOverrides: Partial<CharacterHeadshotWorkflowPackageAdmissionDependencies> = {}): Promise<CharacterHeadshotWorkflowPackageAdmissionResult> {
  return admitCharacterManagedReferenceWorkflowPackage(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    input,
    dependencyOverrides,
  );
}
