import "server-only";

import {
  createCharacterManagedReferenceOutputRouteHandlers,
  projectCharacterManagedReferenceRunOutput,
  readCharacterManagedReferenceRunOutputMedia,
  type CharacterManagedReferenceOutputRouteDependencies,
} from "@/lib/projects/character-managed-reference-output-route-server";
import { CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterHeadshotRunOutputProjection,
} from "@/lib/projects/character-managed-reference-run-output";

export type CharacterHeadshotOutputRouteDependencies =
  CharacterManagedReferenceOutputRouteDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export function projectCharacterHeadshotRunOutput(
  characterId: string,
  candidateId: string,
  runId: string,
  dependencyOverrides: Partial<CharacterHeadshotOutputRouteDependencies> = {},
): CharacterHeadshotRunOutputProjection {
  return projectCharacterManagedReferenceRunOutput(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    characterId,
    candidateId,
    runId,
    dependencyOverrides,
  );
}

export function readCharacterHeadshotRunOutputMedia(
  characterId: string,
  candidateId: string,
  runId: string,
  sha256: string,
  dependencyOverrides: Partial<CharacterHeadshotOutputRouteDependencies> = {},
) {
  return readCharacterManagedReferenceRunOutputMedia(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    characterId,
    candidateId,
    runId,
    sha256,
    dependencyOverrides,
  );
}

export function createCharacterHeadshotOutputRouteHandlers(
  dependencyOverrides: Partial<CharacterHeadshotOutputRouteDependencies> = {},
) {
  return createCharacterManagedReferenceOutputRouteHandlers(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    dependencyOverrides,
  );
}
