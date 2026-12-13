import "server-only";

import {
  parseProjectKeyframeWorkflowPackageRequest,
  ProjectKeyframeWorkflowPackageContractError,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  ProjectKeyframeWorkflowPackageAdmissionError,
  projectProjectKeyframeWorkflowPackage,
} from "@/lib/projects/project-keyframe-workflow-package-server";
import { admitProjectKeyframeArtistWorkflowPackage } from "./project-keyframe-artist-workflow-package-server";

export type ProjectKeyframeWorkflowPackageRouteContext = {
  params: Promise<{ projectId: string; shotId: string }>;
};

export interface ProjectKeyframeWorkflowPackageRouteDependencies {
  parseRequest: (rawBody: string) => { readonly expectedDirectionRevision?: string };
  admit: typeof admitProjectKeyframeArtistWorkflowPackage;
  project: typeof projectProjectKeyframeWorkflowPackage;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeWorkflowPackageRouteDependencies = {
  parseRequest: parseProjectKeyframeWorkflowPackageRequest,
  admit: admitProjectKeyframeArtistWorkflowPackage,
  project: projectProjectKeyframeWorkflowPackage,
};

/** The artist button names the exact accepted direction it displayed. Compatibility routes keep empty intent. */
export function parseProjectKeyframeArtistRenderRequest(rawBody: string): { readonly expectedDirectionRevision: string } {
  let value: unknown;
  try { value = JSON.parse(rawBody); }
  catch { throw new ProjectKeyframeWorkflowPackageContractError("invalid-request", "The artist render request must name the displayed accepted direction revision."); }
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).length !== 1 || !("expectedDirectionRevision" in value)
    || typeof value.expectedDirectionRevision !== "string" || !/^[a-f0-9]{64}$/.test(value.expectedDirectionRevision)) {
    throw new ProjectKeyframeWorkflowPackageContractError("invalid-request", "The artist render request requires only expectedDirectionRevision, a SHA-256 of the displayed accepted direction.");
  }
  return { expectedDirectionRevision: value.expectedDirectionRevision };
}

/** Injectable HTTP boundary; production and handler-level tests use the same shape. */
export function createProjectKeyframeWorkflowPackageRouteHandlers(
  dependencyOverrides: Partial<ProjectKeyframeWorkflowPackageRouteDependencies> = {},
) {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  return {
    async POST(
      request: Request,
      { params }: ProjectKeyframeWorkflowPackageRouteContext,
    ) {
      try {
        const { projectId, shotId } = await params;
        const parsed = dependencies.parseRequest(await request.text());
        const projection = await dependencies.admit({ projectId, shotId,
          ...(parsed.expectedDirectionRevision !== undefined ? { expectedDirectionRevision: parsed.expectedDirectionRevision } : {}),
        });
        return Response.json(
          {
            ...projection,
            // Null is valid when a concurrent worker already adopted the Run.
            promptId: projection.shot.promptId,
          },
          { status: 202 },
        );
      } catch (error) {
        if (error instanceof ProjectKeyframeWorkflowPackageContractError) {
          return Response.json({ error: error.message }, { status: 400 });
        }
        if (error instanceof ProjectKeyframeWorkflowPackageAdmissionError) {
          const runId = error.runId ?? error.projection?.runId ?? null;
          return Response.json(
            {
              ...(error.projection ?? {}),
              runId,
              receiptPath: runId ? `/runs/${encodeURIComponent(runId)}` : null,
              error: error.message,
            },
            { status: error.status },
          );
        }
        /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
        console.error("Admitting a project-keyframe Run failed", error);
        return Response.json(
          { error: "Failed to admit the project-keyframe Run." },
          { status: 500 },
        );
      }
    },

    async GET(
      _request: Request,
      { params }: ProjectKeyframeWorkflowPackageRouteContext,
    ) {
      const { projectId, shotId } = await params;
      const projection = await dependencies.project(projectId, shotId);
      if (!projection) {
        return Response.json({ error: "Project or Shot not found." }, { status: 404 });
      }
      return Response.json(projection);
    },
  };
}
