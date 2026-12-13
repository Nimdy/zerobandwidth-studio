import "server-only";

import path from "node:path";

import {
  parseProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  adoptReviewedProjectKeyframeConditionedOutput,
  ProjectKeyframeConditionedAdoptionServiceError,
} from "@/lib/projects/project-keyframe-conditioned-adoption-server";
import {
  readProjectKeyframeConditionedAdoption,
} from "@/lib/projects/project-keyframe-conditioned-adoption-store";
import {
  readProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate-server";
import {
  PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION,
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES,
  parseProjectKeyframeConditionedHumanReviewInput,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import {
  ProjectKeyframeConditionedHumanReviewIntegrityError,
  readProjectKeyframeConditionedHumanReview,
  recordProjectKeyframeConditionedHumanReview,
} from "@/lib/projects/project-keyframe-conditioned-review";
import {
  PROJECT_KEYFRAME_CONDITIONED_RUN_OUTPUT_PROJECTION_VERSION,
  type ProjectKeyframeConditionedRunOutputProjection,
} from "@/lib/projects/project-keyframe-conditioned-run-output";
import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  projectKeyframeConditionedWorkflowPackageSource,
  type ProjectKeyframeConditionedWorkflowPackageScope,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";

export interface ProjectKeyframeConditionedOutputRouteDependencies {
  readonly readCandidate: typeof readProjectKeyframeConditionedOutputCandidate;
  readonly readReview: typeof readProjectKeyframeConditionedHumanReview;
  readonly recordReview: typeof recordProjectKeyframeConditionedHumanReview;
  readonly readAdoption: typeof readProjectKeyframeConditionedAdoption;
  readonly adopt: typeof adoptReviewedProjectKeyframeConditionedOutput;
  readonly readJob: typeof readJobByIdReadOnly;
  readonly readArtifact: typeof readExactLocalArtifactBytes;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedOutputRouteDependencies = {
  readCandidate: readProjectKeyframeConditionedOutputCandidate,
  readReview: readProjectKeyframeConditionedHumanReview,
  recordReview: recordProjectKeyframeConditionedHumanReview,
  readAdoption: readProjectKeyframeConditionedAdoption,
  adopt: adoptReviewedProjectKeyframeConditionedOutput,
  readJob: readJobByIdReadOnly,
  readArtifact: readExactLocalArtifactBytes,
};

export class ProjectKeyframeConditionedOutputRouteServiceError extends Error {
  readonly code:
    | "not-found"
    | "evidence-invalid"
    | "artifact-drift";
  readonly status: 404 | 409;

  constructor(input: {
    code: ProjectKeyframeConditionedOutputRouteServiceError["code"];
    status: ProjectKeyframeConditionedOutputRouteServiceError["status"];
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "ProjectKeyframeConditionedOutputRouteServiceError";
    this.code = input.code;
    this.status = input.status;
  }
}

type Scope = ProjectKeyframeConditionedWorkflowPackageScope;
type RouteContext = {
  params: Promise<{ projectId: string; shotId: string; runId: string }>;
};
type MediaRouteContext = {
  params: Promise<{
    projectId: string;
    shotId: string;
    runId: string;
    role: string;
    /*
     * `contentSha`, not `sha256` — the ROUTE SEGMENT name, which cannot contain
     * digits. Next 16.2.9 silently fails to register any App Router route whose
     * dynamic segment name has a digit in it: the five `[sha256]` routes in this
     * app were the only dead GET routes in the whole tree, and renaming the
     * folder is what fixed them. Measured 2026-08-19. See the commit for the
     * elimination. Everything downstream still calls the value sha256.
     */
    contentSha: string;
  }>;
};

function outputHref(scope: Scope, sha256: string): string {
  return [
    "/api/projects",
    encodeURIComponent(scope.projectId),
    "shots",
    encodeURIComponent(scope.shotId),
    "keyframe/conditioned/runs",
    encodeURIComponent(scope.runId),
    "media/output",
    encodeURIComponent(sha256),
  ].join("/");
}

function sourceHref(scope: Scope, sha256: string): string {
  return [
    "/api/projects",
    encodeURIComponent(scope.projectId),
    "shots",
    encodeURIComponent(scope.shotId),
    "keyframe/conditioned/runs",
    encodeURIComponent(scope.runId),
    "media/source",
    encodeURIComponent(sha256),
  ].join("/");
}

function contentType(filename: string): string {
  switch (path.extname(filename).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

function exactEvidence(
  scope: Scope,
  dependencies: ProjectKeyframeConditionedOutputRouteDependencies,
) {
  let candidate;
  let review;
  let adoption;
  try {
    candidate = dependencies.readCandidate(scope);
    review = dependencies.readReview(scope);
    adoption = dependencies.readAdoption(scope.runId);
  } catch (error) {
    throw new ProjectKeyframeConditionedOutputRouteServiceError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned keyframe Run evidence is invalid.",
      cause: error,
    });
  }
  if (!candidate) {
    throw new ProjectKeyframeConditionedOutputRouteServiceError({
      code: "not-found",
      status: 404,
      message: "Conditioned keyframe Run output was not found.",
    });
  }
  const read = dependencies.readJob(scope.runId);
  let source;
  try {
    if (read.error || !read.job) throw read.error ?? new Error("Run missing");
    const payload = assertProjectKeyframeConditionedWorkflowPackagePayload(
      read.job.payload,
      scope,
    );
    source = projectKeyframeConditionedWorkflowPackageSource(payload);
  } catch (error) {
    throw new ProjectKeyframeConditionedOutputRouteServiceError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned keyframe Run source evidence is invalid.",
      cause: error,
    });
  }
  const sourceArtifact = source.characterAuthority.snapshot.sourceArtifact;
  if (
    source.projectId !== candidate.projectId
    || source.shotId !== candidate.shotId
    || review && (
      review.projectId !== candidate.projectId
      || review.shotId !== candidate.shotId
      || review.runId !== candidate.runId
      || review.sourceSha256 !== candidate.resourceSourceSha256
      || review.outputCandidateSha256 !== candidate.outputCandidateSha256
      || review.outputReceiptEventId !== candidate.outputReceiptEventId
      || review.outputSha256 !== candidate.artifact.sha256
      || review.outputByteLength !== candidate.artifact.byteLength
    )
    || adoption && (
      adoption.command.projectId !== candidate.projectId
      || adoption.command.shotId !== candidate.shotId
      || adoption.command.runId !== candidate.runId
      || adoption.command.sourceSha256 !== candidate.resourceSourceSha256
      || adoption.command.outputCandidateSha256 !== candidate.outputCandidateSha256
      || adoption.command.outputReceiptEventId !== candidate.outputReceiptEventId
      || adoption.output.sha256 !== candidate.artifact.sha256
      || adoption.output.byteLength !== candidate.artifact.byteLength
      || !review
      || adoption.command.humanReviewEventId !== review.eventId
      || adoption.command.humanReviewPayloadSha256 !== review.payloadSha256
    )
  ) {
    throw new ProjectKeyframeConditionedOutputRouteServiceError({
      code: "evidence-invalid",
      status: 409,
      message: "Conditioned keyframe source, output, review, or adoption evidence disagrees.",
    });
  }
  return { candidate, review, adoption, source, sourceArtifact };
}

export function projectProjectKeyframeConditionedRunOutput(
  scope: Scope,
  dependencyOverrides: Partial<ProjectKeyframeConditionedOutputRouteDependencies> = {},
): ProjectKeyframeConditionedRunOutputProjection {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const { candidate, review, adoption, source, sourceArtifact } = exactEvidence(
    scope,
    dependencies,
  );
  return Object.freeze({
    version: PROJECT_KEYFRAME_CONDITIONED_RUN_OUTPUT_PROJECTION_VERSION,
    status: adoption
      ? "adopted" as const
      : review
        ? "reviewed" as const
        : "awaiting-human-review" as const,
    projectId: candidate.projectId,
    shotId: candidate.shotId,
    runId: candidate.runId,
    sourceSha256: candidate.resourceSourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    source: Object.freeze({
      href: sourceHref(scope, sourceArtifact.artifactSha256),
      artifactSha256: sourceArtifact.artifactSha256,
      byteLength: sourceArtifact.byteLength,
      characterId: source.characterAuthority.characterId,
      characterName: source.characterAuthority.snapshot.name,
    }),
    outputReceipt: Object.freeze({
      eventId: candidate.outputReceiptEventId,
      sha256: candidate.artifact.sha256,
      byteLength: candidate.artifact.byteLength,
      mediaKind: "image" as const,
    }),
    output: Object.freeze({
      href: outputHref(scope, candidate.artifact.sha256),
      contentSha256: candidate.artifact.sha256,
    }),
    receiptHref: `/runs/${encodeURIComponent(candidate.runId)}`,
    humanReviewProtocol: Object.freeze({
      version: PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_VERSION,
      responses: PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES,
      questions: PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
      deterministicRule: Object.freeze({
        pass: "all answers are yes" as const,
        fail: "at least one answer is no" as const,
        partial: "no answer is no and at least one answer is unable" as const,
      }),
    }),
    review: review ? Object.freeze({
      eventId: review.eventId,
      payloadSha256: review.payloadSha256,
      recordedAt: review.recordedAt,
      reviewerId: review.reviewerId,
      answers: review.answers,
      verdict: review.verdict,
      disposition: review.disposition,
      note: review.note,
    }) : null,
    adoption: adoption ? Object.freeze({
      recordSha256: adoption.recordSha256,
      commandId: adoption.command.commandId,
      commandSha256: adoption.command.commandSha256,
      adopterId: adoption.command.adopterId,
      adoptedAt: adoption.adoptedAt,
    }) : null,
  });
}

export async function readProjectKeyframeConditionedRunMedia(
  scope: Scope,
  role: "source" | "output",
  sha256: string,
  dependencyOverrides: Partial<ProjectKeyframeConditionedOutputRouteDependencies> = {},
) {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const { candidate, sourceArtifact } = exactEvidence(scope, dependencies);
  const artifact = role === "source"
    ? {
        ref: sourceArtifact.ref,
        sha256: sourceArtifact.artifactSha256,
        byteLength: sourceArtifact.byteLength,
      }
    : candidate.artifact;
  if (sha256 !== artifact.sha256) {
    throw new ProjectKeyframeConditionedOutputRouteServiceError({
      code: "not-found",
      status: 404,
      message: "Conditioned keyframe Run media was not found.",
    });
  }
  try {
    const observed = await dependencies.readArtifact(artifact.ref, {
      sha256: artifact.sha256,
      byteLength: artifact.byteLength,
    });
    return Object.freeze({
      bytes: observed.bytes,
      byteLength: observed.byteLength,
      sha256: observed.sha256,
      contentType: contentType(artifact.ref.filename),
    });
  } catch (error) {
    throw new ProjectKeyframeConditionedOutputRouteServiceError({
      code: "artifact-drift",
      status: 409,
      message: "Conditioned keyframe Run media no longer matches immutable evidence.",
      cause: error,
    });
  }
}

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

function errorResponse(error: unknown, fallback: string): Response {
  if (error instanceof ProjectKeyframeConditionedOutputRouteServiceError) {
    return json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ProjectKeyframeConditionedHumanReviewIntegrityError) {
    return json(
      { error: "Conditioned keyframe Human Review evidence is invalid.", code: "evidence-invalid" },
      { status: 409 },
    );
  }
  if (error instanceof ProjectKeyframeConditionedAdoptionServiceError) {
    return json({ error: error.message, code: error.code }, { status: error.status });
  }
  return json({ error: fallback, code: "internal-error" }, { status: 500 });
}

export function createProjectKeyframeConditionedOutputRouteHandlers(
  dependencyOverrides: Partial<ProjectKeyframeConditionedOutputRouteDependencies> = {},
) {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  return {
    async PROJECT(_request: Request, { params }: RouteContext): Promise<Response> {
      try {
        const scope = await params;
        return json(projectProjectKeyframeConditionedRunOutput(scope, dependencies));
      } catch (error) {
        return errorResponse(error, "Conditioned keyframe Run output could not be projected.");
      }
    },

    async MEDIA(_request: Request, { params }: MediaRouteContext): Promise<Response> {
      try {
        const { projectId, shotId, runId, role, contentSha: sha256 } = await params;
        if (role !== "source" && role !== "output") {
          return json({ error: "Unknown conditioned keyframe media role.", code: "not-found" }, { status: 404 });
        }
        const media = await readProjectKeyframeConditionedRunMedia(
          { projectId, shotId, runId },
          role,
          sha256,
          dependencies,
        );
        const body = media.bytes.buffer.slice(
          media.bytes.byteOffset,
          media.bytes.byteOffset + media.bytes.byteLength,
        ) as ArrayBuffer;
        return new Response(body, {
          headers: {
            "Cache-Control": "no-store",
            "Content-Length": String(media.byteLength),
            "Content-Type": media.contentType,
            ETag: `"sha256-${media.sha256}"`,
            "X-Content-SHA256": media.sha256,
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (error) {
        return errorResponse(error, "Conditioned keyframe Run media could not be read.");
      }
    },

    async REVIEW(request: Request, { params }: RouteContext): Promise<Response> {
      let value: unknown;
      try {
        value = JSON.parse(await request.text()) as unknown;
      } catch {
        return json({ error: "Conditioned keyframe Human Review must be valid JSON.", code: "invalid-json" }, { status: 400 });
      }
      const input = parseProjectKeyframeConditionedHumanReviewInput(value);
      if (!input) {
        return json({ error: "Conditioned keyframe Human Review is malformed.", code: "malformed-review" }, { status: 400 });
      }
      const scope = await params;
      if (
        input.projectId !== scope.projectId
        || input.shotId !== scope.shotId
        || input.runId !== scope.runId
      ) {
        return json({ error: "Conditioned keyframe review path does not match its proof.", code: "path-mismatch" }, { status: 400 });
      }
      try {
        await dependencies.recordReview(input);
        return json(projectProjectKeyframeConditionedRunOutput(scope, dependencies), { status: 201 });
      } catch (error) {
        return errorResponse(error, "Conditioned keyframe Human Review could not be recorded.");
      }
    },

    async ADOPT(request: Request, { params }: RouteContext): Promise<Response> {
      let value: unknown;
      try {
        value = JSON.parse(await request.text()) as unknown;
      } catch {
        return json({ error: "Conditioned keyframe adoption must be valid JSON.", code: "invalid-json" }, { status: 400 });
      }
      const command = await parseProjectKeyframeConditionedAdoptionCommand(value);
      if (!command) {
        return json({ error: "Conditioned keyframe adoption command is malformed.", code: "malformed-command" }, { status: 400 });
      }
      const scope = await params;
      if (
        command.projectId !== scope.projectId
        || command.shotId !== scope.shotId
        || command.runId !== scope.runId
      ) {
        return json({ error: "Conditioned keyframe adoption path does not match its command.", code: "path-mismatch" }, { status: 400 });
      }
      try {
        const result = await dependencies.adopt(command);
        return json({
          outcome: result.outcome,
          repaired: result.repaired,
          adoption: {
            recordSha256: result.adoption.recordSha256,
            commandId: result.adoption.command.commandId,
            commandSha256: result.adoption.command.commandSha256,
            adopterId: result.adoption.command.adopterId,
            adoptedAt: result.adoption.adoptedAt,
          },
          shot: result.shot,
        }, { status: result.outcome === "adopted" ? 201 : 200 });
      } catch (error) {
        return errorResponse(error, "Conditioned keyframe reviewed output could not be adopted.");
      }
    },
  };
}
