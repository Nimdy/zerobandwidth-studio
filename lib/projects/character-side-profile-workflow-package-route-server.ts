import "server-only";

import {
  CharacterSideProfileCandidateServiceError,
} from "@/lib/projects/character-side-profile-candidate-server";
import {
  CharacterSideProfileWorkflowPackageContractError,
  parseCharacterSideProfileRunAuthorizationRequest,
} from "@/lib/projects/character-side-profile-workflow-package-contract";
import {
  admitCharacterSideProfileWorkflowPackage,
  CharacterSideProfileWorkflowPackageAdmissionError,
} from "@/lib/projects/character-side-profile-workflow-package-server";

export type CharacterSideProfileWorkflowPackageRouteContext = {
  params: Promise<{ id: string; candidateId: string }>;
};

export interface CharacterSideProfileWorkflowPackageRouteDependencies {
  admit: typeof admitCharacterSideProfileWorkflowPackage;
}

const DEFAULT_DEPENDENCIES: CharacterSideProfileWorkflowPackageRouteDependencies = {
  admit: admitCharacterSideProfileWorkflowPackage,
};

/** Injectable prompt-free HTTP boundary for one exact accepted candidate Run. */
export function createCharacterSideProfileWorkflowPackageRouteHandlers(
  dependencyOverrides: Partial<CharacterSideProfileWorkflowPackageRouteDependencies> = {},
) {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  return {
    async RUN(
      request: Request,
      { params }: CharacterSideProfileWorkflowPackageRouteContext,
    ): Promise<Response> {
      try {
        const { id, candidateId } = await params;
        const authorization = parseCharacterSideProfileRunAuthorizationRequest(
          await request.text(),
        );
        if (authorization.candidateId !== candidateId) {
          return Response.json(
            {
              error:
                "The Character Side candidate path does not match the Run authorization.",
            },
            { status: 400 },
          );
        }
        const admitted = await dependencies.admit({
          characterId: id,
          candidateId,
          authorization,
        });
        return Response.json(admitted, { status: 202 });
      } catch (error) {
        if (error instanceof CharacterSideProfileWorkflowPackageContractError) {
          return Response.json(
            { error: error.message, code: error.code },
            { status: 400 },
          );
        }
        if (error instanceof CharacterSideProfileWorkflowPackageAdmissionError) {
          return Response.json(
            { error: error.message, code: error.code, runId: error.runId },
            { status: error.status },
          );
        }
        if (error instanceof CharacterSideProfileCandidateServiceError) {
          return Response.json(
            { error: error.message, code: error.code },
            { status: error.status },
          );
        }
        /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
        console.error("Admitting a Character Side Workflow Package Run failed", error);
        return Response.json(
          { error: "Character Side Workflow Package Run could not be admitted." },
          { status: 500 },
        );
      }
    },
  };
}
