import "server-only";

import {
  CharacterManagedReferenceCandidateContractError,
  parseCharacterManagedReferenceAcceptanceProof,
  parseEmptyCharacterManagedReferenceCandidateRequest,
  type AcceptCharacterHeadshotCandidateResponse,
  type AcceptCharacterManagedReferenceCandidateResponse,
  type CharacterManagedReferenceAcceptanceProof,
  type CharacterManagedReferenceProjection,
  type IssueCharacterHeadshotCandidateResponse,
  type IssueCharacterManagedReferenceCandidateResponse,
  parseCharacterManagedReferenceCandidateIssueRequest,
  type CharacterManagedReferenceCandidateIssueRequest,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  acceptCharacterHeadshotCandidate,
  CharacterHeadshotCandidateServiceError,
  CharacterManagedReferenceCandidateServiceError,
  issueCharacterHeadshotCandidate,
  projectCharacterHeadshotCandidate,
} from "@/lib/projects/character-managed-reference-candidate-server";
import { characterManagedReferenceWordsEditable } from "@/lib/projects/character-managed-reference-words";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsLive,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterManagedReferenceRouteContext = {
  params: Promise<{ id: string }>;
};

export type CharacterManagedReferenceAcceptanceRouteContext = {
  params: Promise<{ id: string; candidateId: string }>;
};

export interface CharacterManagedReferenceRouteDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  project(
    characterId: string,
  ): Promise<CharacterManagedReferenceProjection<TDefinition> | null>;
  issue(
    characterId: string,
    request?: CharacterManagedReferenceCandidateIssueRequest,
  ): Promise<IssueCharacterManagedReferenceCandidateResponse<TDefinition>>;
  accept(
    characterId: string,
    proof: CharacterManagedReferenceAcceptanceProof,
  ): Promise<AcceptCharacterManagedReferenceCandidateResponse<TDefinition>>;
}

interface ServiceErrorProjection {
  readonly error: string;
  readonly code: string;
  readonly status: number;
}

