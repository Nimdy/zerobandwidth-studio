import "server-only";

/** Concrete Side Adapter for the explicit reviewed-adoption HTTP boundary. */
import {
  createCharacterManagedReferenceAdoptionRouteHandlers,
  type CharacterManagedReferenceAdoptionRouteContext,
} from "@/lib/projects/character-managed-reference-adoption-route-server";
import {
  adoptReviewedCharacterSideProfile,
} from "@/lib/projects/character-side-profile-adoption-server";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterSideProfileAdoptionRouteContext =
  CharacterManagedReferenceAdoptionRouteContext;

export interface CharacterSideProfileAdoptionRouteDependencies {
  readonly adopt: typeof adoptReviewedCharacterSideProfile;
}

export function createCharacterSideProfileAdoptionRouteHandlers(
  dependencyOverrides: Partial<CharacterSideProfileAdoptionRouteDependencies> = {},
) {
  return createCharacterManagedReferenceAdoptionRouteHandlers(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    dependencyOverrides,
  );
}
