import "server-only";

import {
  parseCharacterManagedReferenceAdoptionProof,
} from "@/lib/projects/character-managed-reference-adoption-contract";
import {
  adoptReviewedCharacterManagedReference,
  CharacterManagedReferenceAdoptionServiceError,
  type CharacterManagedReferenceAdoptionResult,
} from "@/lib/projects/character-managed-reference-adoption-server";
import {
  characterManagedReferenceRecipeIsLive,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterManagedReferenceAdoptionRouteContext = {
  params: Promise<{ id: string; candidateId: string; runId: string }>;
};

export interface CharacterManagedReferenceAdoptionRouteDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  adopt(value: unknown): Promise<
    CharacterManagedReferenceAdoptionResult<TDefinition>
  >;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new Error(
      "Managed Character reference adoption routes require an exact closed-registry Recipe definition.",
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

/** Prompt-free HTTP boundary for one separate, explicit adoption command. */
export function createCharacterManagedReferenceAdoptionRouteHandlers<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  dependencyOverrides: Partial<
    CharacterManagedReferenceAdoptionRouteDependencies<TDefinition>
  > = {},
) {
  exactDefinition(definition);
  const dependencies: CharacterManagedReferenceAdoptionRouteDependencies<TDefinition> = {
    adopt: (value) => adoptReviewedCharacterManagedReference(definition, value),
    ...dependencyOverrides,
  };

  return {
    async ADOPT(
      request: Request,
      { params }: CharacterManagedReferenceAdoptionRouteContext,
    ): Promise<Response> {
      let value: unknown;
      try {
        value = JSON.parse(await request.text()) as unknown;
      } catch {
        return json(
          {
            error: `${subject(definition)} adoption must be valid JSON.`,
            code: "invalid-json",
          },
          { status: 400 },
        );
      }
      const proof = parseCharacterManagedReferenceAdoptionProof(
        definition,
        value,
      );
      if (!proof) {
        return json(
          {
            error:
              `${subject(definition)} adoption requires one exact human-attested proof.`,
            code: "malformed-proof",
          },
          { status: 400 },
        );
      }
      const { id, candidateId, runId } = await params;
      if (
        proof.characterId !== id
        || proof.candidateId !== candidateId
        || proof.runId !== runId
      ) {
        return json(
          {
            error:
              `${subject(definition)} adoption path does not match its immutable proof.`,
            code: "path-mismatch",
          },
          { status: 400 },
        );
      }
      try {
        const result = await dependencies.adopt(proof);
        return json({
          outcome: result.outcome,
          repaired: result.repaired,
          adoption: {
            id: result.adoption.id,
            adoptionSha256: result.adoption.adoptionSha256,
            runId: result.adoption.runId,
            artifactSha256: result.adoption.output.sha256,
            archiveVersionId: result.adoption.archiveVersionId,
            adopterId: result.adoption.adopterId,
            adoptedAt: result.adoption.adoptedAt,
          },
          character: result.character,
        }, {
          status: result.outcome === "adopted" ? 201 : 200,
        });
      } catch (error) {
        if (error instanceof CharacterManagedReferenceAdoptionServiceError) {
          return json(
            { error: error.message, code: error.code },
            { status: error.status },
          );
        }
        return json(
          {
            error:
              `${subject(definition)} reviewed output could not be adopted.`,
            code: "internal-error",
          },
          { status: 500 },
        );
      }
    },
  };
}
