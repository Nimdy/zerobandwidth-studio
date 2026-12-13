import "server-only";

/** Strict compatibility Adapter for Character Side output/review routes. */
import {
  CharacterManagedReferenceOutputRouteServiceError,
  createCharacterManagedReferenceOutputRouteHandlers,
  projectCharacterManagedReferenceRunOutput,
  readCharacterManagedReferenceRunOutputMedia,
  type CharacterManagedReferenceOutputRouteDependencies,
  type CharacterManagedReferenceRunOutputMedia,
  type CharacterManagedReferenceRunOutputRouteContext,
  type CharacterManagedReferenceRunRouteContext,
} from "@/lib/projects/character-managed-reference-output-route-server";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterSideProfileRunOutputProjection,
} from "@/lib/projects/character-side-profile-run-output";

export {
  CHARACTER_SIDE_PROFILE_RUN_OUTPUT_PROJECTION_VERSION,
  type CharacterSideProfileRunOutputProjection,
} from "@/lib/projects/character-side-profile-run-output";

export type CharacterSideProfileRunRouteContext =
  CharacterManagedReferenceRunRouteContext;
export type CharacterSideProfileRunOutputRouteContext =
  CharacterManagedReferenceRunOutputRouteContext;
export type CharacterSideProfileRunOutputMedia =
  CharacterManagedReferenceRunOutputMedia;
export type CharacterSideProfileOutputRouteDependencies =
  CharacterManagedReferenceOutputRouteDependencies<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterSideProfileOutputRouteServiceError
  extends CharacterManagedReferenceOutputRouteServiceError {
  constructor(input: {
    code: CharacterManagedReferenceOutputRouteServiceError["code"];
    status: CharacterManagedReferenceOutputRouteServiceError["status"];
    message: string;
    cause?: unknown;
  }) {
    super({
      definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      ...input,
    });
    this.name = "CharacterSideProfileOutputRouteServiceError";
  }
}

export function projectCharacterSideProfileRunOutput(
  characterId: string,
  candidateId: string,
  runId: string,
  dependencyOverrides: Partial<CharacterSideProfileOutputRouteDependencies> = {},
): CharacterSideProfileRunOutputProjection {
  return projectCharacterManagedReferenceRunOutput(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    characterId,
    candidateId,
    runId,
    dependencyOverrides,
  );
}

export function readCharacterSideProfileRunOutputMedia(
  characterId: string,
  candidateId: string,
  runId: string,
  sha256: string,
  dependencyOverrides: Partial<CharacterSideProfileOutputRouteDependencies> = {},
): Promise<CharacterSideProfileRunOutputMedia> {
  return readCharacterManagedReferenceRunOutputMedia(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    characterId,
    candidateId,
    runId,
    sha256,
    dependencyOverrides,
  );
}

export function createCharacterSideProfileOutputRouteHandlers(
  dependencyOverrides: Partial<CharacterSideProfileOutputRouteDependencies> = {},
) {
  return createCharacterManagedReferenceOutputRouteHandlers(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    dependencyOverrides,
  );
}
