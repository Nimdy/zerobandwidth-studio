import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SceneBuilderImageTypeError, sceneBuilderImageExtension, type SceneBuilderScope } from "@/lib/projects/scene-builder";
import { SceneBuilderStudioRefusalError } from "@/lib/projects/scene-builder-studio";
import type { SceneBuilderReferenceRole } from "@/lib/projects/scene-builder-studio-types";
import {
  sceneBuilderVlmHostMemory,
  sceneBuilderVisionAvailable,
} from "@/lib/projects/scene-builder-vision";
import {
  saveSceneBuilderAnalysisDiagnostic,
  saveSceneBuilderSource,
  readSceneBuilderSource,
  settleSceneBuilderAnalysisDiagnostic,
  type SceneBuilderAnalysisDiagnosticV1,
} from "@/lib/projects/scene-builder-files";
import {
  activeSceneBuilderAnalysisJob,
  createSceneBuilderAnalysisJob,
  updateJob,
} from "@/lib/projects/gpu-job-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { getProject } from "@/lib/projects/store";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;
const MAX_SOURCES = 6;
const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROLES = new Set<SceneBuilderReferenceRole>([
  "series-style-bible",
  "project-storyboard",
  "scene-board",
  "visual-style-reference",
  "other-planning-evidence",
]);

type Ctx = { params: Promise<{ projectId: string }> };

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function sourceExtension(mediaType: "image/png" | "image/jpeg" | "image/webp"): "png" | "jpg" | "webp" {
  return mediaType === "image/png" ? "png" : mediaType === "image/webp" ? "webp" : "jpg";
}

function selectedSceneRange(project: NonNullable<Awaited<ReturnType<typeof getProject>>>, sceneNumber: number) {
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const targets = ordered.filter((shot) => shot.sceneNumber === sceneNumber);
  if (!targets.length) return null;
  const timed = targets.filter((shot) => shot.audioStart != null && shot.audioEnd != null);
  if (timed.length === targets.length) {
    return {
      start: Math.min(...timed.map((shot) => shot.audioStart as number)),
      end: Math.max(...timed.map((shot) => shot.audioEnd as number)),
    };
  }
  const first = ordered.findIndex((shot) => shot.sceneNumber === sceneNumber);
  const start = ordered.slice(0, first).reduce((sum, shot) => sum + shot.durationSeconds, 0);
  return { start, end: start + targets.reduce((sum, shot) => sum + shot.durationSeconds, 0) };
}

/** Read VLM readiness without opening a durable Run or changing project state. */
export async function GET(request: NextRequest, { params }: Ctx) {
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  const { projectId } = await params;
  if (!await getProject(projectId)) return json({ error: "Project not found." }, 404);
  const running = await sceneBuilderVisionAvailable();
  const memory = sceneBuilderVlmHostMemory();
  return json({
    service: {
      id: "vlm",
      name: "Scene Builder VLM",
      running,
      port: 8091,
      requiredFor: "Production Bible analysis",
      startup: "Scene Builder prepares it through the System service manager when you analyze.",
      autoPreparedOnAnalyze: true,
      hostMemory: memory,
    },
  });
}

