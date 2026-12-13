import "server-only";

/** Concrete Headshot Adapter for the explicit reviewed-adoption HTTP boundary. */
import {
  createCharacterManagedReferenceAdoptionRouteHandlers,
  type CharacterManagedReferenceAdoptionRouteContext,
} from "@/lib/projects/character-managed-reference-adoption-route-server";
import {
  adoptReviewedCharacterHeadshot,
} from "@/lib/projects/character-headshot-adoption-server";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterHeadshotAdoptionRouteContext =
  CharacterManagedReferenceAdoptionRouteContext;

export interface CharacterHeadshotAdoptionRouteDependencies {
  readonly adopt: typeof adoptReviewedCharacterHeadshot;
}

export function createCharacterHeadshotAdoptionRouteHandlers(
  dependencyOverrides: Partial<CharacterHeadshotAdoptionRouteDependencies> = {},
) {
  return createCharacterManagedReferenceAdoptionRouteHandlers(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    dependencyOverrides,
  );
}
