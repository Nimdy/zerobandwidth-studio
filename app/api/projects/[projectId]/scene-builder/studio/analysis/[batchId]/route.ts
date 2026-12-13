import type { NextRequest } from "next/server";
import {
  readSceneBuilderAnalysisDiagnostic,
  saveSceneBuilderAnalysisDiagnostic,
  settleSceneBuilderAnalysisDiagnostic,
  type SceneBuilderAnalysisDiagnosticV1,
} from "@/lib/projects/scene-builder-files";
import { getJob, requestStopJob, updateJob } from "@/lib/projects/gpu-job-store";
import { getProject } from "@/lib/projects/store";
import type { SceneBuilderAnalysisProgressV1 } from "@/lib/projects/scene-builder-studio-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; batchId: string }> };

function projectProgress(diagnostic: SceneBuilderAnalysisDiagnosticV1): SceneBuilderAnalysisProgressV1 {
  return {
    version: 1,
    batchId: diagnostic.batchId,
    status: diagnostic.status,
    currentPhase: diagnostic.currentPhase,
    ...(diagnostic.sessionId ? { sessionId: diagnostic.sessionId } : {}),
    sources: diagnostic.sources.map(({ sourceIndex, originalName, declaredRole }) => ({
      sourceIndex,
      originalName,
      declaredRole,
    })),
    phases: diagnostic.phases.map((phase) => ({
      name: phase.name,
      ...(phase.sourceIndex === undefined ? {} : { sourceIndex: phase.sourceIndex }),
      status: phase.status,
      startedAt: phase.startedAt,
      ...(phase.completedAt ? { completedAt: phase.completedAt } : {}),
      ...(phase.responseSha256 ? { responseSha256: phase.responseSha256 } : {}),
      ...(phase.error ? { error: phase.error } : {}),
    })),
    createdAt: diagnostic.createdAt,
    updatedAt: diagnostic.updatedAt,
  };
}

async function reconcileOrphanedAnalysis(
  projectId: string,
  batchId: string,
  diagnostic: SceneBuilderAnalysisDiagnosticV1,
): Promise<SceneBuilderAnalysisDiagnosticV1> {
  if (diagnostic.status !== "running") return diagnostic;

  const job = getJob(batchId);
  const activeJob = job?.kind === "scene-builder-analysis"
    && job.projectId === projectId
    && ["queued", "claimed", "running"].includes(job.status);
  if (activeJob) {
    return diagnostic;
  }
  const message = job?.kind === "scene-builder-analysis" && job.projectId === projectId && job.status === "stopped"
    ? "The Scene Builder analysis Run was stopped before it reached the next checkpoint."
    : job?.kind === "scene-builder-analysis" && job.projectId === projectId && job.status === "failed"
      ? job.lastError ?? "The Scene Builder analysis Run failed before it reached the next checkpoint."
      : "The analysis diagnostic was still marked running, but no active orchestrated Scene Builder Run was found.";
  return await settleSceneBuilderAnalysisDiagnostic(projectId, batchId, "failed", message) ?? diagnostic;
}

