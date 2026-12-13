import "server-only";

import {
  createCharacterManagedReferenceRouteHandlers,
  type CharacterManagedReferenceAcceptanceRouteContext,
  type CharacterManagedReferenceRouteContext,
} from "@/lib/projects/character-managed-reference-candidate-route-server";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  acceptCharacterSideProfileCandidate,
  CharacterSideProfileCandidateServiceError,
  issueCharacterSideProfileCandidate,
  projectCharacterSideProfileCandidate,
} from "@/lib/projects/character-side-profile-candidate-server";

export type CharacterSideProfileRouteContext =
  CharacterManagedReferenceRouteContext;

export type CharacterSideProfileAcceptanceRouteContext =
  CharacterManagedReferenceAcceptanceRouteContext;

export interface CharacterSideProfileRouteDependencies {
  project: typeof projectCharacterSideProfileCandidate;
  issue: typeof issueCharacterSideProfileCandidate;
  accept: typeof acceptCharacterSideProfileCandidate;
}

const DEFAULT_DEPENDENCIES: CharacterSideProfileRouteDependencies = {
  project: projectCharacterSideProfileCandidate,
  issue: issueCharacterSideProfileCandidate,
  accept: acceptCharacterSideProfileCandidate,
};

/** Strict compatibility adapter for the existing Side handlers and responses. */
export function createCharacterSideProfileRouteHandlers(
  dependencyOverrides: Partial<CharacterSideProfileRouteDependencies> = {},
) {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  return createCharacterManagedReferenceRouteHandlers(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    {
      project: dependencies.project,
      issue: (characterId, request) => dependencies.issue(characterId, undefined, request),
      accept: dependencies.accept,
    },
    {
      projectServiceError: (error) =>
        error instanceof CharacterSideProfileCandidateServiceError
          ? {
              error: error.message,
              code: error.code,
              status: error.status,
            }
          : null,
    },
  );
}
