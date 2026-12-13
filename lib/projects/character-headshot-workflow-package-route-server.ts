import "server-only";

import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  createCharacterManagedReferenceWorkflowPackageRouteHandlers,
  type CharacterManagedReferenceWorkflowPackageRouteDependencies,
} from "@/lib/projects/character-managed-reference-workflow-package-route-server";

export type CharacterHeadshotWorkflowPackageRouteDependencies =
  CharacterManagedReferenceWorkflowPackageRouteDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export function createCharacterHeadshotWorkflowPackageRouteHandlers(
  dependencyOverrides: Partial<CharacterHeadshotWorkflowPackageRouteDependencies> = {},
) {
  return createCharacterManagedReferenceWorkflowPackageRouteHandlers(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    dependencyOverrides,
  );
}
