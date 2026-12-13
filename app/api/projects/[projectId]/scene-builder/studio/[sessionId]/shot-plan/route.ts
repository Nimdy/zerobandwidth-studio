import { LTX_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import { projectBeatTimes } from "@/lib/projects/project-song";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  planSceneBuilderShotSlots,
  SceneBuilderStudioRefusalError,
  sceneBuilderTakeBudget,
} from "@/lib/projects/scene-builder-studio";
import type { SceneBuilderShotPlanningScopeV1, SceneBuilderShotPlanningV1 } from "@/lib/projects/scene-builder-studio-types";
import {
  activeSceneBuilderShotPlanJob,
  createSceneBuilderShotPlanJob,
  requestStopJob,
  updateJob,
} from "@/lib/projects/gpu-job-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { reconcileSceneBuilderShotPlanning } from "@/lib/projects/scene-builder-shot-plan-reconcile";
import {
  SceneBuilderShotPlanningBusyError,
  startSceneBuilderShotPlanning,
  updateSceneBuilderShotPlanning,
} from "@/lib/projects/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string; sessionId: string }> };

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function requestObject(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new SceneBuilderStudioRefusalError("Shot planning request must be valid JSON."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new SceneBuilderStudioRefusalError("Shot planning request must be an object.");
  return parsed as Record<string, unknown>;
}

function scopedScenes(
  scenes: Array<{ id: string; sceneNumber: number; title: string }>,
  body: Record<string, unknown>,
): SceneBuilderShotPlanningScopeV1 {
  const rawScope = body.scope;
  const scope = rawScope && typeof rawScope === "object" && !Array.isArray(rawScope)
    ? rawScope as Record<string, unknown>
    : { kind: "all" };
  const kind = scope.kind === "scene" || scope.kind === "batch" || scope.kind === "all" ? scope.kind : "all";
  if (kind === "scene") {
    const sceneId = typeof scope.sceneId === "string" ? scope.sceneId : "";
    const scene = scenes.find((value) => value.id === sceneId);
    if (!scene) throw new SceneBuilderStudioRefusalError("Choose a valid Scene for Shot planning.");
    return {
      kind,
      sceneIds: [scene.id],
      label: `Scene ${scene.sceneNumber} · ${scene.title}`,
    };
  }
  if (kind === "batch") {
    const count = Math.max(1, Math.min(6, Math.floor(Number(scope.count) || 1)));
    const selected = scenes.slice(0, count);
    if (!selected.length) throw new SceneBuilderStudioRefusalError("This Production Bible has no Scenes to plan.");
    return {
      kind,
      sceneIds: selected.map((scene) => scene.id),
      label: `First ${selected.length} Scene${selected.length === 1 ? "" : "s"}`,
    };
  }
  return {
    kind: "all",
    sceneIds: scenes.map((scene) => scene.id),
    label: `All ${scenes.length} Scene${scenes.length === 1 ? "" : "s"}`,
  };
}

/** Admit semantic planning to the durable worker lane; Style Proof adoption is a hard prerequisite. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const raw = await request.text();
  let body: Record<string, unknown>;
  try {
    body = requestObject(raw);
  } catch (error) {
    if (error instanceof SceneBuilderStudioRefusalError) return json({ error: error.message }, 400);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a Shot planning request failed", error);
    return json({ error: "Invalid Shot planning request." }, 400);
  }
  const { projectId, sessionId } = await params;
  const project = await reconcileSceneBuilderShotPlanning(projectId);
  const session = project?.sceneBuilderStudio?.sessions.find((value) => value.id === sessionId);
  if (!project || !session) return json({ error: "Scene Builder session not found." }, 404);
  const selection = session.selectedStyle;
  const proof = session.adoptedStyleProof;
  const style = selection
    ? session.styleConcepts.find((value) => value.id === selection.conceptId && value.sha256 === selection.conceptSha256)
    : null;
  if (!style || !proof) return json({ error: "Approve one receipt-bound Style Proof before planning Shots." }, 409);
  const active = activeSceneBuilderShotPlanJob(projectId, sessionId);
  if (active) {
    ensureGpuJobWorker();
    return json({ project, planningJobId: active.id, status: active.status }, 202);
  }
  const runId = randomUUID();
  try {
    const slots = planSceneBuilderShotSlots(
      session.scenes,
      // The take budget follows the project's LTX package: cutting a 2.5 project
      // at the 2.3 engine's fixed take would invent a limit it does not have.
      sceneBuilderTakeBudget(LTX_PACKAGE_ID),
      /* Same derivation the worker uses, so a plan previewed here and a plan
       * built there cannot land on different seconds. */
      projectBeatTimes(project),
    );
    const eligibleScenes = session.scenes.filter((scene) => slots.some((slot) => slot.sceneId === scene.id));
    const planningScope = scopedScenes(eligibleScenes, body);
    const sceneIdSet = new Set(planningScope.sceneIds);
    const scopedSlots = slots.filter((slot) => sceneIdSet.has(slot.sceneId));
    const plannedScenes = eligibleScenes.filter((scene) => sceneIdSet.has(scene.id));
    if (!plannedScenes.length || !scopedSlots.length) return json({ error: "Choose at least one Scene with valid LTX Shot slots." }, 400);
    const startedAt = new Date().toISOString();
    const sceneCheckpoints = plannedScenes.map((scene) => ({
      sceneId: scene.id,
      sceneNumber: scene.sceneNumber,
      title: scene.title,
      status: "pending" as const,
      shotSlots: scopedSlots.filter((slot) => slot.sceneId === scene.id).length,
    }));
    const progress: SceneBuilderShotPlanningV1 = {
      version: 1,
      id: runId,
      status: "planning",
      phase: "queued",
      totalScenes: plannedScenes.length,
      completedScenes: 0,
      plannedShots: 0,
      currentSceneNumber: plannedScenes[0]?.sceneNumber,
      currentSceneTitle: plannedScenes[0]?.title,
      sceneCheckpoints,
      scope: planningScope,
      startedAt,
      updatedAt: startedAt,
    };
    const planningProject = await startSceneBuilderShotPlanning({
      projectId,
      sessionId,
      expectedSourceSetSha256: session.sourceSetSha256,
      expectedStyleConceptSha256: style.sha256,
      expectedStyleProofRunId: proof.runId,
      expectedStyleProofArtifactSha256: proof.artifactSha256,
      progress,
    });
    if (!planningProject) return json({ error: "Project not found." }, 404);
    createSceneBuilderShotPlanJob({
      id: runId,
      projectId,
      sessionId,
      sourceSetSha256: session.sourceSetSha256,
      styleConceptSha256: style.sha256,
      styleProofRunId: proof.runId,
      styleProofArtifactSha256: proof.artifactSha256,
      sceneIds: planningScope.sceneIds,
      scopeLabel: planningScope.label,
    });
    ensureGpuJobWorker();
    return json({ project: planningProject, planningJobId: runId, status: "queued" }, 202);
  } catch (error) {
    /* A refusal names itself; any other failure's text can name host paths, so it goes to the server log and the
     * Run, the planning record and the answer carry a fixed sentence. */
    const refused = error instanceof SceneBuilderStudioRefusalError || error instanceof SceneBuilderShotPlanningBusyError;
    if (!refused) console.error("Admitting Scene Builder Shot planning failed", error);
    const message = refused ? (error as Error).message : "Shot planning failed.";
    updateJob(runId, { status: "failed", lastError: message, finishedAt: new Date().toISOString() });
    await updateSceneBuilderShotPlanning({
      projectId,
      sessionId,
      runId,
      patch: {
        status: "failed",
        phase: "failed",
        error: message,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    }).catch(() => null);
    return json(
      { error: message },
      error instanceof SceneBuilderShotPlanningBusyError ? 409 : 422,
    );
  }
}

/** Request a real durable stop; the worker aborts the active VLM request through its run signal. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId, sessionId } = await params;
  const project = await reconcileSceneBuilderShotPlanning(projectId);
  if (!project?.sceneBuilderStudio?.sessions.some((value) => value.id === sessionId)) {
    return json({ error: "Scene Builder session not found." }, 404);
  }
  const job = activeSceneBuilderShotPlanJob(projectId, sessionId);
  if (!job) return json({ project, stopped: false });
  requestStopJob(job.id);
  await updateSceneBuilderShotPlanning({
    projectId,
    sessionId,
    runId: job.id,
    patch: {
      status: "failed",
      phase: "failed",
      error: "Shot planning cancellation requested. No Shots, keyframes, or videos were created.",
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }).catch(() => null);
  ensureGpuJobWorker();
  return json({ project: await reconcileSceneBuilderShotPlanning(projectId), stopped: true, planningJobId: job.id });
}
