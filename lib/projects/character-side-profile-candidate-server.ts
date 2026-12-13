import "server-only";

import { randomSeed } from "@/lib/utils";
import type { CharacterManagedReferenceCandidateIssueRequest } from "@/lib/projects/character-managed-reference-candidate";

import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import {
  acceptCharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateServiceError,
  issueCharacterManagedReferenceCandidate,
  projectCharacterManagedReferenceCandidate,
  type CharacterManagedReferenceAcceptDependencies,
  type CharacterManagedReferenceIssueDependencies,
  type CharacterManagedReferenceProjectionDependencies,
} from "@/lib/projects/character-managed-reference-candidate-server";
import type {
  CharacterSideProfileAcceptanceProof,
  CharacterSideProfileProjection,
  AcceptCharacterSideProfileCandidateResponse,
  IssueCharacterSideProfileCandidateResponse,
} from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  CharacterSideProfileCandidateSupersededError,
  commitCharacterSideProfileAcceptance,
  insertCharacterSideProfileCandidate,
  latestCharacterSideProfileCandidate,
  readCharacterSideProfileAcceptance,
  readCharacterSideProfileCandidate,
} from "@/lib/projects/character-side-profile-candidate-store";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import { getCharacter } from "@/lib/projects/character-store";
import {
  identifyLocalArtifact,
} from "@/lib/projects/local-artifact-identity";

export class CharacterSideProfileCandidateServiceError extends Error {
  readonly code:
    | "not-found"
    | "ineligible-source"
    | "source-drift"
    | "target-drift"
    | "candidate-conflict"
    | "catalog-unavailable"
    | "evidence-unavailable"
    | "invalid-request";
  readonly status: number;

  constructor(input: {
    code: CharacterSideProfileCandidateServiceError["code"];
    status: number;
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterSideProfileCandidateServiceError";
    this.code = input.code;
    this.status = input.status;
  }
}

export interface CharacterSideProfileProjectionDependencies {
  getCharacter: typeof getCharacter;
  identifyArtifact: typeof identifyLocalArtifact;
  latestCandidate: typeof latestCharacterSideProfileCandidate;
  readAcceptance: typeof readCharacterSideProfileAcceptance;
}

export interface CharacterSideProfileIssueDependencies
  extends CharacterSideProfileProjectionDependencies {
  readPackage: typeof readWorkflowCatalogSource;
  /** The fresh seed for an "another" request; random in production, fixed in tests. */
  issueSeed?: () => number;
  createCandidate: typeof createCharacterSideProfileCandidate;
  insertCandidate: typeof insertCharacterSideProfileCandidate;
}

export interface CharacterSideProfileAcceptDependencies
  extends CharacterSideProfileProjectionDependencies {
  readCandidate: typeof readCharacterSideProfileCandidate;
  createAcceptance: typeof createCharacterSideProfileCandidateAcceptance;
  commitAcceptance: typeof commitCharacterSideProfileAcceptance;
}

const PROJECTION_DEPENDENCIES: CharacterSideProfileProjectionDependencies = {
  getCharacter,
  identifyArtifact: identifyLocalArtifact,
  latestCandidate: latestCharacterSideProfileCandidate,
  readAcceptance: readCharacterSideProfileAcceptance,
};

const ISSUE_DEPENDENCIES: CharacterSideProfileIssueDependencies = {
  ...PROJECTION_DEPENDENCIES,
  readPackage: readWorkflowCatalogSource,
  createCandidate: createCharacterSideProfileCandidate,
  insertCandidate: insertCharacterSideProfileCandidate,
};

const ACCEPT_DEPENDENCIES: CharacterSideProfileAcceptDependencies = {
  ...PROJECTION_DEPENDENCIES,
  readCandidate: readCharacterSideProfileCandidate,
  createAcceptance: createCharacterSideProfileCandidateAcceptance,
  commitAcceptance: commitCharacterSideProfileAcceptance,
};

/*
 * ONE RUN PROJECTION (2026-09-05 evening). This wrapper used to carry its own
 * copy of the run projection, bound to the live Side definition through the
 * compatibility contract. Registry 15 promotes a finished v7 result onto the
 * table, and the copy refused its Run as "unsupported" (a v7 payload under
 * v8) while the generic rule, which reads a candidate's Run under the
 * candidate's own version, was never consulted here. The copy is gone; the
 * generic projection's default run projection is the one rule.
 */
function coreProjectionDependencies(
  dependencies: CharacterSideProfileProjectionDependencies,
): CharacterManagedReferenceProjectionDependencies<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
> {
  return {
    getCharacter: dependencies.getCharacter,
    identifyArtifact: dependencies.identifyArtifact,
    latestCandidate: dependencies.latestCandidate,
    readAcceptance: dependencies.readAcceptance,
  };
}

function coreIssueDependencies(
  dependencies: CharacterSideProfileIssueDependencies,
): CharacterManagedReferenceIssueDependencies<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
> {
  return {
    ...coreProjectionDependencies(dependencies),
    readPackage: dependencies.readPackage,
    issueSeed: dependencies.issueSeed ?? randomSeed,
    createCandidate: dependencies.createCandidate,
    insertCandidate: dependencies.insertCandidate,
  };
}

function coreAcceptDependencies(
  dependencies: CharacterSideProfileAcceptDependencies,
): CharacterManagedReferenceAcceptDependencies<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
> {
  return {
    ...coreProjectionDependencies(dependencies),
    readCandidate: dependencies.readCandidate,
    createAcceptance: dependencies.createAcceptance,
    commitAcceptance: dependencies.commitAcceptance,
    isSupersededError: (error) =>
      error instanceof CharacterSideProfileCandidateSupersededError,
  };
}

async function withSideServiceError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateServiceError) {
      throw new CharacterSideProfileCandidateServiceError({
        code: error.code,
        status: error.status,
        message: error.message,
        cause: error.cause,
      });
    }
    throw error;
  }
}

/** Read-only evidence projection. It re-hashes bytes but never reconciles state. */
export function projectCharacterSideProfileCandidate(
  characterId: string,
  dependencyOverrides: Partial<CharacterSideProfileProjectionDependencies> = {},
): Promise<CharacterSideProfileProjection | null> {
  const dependencies = { ...PROJECTION_DEPENDENCIES, ...dependencyOverrides };
  return withSideServiceError(() =>
    projectCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      characterId,
      coreProjectionDependencies(dependencies),
    ));
}

/** Issue immutable preview evidence only; no staging, Run, receipt, or mutation. */
export function issueCharacterSideProfileCandidate(
  characterId: string,
  dependencyOverrides: Partial<CharacterSideProfileIssueDependencies> = {},
  request: CharacterManagedReferenceCandidateIssueRequest = {},
): Promise<IssueCharacterSideProfileCandidateResponse> {
  const dependencies = { ...ISSUE_DEPENDENCIES, ...dependencyOverrides };
  return withSideServiceError(() =>
    issueCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      characterId,
      coreIssueDependencies(dependencies),
      request,
    ));
}

/** Append producer input acceptance only; no output review or Human Verdict. */
export function acceptCharacterSideProfileCandidate(
  characterId: string,
  proof: CharacterSideProfileAcceptanceProof,
  dependencyOverrides: Partial<CharacterSideProfileAcceptDependencies> = {},
): Promise<AcceptCharacterSideProfileCandidateResponse> {
  const dependencies = { ...ACCEPT_DEPENDENCIES, ...dependencyOverrides };
  return withSideServiceError(() =>
    acceptCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      characterId,
      proof,
      coreAcceptDependencies(dependencies),
    ));
}