export interface CharacterManagedReferenceRouteOptions {
  readonly noStore?: boolean;
  readonly projectServiceError?: (
    error: unknown,
  ) => ServiceErrorProjection | null;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new Error(
      "Managed Character reference routes require an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function responseHeaders(
  options: CharacterManagedReferenceRouteOptions,
): HeadersInit | undefined {
  return options.noStore ? { "Cache-Control": "no-store" } : undefined;
}

function json(
  value: unknown,
  options: CharacterManagedReferenceRouteOptions,
  status = 200,
): Response {
  return Response.json(value, {
    status,
    headers: responseHeaders(options),
  });
}

function knownServiceError(
  error: unknown,
  options: CharacterManagedReferenceRouteOptions,
): ServiceErrorProjection | null {
  if (error instanceof CharacterManagedReferenceCandidateServiceError) {
    return {
      error: error.message,
      code: error.code,
      status: error.status,
    };
  }
  return options.projectServiceError?.(error) ?? null;
}

function serviceErrorResponse(
  error: unknown,
  fallback: string,
  options: CharacterManagedReferenceRouteOptions,
): Response {
  const known = knownServiceError(error, options);
  if (known) {
    return json(
      { error: known.error, code: known.code },
      options,
      known.status,
    );
  }
  /*
   * An error no service projection claims has unknown provenance, and its text can carry a file system path or an
   * internal identifier. Every caller now answers it with the fallback sentence; the side-profile caller's
   * `exposeUnknownErrorMessage: true` opt-in, which echoed it, was removed with the option (P0 #18).
   */
  console.error(fallback, error);
  return json({ error: fallback }, options, 500);
}

/** Injectable handlers keep HTTP parsing independently testable from evidence IO. */
export function createCharacterManagedReferenceRouteHandlers<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  dependencies: CharacterManagedReferenceRouteDependencies<TDefinition>,
  options: CharacterManagedReferenceRouteOptions = {},
) {
  exactDefinition(definition);
  const routeSubject = subject(definition);
  return {
    async GET(
      _request: Request,
      { params }: CharacterManagedReferenceRouteContext,
    ): Promise<Response> {
      try {
        const { id } = await params;
        const projection = await dependencies.project(id);
        return projection
          ? json(projection, options)
          : json({ error: "Character not found." }, options, 404);
      } catch (error) {
        return serviceErrorResponse(
          error,
          `${routeSubject} evidence could not be projected.`,
          options,
        );
      }
    },

    async ISSUE(
      request: Request,
      { params }: CharacterManagedReferenceRouteContext,
    ): Promise<Response> {
      try {
        const { id } = await params;
        const issueRequest = parseCharacterManagedReferenceCandidateIssueRequest(
          await request.text(),
          routeSubject,
          // The artist's words only where the lane takes them (the klein set); every other lane's parser is unchanged.
          { words: characterManagedReferenceWordsEditable(definition) },
        );
        const result = await dependencies.issue(id, issueRequest);
        return json(result, options, 201);
      } catch (error) {
        if (error instanceof CharacterManagedReferenceCandidateContractError) {
          return json({ error: error.message }, options, 400);
        }
        return serviceErrorResponse(
          error,
          `${routeSubject} candidate could not be issued.`,
          options,
        );
      }
    },

    async ACCEPT(
      request: Request,
      { params }: CharacterManagedReferenceAcceptanceRouteContext,
    ): Promise<Response> {
      try {
        const { id, candidateId } = await params;
        const rawBody = await request.text();
        let body: unknown;
        try {
          body = JSON.parse(rawBody) as unknown;
        } catch {
          return json(
            { error: `${routeSubject} acceptance proof must be valid JSON.` },
            options,
            400,
          );
        }
        const proof = parseCharacterManagedReferenceAcceptanceProof(body);
        if (!proof) {
          return json(
            {
              error:
                `${routeSubject} acceptance proof is malformed, contains unknown keys, or includes unsupported values.`,
            },
            options,
            400,
          );
        }
        if (candidateId !== proof.candidateId) {
          return json(
            {
              error:
                `The ${routeSubject} candidate path does not match the acceptance proof.`,
            },
            options,
            400,
          );
        }
        return json(await dependencies.accept(id, proof), options);
      } catch (error) {
        return serviceErrorResponse(
          error,
          `${routeSubject} producer acceptance could not be recorded.`,
          options,
        );
      }
    },
  };
}

export interface CharacterHeadshotRouteDependencies {
  project: typeof projectCharacterHeadshotCandidate;
  issue: typeof issueCharacterHeadshotCandidate;
  accept: typeof acceptCharacterHeadshotCandidate;
}

const HEADSHOT_DEPENDENCIES: CharacterHeadshotRouteDependencies = {
  project: projectCharacterHeadshotCandidate,
  issue: issueCharacterHeadshotCandidate,
  accept: acceptCharacterHeadshotCandidate,
};

function headshotServiceError(error: unknown): ServiceErrorProjection | null {
  return error instanceof CharacterHeadshotCandidateServiceError
    ? { error: error.message, code: error.code, status: error.status }
    : null;
}

export function createCharacterHeadshotRouteHandlers(
  dependencyOverrides: Partial<CharacterHeadshotRouteDependencies> = {},
) {
  const dependencies = { ...HEADSHOT_DEPENDENCIES, ...dependencyOverrides };
  return createCharacterManagedReferenceRouteHandlers(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    {
      project: dependencies.project,
      issue: (characterId, request) => dependencies.issue(characterId, undefined, request),
      accept: dependencies.accept,
    },
    {
      noStore: true,
      projectServiceError: headshotServiceError,
    },
  );
}

export type CharacterHeadshotRouteProjection = CharacterManagedReferenceProjection<
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
>;
export type CharacterHeadshotRouteIssueResponse =
  IssueCharacterHeadshotCandidateResponse;
export type CharacterHeadshotRouteAcceptResponse =
  AcceptCharacterHeadshotCandidateResponse;