/** Operational progress only: model output stays in the private diagnostic ledger. */
export async function GET(_request: NextRequest, { params }: Ctx): Promise<Response> {
  const { projectId, batchId } = await params;
  if (!await getProject(projectId)) {
    return Response.json({ error: "Project not found." }, { status: 404 });
  }
  let diagnostic = await readSceneBuilderAnalysisDiagnostic(projectId, batchId);
  if (!diagnostic) {
    const startingJob = getJob(batchId);
    if (
      startingJob?.kind !== "scene-builder-analysis"
      || startingJob.projectId !== projectId
      || !["queued", "claimed", "running"].includes(startingJob.status)
    ) {
      return Response.json({ error: "Analysis batch has not reported its first checkpoint yet." }, { status: 404 });
    }
    const rawSources = Array.isArray(startingJob.payload.sources) ? startingJob.payload.sources : [];
    const progress: SceneBuilderAnalysisProgressV1 = {
      version: 1,
      batchId,
      status: "running",
      currentPhase: startingJob.status === "queued" ? "queued for model orchestration" : "preparing model resources",
      sources: rawSources.flatMap((value, index) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const source = value as Record<string, unknown>;
        if (typeof source.originalName !== "string" || typeof source.declaredRole !== "string") return [];
        return [{
          sourceIndex: index + 1,
          originalName: source.originalName,
          declaredRole: source.declaredRole,
        }];
      }),
      phases: [],
      createdAt: startingJob.createdAt,
      updatedAt: startingJob.updatedAt,
    };
    return Response.json(progress, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  diagnostic = await reconcileOrphanedAnalysis(projectId, batchId, diagnostic);
  return Response.json(projectProgress(diagnostic), {
    headers: { "Cache-Control": "no-store" },
  });
}

/** Stop the exact orchestrated Reference Pack analysis Run; reviewed project state remains unchanged. */
export async function DELETE(_request: NextRequest, { params }: Ctx): Promise<Response> {
  const { projectId, batchId } = await params;
  if (!await getProject(projectId)) {
    return Response.json({ error: "Project not found." }, { status: 404 });
  }
  let diagnostic = await readSceneBuilderAnalysisDiagnostic(projectId, batchId);
  if (!diagnostic) {
    const startingJob = getJob(batchId);
    if (
      startingJob?.kind !== "scene-builder-analysis"
      || startingJob.projectId !== projectId
      || !["queued", "claimed", "running"].includes(startingJob.status)
    ) {
      return Response.json({ error: "Analysis batch has not reported its first checkpoint yet." }, { status: 404 });
    }
    const stoppedAt = new Date().toISOString();
    const rawSources = Array.isArray(startingJob.payload.sources) ? startingJob.payload.sources : [];
    const rawScope = startingJob.payload.scope;
    const scope = rawScope && typeof rawScope === "object" && !Array.isArray(rawScope)
      && (rawScope as Record<string, unknown>).kind === "scene"
      && Number.isSafeInteger((rawScope as Record<string, unknown>).sceneNumber)
      && Number((rawScope as Record<string, unknown>).sceneNumber) > 0
      ? { kind: "scene" as const, sceneNumber: Number((rawScope as Record<string, unknown>).sceneNumber) }
      : { kind: "project" as const };
    diagnostic = {
      version: 1,
      batchId,
      projectId,
      scope,
      status: "stopped",
      currentPhase: "cancelled before the first analysis checkpoint",
      sources: rawSources.flatMap((value, index) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const source = value as Record<string, unknown>;
        if (typeof source.artifactId !== "string" || typeof source.originalName !== "string" || typeof source.declaredRole !== "string") return [];
        return [{
          sourceIndex: index + 1,
          artifactId: source.artifactId,
          originalName: source.originalName,
          declaredRole: source.declaredRole as SceneBuilderAnalysisDiagnosticV1["sources"][number]["declaredRole"],
        }];
      }),
      phases: [],
      createdAt: startingJob.createdAt,
      updatedAt: stoppedAt,
    };
    requestStopJob(startingJob.id);
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    updateJob(startingJob.id, {
      status: "stopped",
      lastError: null,
      result: { adoption: "not-applied", cancelled: true },
      finishedAt: stoppedAt,
    });
    return Response.json(projectProgress(diagnostic), {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (diagnostic.status !== "running") {
    return Response.json(projectProgress(diagnostic), {
      headers: { "Cache-Control": "no-store" },
    });
  }

  /*
   * `cancelSceneBuilderAnalysisTask(projectId, batchId)` stood here and did
   * nothing. Nothing has registered into that in-process map since the analysis
   * moved from the route into the durable worker, so it returned false on every
   * call. `requestStopJob` below is the real cancellation: the worker polls
   * `stopRequested` and aborts its own controller.
   */
  const job = getJob(batchId);
  if (job?.kind === "scene-builder-analysis" && job.projectId === projectId) {
    requestStopJob(job.id);
  }

  const stoppedAt = new Date().toISOString();
  const running = diagnostic.phases.findLast((phase) => phase.status === "running");
  if (running) {
    running.status = "stopped";
    running.completedAt = stoppedAt;
    running.error = "Cancelled by the producer.";
  }
  diagnostic.status = "stopped";
  diagnostic.currentPhase = `cancelled during ${diagnostic.currentPhase}`;
  diagnostic.updatedAt = stoppedAt;
  await saveSceneBuilderAnalysisDiagnostic(diagnostic);
  if (job?.kind === "scene-builder-analysis" && job.projectId === projectId) {
    updateJob(job.id, {
      status: "stopped",
      lastError: null,
      result: { adoption: "not-applied", cancelled: true },
      finishedAt: stoppedAt,
    });
  }
  return Response.json(projectProgress(diagnostic), {
    headers: { "Cache-Control": "no-store" },
  });
}