/** Admit a producer-declared Production Bible analysis to the durable worker lane. */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a batch is up to 60 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return json({ error: "Project not found." }, 404);

  const orphan = activeSceneBuilderAnalysisJob(projectId);
  if (orphan) {
    const message = "A previous Scene Builder analysis Run was still active when a new analysis was requested.";
    updateJob(orphan.id, {
      status: "failed",
      lastError: message,
      result: { adoption: "not-applied", reconciliation: "superseded-by-new-analysis" },
      finishedAt: new Date().toISOString(),
    });
    await settleSceneBuilderAnalysisDiagnostic(projectId, orphan.id, "failed", message).catch(() => undefined);
  }

  const form = await request.formData().catch(() => null);
  const files = (form?.getAll("files") ?? []).filter((value): value is File => value instanceof File);
  const roleValues = (form?.getAll("roles") ?? []).map(String);
  if (!files.length || files.length > MAX_SOURCES || files.length !== roleValues.length) {
    return json({ error: `Choose 1–${MAX_SOURCES} images and assign one role to each.` }, 400);
  }
  if (files.some((file) => file.size <= 0 || file.size > MAX_SOURCE_BYTES)) {
    return json({ error: "Each Production Bible image must be between 1 byte and 15 MB." }, 413);
  }
  const roles = roleValues.map((value) => ROLES.has(value as SceneBuilderReferenceRole)
    ? value as SceneBuilderReferenceRole
    : null);
  if (roles.some((role) => role === null)) return json({ error: "Production Bible contains an unsupported source role." }, 400);

  let scope: SceneBuilderScope = { kind: "project" };
  if (form?.get("scope") === "scene") {
    const sceneNumber = Number(form.get("sceneNumber"));
    const range = Number.isInteger(sceneNumber) && sceneNumber > 0
      ? selectedSceneRange(project, sceneNumber)
      : null;
    if (!range) return json({ error: "Select an existing Scene to replace." }, 400);
    scope = { kind: "scene", sceneNumber, ...range };
  }

  const baseSessionId = String(form?.get("baseSessionId") ?? "").trim();
  const baseSession = baseSessionId
    ? project.sceneBuilderStudio?.sessions.find((session) => session.id === baseSessionId)
    : null;
  if (baseSessionId && !baseSession) {
    return json({ error: "The Production Bible revision source session was not found." }, 404);
  }
  if (
    baseSession
    && (
      baseSession.scope.kind !== scope.kind
      || (scope.kind === "scene" && baseSession.scope.kind === "scene" && baseSession.scope.sceneNumber !== scope.sceneNumber)
    )
  ) {
    return json({ error: "A Production Bible revision must keep the source session scope." }, 409);
  }

  const existingSources = baseSession?.sources ?? [];
  if (existingSources.length + files.length > MAX_SOURCES) {
    return json({ error: `The expanded Production Bible cannot exceed ${MAX_SOURCES} sources.` }, 413);
  }
  if (existingSources.reduce((sum, source) => sum + source.byteLength, 0) + files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
    return json({ error: "The complete Production Bible must be 60 MB or smaller." }, 413);
  }

  const combinedRoles = [
    ...existingSources.map((source) => source.declaredRole),
    ...(roles as SceneBuilderReferenceRole[]),
  ];
  const projectBoardCount = combinedRoles.filter((role) => role === "project-storyboard").length;
  const sceneBoardCount = combinedRoles.filter((role) => role === "scene-board").length;
  if (scope.kind === "project" && (projectBoardCount !== 1 || sceneBoardCount !== 0)) {
    return json({ error: "A whole-project batch requires exactly one Project storyboard / timing board. Style bibles and visual references may accompany it, but cannot own timing." }, 400);
  }
  if (scope.kind === "project" && !combinedRoles.includes("series-style-bible")) {
    return json({ error: "A whole-project Production Bible requires one Series style bible source before analysis." }, 400);
  }
  if (scope.kind === "scene" && projectBoardCount + sceneBoardCount !== 1) {
    return json({ error: "A Scene replacement batch requires exactly one Scene board or Project storyboard as its timing authority." }, 400);
  }

  const requestedBatchId = String(form?.get("batchId") ?? "").trim();
  if (requestedBatchId && !BATCH_ID.test(requestedBatchId)) {
    return json({ error: "Invalid Scene Builder analysis batch id." }, 400);
  }
  const batchId = requestedBatchId || randomUUID();

  try {
    const preserved = await Promise.all(existingSources.map(async (source) => {
      const extension = sourceExtension(source.mediaType);
      const bytes = await readSceneBuilderSource(projectId, source.artifactId, extension);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (sha256 !== source.sha256 || bytes.byteLength !== source.byteLength) {
        throw new SceneBuilderStudioRefusalError(`Preserved Production Bible source ${source.originalName} failed byte-identity verification.`);
      }
      return {
        bytes,
        extension,
        sha256,
        declaredRole: source.declaredRole,
        originalName: source.originalName,
        mediaType: source.mediaType,
      };
    }));
    const added = await Promise.all(files.map(async (file, index) => {
      const bytes = Buffer.from(await file.arrayBuffer());
      const extension = sceneBuilderImageExtension(file.type, bytes);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return {
        bytes,
        extension,
        sha256,
        declaredRole: roles[index]!,
        originalName: file.name.slice(0, 240) || `reference-${index + 1}.${extension}`,
        mediaType: extension === "png" ? "image/png" as const : extension === "webp" ? "image/webp" as const : "image/jpeg" as const,
      };
    }));
    const prepared = [...preserved, ...added];
    const duplicate = prepared.find((source, index) => prepared.findIndex((candidate) => candidate.sha256 === source.sha256) !== index);
    if (duplicate) return json({ error: `${duplicate.originalName} duplicates another Production Bible image.` }, 409);

    for (const source of prepared) {
      await saveSceneBuilderSource(projectId, source.sha256, source.extension, source.bytes);
    }

    const startedAt = new Date().toISOString();
    const diagnostic: SceneBuilderAnalysisDiagnosticV1 = {
      version: 1,
      batchId,
      projectId,
      scope: scope.kind === "scene" ? { kind: "scene", sceneNumber: scope.sceneNumber } : { kind: "project" },
      status: "running",
      currentPhase: "queued for model orchestration",
      sources: prepared.map((source, index) => ({
        sourceIndex: index + 1,
        artifactId: source.sha256,
        originalName: source.originalName,
        declaredRole: source.declaredRole,
      })),
      phases: [],
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);

    createSceneBuilderAnalysisJob({
      id: batchId,
      projectId,
      scope,
      sources: prepared.map((source) => ({
        artifactId: source.sha256,
        originalName: source.originalName,
        declaredRole: source.declaredRole,
        extension: source.extension,
        mediaType: source.mediaType,
        byteLength: source.bytes.byteLength,
      })),
    });
    ensureGpuJobWorker();
    return json({ batchId }, 202);
  } catch (error) {
    /* A refusal names itself; any other failure's text can name host paths, so it goes to the server log. */
    const refused = error instanceof SceneBuilderStudioRefusalError || error instanceof SceneBuilderImageTypeError;
    const active = error instanceof Error && error.message === "ACTIVE_JOB_EXISTS";
    if (!refused && !active) console.error(`Production Bible analysis admission failed (batch ${batchId})`, error);
    const message = refused || active ? (error as Error).message : "the analysis could not be queued";
    const status = active ? 409 : 500;
    await settleSceneBuilderAnalysisDiagnostic(projectId, batchId, "failed", message).catch(() => undefined);
    return json({
      error: message === "ACTIVE_JOB_EXISTS"
        ? "A Scene Builder analysis is already queued or running for this project."
        : `Production Bible analysis could not be admitted (batch ${batchId}): ${message}`,
      batchId,
      phase: "admission",
    }, status);
  }
}
