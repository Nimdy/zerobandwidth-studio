import "server-only";

import {
  CharacterManagedReferenceCandidateServiceError,
} from "@/lib/projects/character-managed-reference-candidate-server";
import {
  characterManagedReferenceRecipeIsLive,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CharacterManagedReferenceWorkflowPackageContractError,
  parseCharacterManagedReferenceRunAuthorizationRequest,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import {
  CharacterManagedReferenceWorkflowPackageAdmissionError,
  admitCharacterManagedReferenceWorkflowPackage,
  type CharacterManagedReferenceWorkflowPackageAdmissionResult,
} from "@/lib/projects/character-managed-reference-workflow-package-server";
import type {
  CharacterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";

export type CharacterManagedReferenceWorkflowPackageRouteContext = {
  params: Promise<{ id: string; candidateId: string }>;
};

export interface CharacterManagedReferenceWorkflowPackageRouteDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  admit(input: {
    readonly characterId: string;
    readonly candidateId: string;
    readonly authorization: CharacterManagedReferenceRunAuthorizationProof;
  }): Promise<CharacterManagedReferenceWorkflowPackageAdmissionResult<TDefinition>>;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new Error(
      "Managed Character reference Run route requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

/** Injectable prompt-free HTTP boundary for one exact accepted candidate Run. */
export function createCharacterManagedReferenceWorkflowPackageRouteHandlers<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  dependencyOverrides: Partial<
    CharacterManagedReferenceWorkflowPackageRouteDependencies<TDefinition>
  > = {},
) {
  exactDefinition(definition);
  const dependencies: CharacterManagedReferenceWorkflowPackageRouteDependencies<TDefinition> = {
    admit: (input) =>
      admitCharacterManagedReferenceWorkflowPackage(definition, input),
    ...dependencyOverrides,
  };
  return {
    async RUN(
      request: Request,
      { params }: CharacterManagedReferenceWorkflowPackageRouteContext,
    ): Promise<Response> {
      try {
        const { id, candidateId } = await params;
        const authorization = parseCharacterManagedReferenceRunAuthorizationRequest(
          definition,
          await request.text(),
        );
        if (authorization.candidateId !== candidateId) {
          return json(
            {
              error:
                `The ${subject(definition)} candidate path does not match the Run authorization.`,
            },
            { status: 400 },
          );
        }
        return json(
          await dependencies.admit({
            characterId: id,
            candidateId,
            authorization,
          }),
          { status: 202 },
        );
      } catch (error) {
        if (error instanceof CharacterManagedReferenceWorkflowPackageContractError) {
          return json(
            { error: error.message, code: error.code },
            { status: 400 },
          );
        }
        if (error instanceof CharacterManagedReferenceWorkflowPackageAdmissionError) {
          return json(
            { error: error.message, code: error.code, runId: error.runId },
            { status: error.status },
          );
        }
        if (error instanceof CharacterManagedReferenceCandidateServiceError) {
          return json(
            { error: error.message, code: error.code },
            { status: error.status },
          );
        }
        // Do NOT echo `error.message` here. An error that matched none of the
        // typed branches above has unknown provenance and its text may carry a
        // filesystem path or an internal identifier.
        //
        // This route was the odd one out: it echoed unconditionally while the
        // sibling candidate route echoed only for its side-profile caller. That
        // opt-in (`exposeUnknownErrorMessage`) was removed on 2026-11-23 (P0 #18),
        // so every managed-reference route now answers a fixed sentence and logs.
        console.error("Admitting a managed reference Workflow Package Run failed", error);
        return json(
          {
            error: `${subject(definition)} Workflow Package Run could not be admitted.`,
          },
          { status: 500 },
        );
      }
    },
  };
}
