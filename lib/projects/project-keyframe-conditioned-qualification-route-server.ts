import "server-only";

import {
  parseProjectKeyframeConditionedQualificationInput,
  type ProjectKeyframeConditionedQualificationInput,
  type ProjectKeyframeConditionedQualificationIssueResult,
  type ProjectKeyframeConditionedQualificationProjection,
} from "@/lib/projects/project-keyframe-conditioned-qualification-contract";
import {
  issueProjectKeyframeConditionedQualification,
  ProjectKeyframeConditionedQualificationError,
  readProjectKeyframeConditionedQualification,
} from "@/lib/projects/project-keyframe-conditioned-qualification-server";
import type {
  ProjectKeyframeConditionedWorkflowPackageScope,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";

type Scope = ProjectKeyframeConditionedWorkflowPackageScope;
type RouteContext = {
  params: Promise<{ projectId: string; shotId: string; runId: string }>;
};

export interface ProjectKeyframeConditionedQualificationRouteDependencies {
  readonly read: (scope: Scope) => ProjectKeyframeConditionedQualificationProjection;
  readonly issue: (
    input: ProjectKeyframeConditionedQualificationInput,
  ) => Promise<ProjectKeyframeConditionedQualificationIssueResult>;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedQualificationRouteDependencies = {
  read: readProjectKeyframeConditionedQualification,
  issue: issueProjectKeyframeConditionedQualification,
};

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

function errorResponse(error: unknown, fallback: string): Response {
  if (error instanceof ProjectKeyframeConditionedQualificationError) {
    return json({ error: error.message, code: error.code }, { status: error.status });
  }
  return json({ error: fallback, code: "internal-error" }, { status: 500 });
}

/**
 * Read or explicitly issue exact-scope qualification for one immutable Run.
 * Neither handler can queue work, mutate a Shot, or adopt an artifact.
 */
export function createProjectKeyframeConditionedQualificationRouteHandlers(
  dependencyOverrides: Partial<ProjectKeyframeConditionedQualificationRouteDependencies> = {},
) {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  return {
    async GET(_request: Request, { params }: RouteContext): Promise<Response> {
      try {
        return json(dependencies.read(await params));
      } catch (error) {
        return errorResponse(
          error,
          "Conditioned project-keyframe qualification could not be read.",
        );
      }
    },

    async POST(request: Request, { params }: RouteContext): Promise<Response> {
      let value: unknown;
      try {
        value = JSON.parse(await request.text()) as unknown;
      } catch {
        return json(
          {
            error: "Conditioned project-keyframe qualification proof must be valid JSON.",
            code: "invalid-json",
          },
          { status: 400 },
        );
      }
      const input = parseProjectKeyframeConditionedQualificationInput(value);
      if (!input) {
        return json(
          {
            error: "Conditioned project-keyframe qualification proof is malformed.",
            code: "malformed-proof",
          },
          { status: 400 },
        );
      }
      const scope = await params;
      if (
        input.projectId !== scope.projectId
        || input.shotId !== scope.shotId
        || input.runId !== scope.runId
      ) {
        return json(
          {
            error: "Conditioned project-keyframe qualification path does not match its proof.",
            code: "path-mismatch",
          },
          { status: 400 },
        );
      }
      try {
        const result = await dependencies.issue(input);
        return json(result, { status: result.inserted ? 201 : 200 });
      } catch (error) {
        return errorResponse(
          error,
          "Conditioned project-keyframe qualification could not be issued.",
        );
      }
    },
  };
}
