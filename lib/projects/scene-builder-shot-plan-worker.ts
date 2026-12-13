import "server-only";
import { LTX_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import { randomUUID } from "node:crypto";
import {
  parseSceneBuilderShotSemantics,
  planSceneBuilderShotSlots,
  sceneBuilderTakeBudget,
} from "@/lib/projects/scene-builder-studio";
import { SCENE_BUILDER_VLM_MODEL, SceneBuilderVisionError, planSceneBuilderShotSemantics } from "@/lib/projects/scene-builder-vision";
import { ensureSceneBuilderVlmReady } from "@/lib/projects/scene-builder-vlm-service";
import { awaitSceneBuilderHeavySlot } from "@/lib/projects/scene-builder-heavy-slot";
import { startHeavyGpuLeaseHeartbeat, type HeavyGpuLease } from "@/lib/projects/gpu-busy";
import type { SceneBuilderShotPlanningV1, SceneBuilderShotPlanV1 } from "@/lib/projects/scene-builder-studio-types";
import {
  commitSceneBuilderShotPlan,
  getProject,
  startSceneBuilderShotPlanning,
  updateSceneBuilderShotPlanning,
} from "@/lib/projects/store";
import { logActivity } from "@/lib/projects/activity";
import { projectBeatTimes } from "@/lib/projects/project-song";
import {
  currentWorkerGeneration,
  getJob,
  heartbeatJob,
  ownsActiveJobLease,
  updateJobStrict,
  type JobRecord,
  type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";

function now(): string {
  return new Date().toISOString();
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Scene Builder Shot planning Run is missing ${label}.`);
  return value;
}

function sha(value: unknown, label: string): string {
  const candidate = text(value, label);
  if (!/^[0-9a-f]{64}$/.test(candidate)) throw new Error(`Scene Builder Shot planning Run has invalid ${label}.`);
  return candidate;
}

function textArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`Scene Builder Shot planning Run is missing ${label}.`);
  const out = value.map((item) => text(item, label));
  if (!out.length) throw new Error(`Scene Builder Shot planning Run requires at least one ${label}.`);
  return out;
}

function visionStatus(error: unknown): "failed" | "stopped" {
  return error instanceof SceneBuilderVisionError && error.code === "cancelled" ? "stopped" : "failed";
}

function checkpointScenes(
  scenes: Array<{ id: string; sceneNumber: number; title: string }>,
  slots: Array<{ sceneId: string }>,
  active: { sceneId: string; completedScenes: number; phase: "planning-scene" | "scene-completed"; updatedAt: string } | null,
): SceneBuilderShotPlanningV1["sceneCheckpoints"] {
  return scenes.map((scene, index) => ({
    sceneId: scene.id,
    sceneNumber: scene.sceneNumber,
    title: scene.title,
    status: index < (active?.completedScenes ?? 0)
      ? "completed"
      : active?.sceneId === scene.id && active.phase === "planning-scene"
        ? "planning"
        : "pending",
    shotSlots: slots.filter((slot) => slot.sceneId === scene.id).length,
    updatedAt: active?.sceneId === scene.id ? active.updatedAt : undefined,
  }));
}

export async function runSceneBuilderShotPlanJob(
  job: JobRecord,
  fence: StrictJobWriteFence,
  options: { leaseMs: number; heartbeatMs: number },
): Promise<void> {
  if (job.kind !== "scene-builder-shot-plan") return;
  const abort = new AbortController();
  const sessionId = text(job.payload.sessionId, "sessionId");
  const expectedSourceSetSha256 = sha(job.payload.sourceSetSha256, "sourceSetSha256");
  const expectedStyleConceptSha256 = sha(job.payload.styleConceptSha256, "styleConceptSha256");
  const expectedStyleProofRunId = text(job.payload.styleProofRunId, "styleProofRunId");
  const expectedStyleProofArtifactSha256 = sha(job.payload.styleProofArtifactSha256, "styleProofArtifactSha256");
  const expectedSceneIds = textArray(job.payload.sceneIds, "sceneIds");
  const scopeLabel = text(job.payload.scopeLabel, "scopeLabel");
  const assertLive = () => {
    if (
      currentWorkerGeneration(fence.workerName) !== fence.generation
      || !ownsActiveJobLease(job.id, fence)
      || getJob(job.id)?.stopRequested
    ) {
      abort.abort();
      throw new SceneBuilderVisionError("cancelled", "Scene Builder Shot planning was cancelled or detached from the active worker.");
    }
  };
  let heavySlot: HeavyGpuLease | null = null;
  let heavySlotHeartbeat: ReturnType<typeof startHeavyGpuLeaseHeartbeat> | null = null;
  const heartbeat = setInterval(() => {
    heartbeatJob(job.id, fence.workerName, fence.owner, fence.generation, options.leaseMs);
    if (
      currentWorkerGeneration(fence.workerName) !== fence.generation
      || !ownsActiveJobLease(job.id, fence)
      || getJob(job.id)?.stopRequested
    ) {
      abort.abort();
    }
  }, options.heartbeatMs);
  try {
    const runningAt = now();
    if (!updateJobStrict(job.id, { status: "running", startedAt: job.startedAt ?? runningAt }, fence)) return;
    const project = await getProject(job.projectId);
    const session = project?.sceneBuilderStudio?.sessions.find((value) => value.id === sessionId);
    if (!project || !session) throw new Error("Scene Builder session not found.");
    const proof = session.adoptedStyleProof;
    const style = session.selectedStyle
      ? session.styleConcepts.find((value) => value.id === session.selectedStyle?.conceptId && value.sha256 === session.selectedStyle?.conceptSha256)
      : null;
    if (!style || !proof) throw new Error("Approve one receipt-bound Style Proof before planning Shots.");
    if (
      session.sourceSetSha256 !== expectedSourceSetSha256
      || style.sha256 !== expectedStyleConceptSha256
      || proof.runId !== expectedStyleProofRunId
      || proof.artifactSha256 !== expectedStyleProofArtifactSha256
    ) {
      throw new Error("The approved style or Style Proof changed before Shot planning started.");
    }
    // The take budget follows the project's LTX package: a 2.5 project holds 10s,
    // so cutting it at the 2.3 engine's fixed take would invent a limit it does not have.
    const ltxPackageId = LTX_PACKAGE_ID;
    const takeBudget = sceneBuilderTakeBudget(ltxPackageId);
    /* Cuts land on the artist's beat grid when the project has one; with no
     * typed tempo this is [] and the planner divides evenly, as it always has. */
    const slots = planSceneBuilderShotSlots(session.scenes, takeBudget, projectBeatTimes(project));
    const expectedSceneIdSet = new Set(expectedSceneIds);
    const scopedSlots = slots.filter((slot) => expectedSceneIdSet.has(slot.sceneId));
    const plannedScenes = session.scenes.filter((scene) => expectedSceneIdSet.has(scene.id) && scopedSlots.some((slot) => slot.sceneId === scene.id));
    if (!plannedScenes.length || !scopedSlots.length) throw new Error("The selected Shot planning scope no longer resolves to any valid Scene slots.");
    const sceneCheckpoints = checkpointScenes(plannedScenes, scopedSlots, null);
    const progress: SceneBuilderShotPlanningV1 = {
      version: 1,
      id: job.id,
      status: "planning",
      phase: "preparing-model",
      totalScenes: plannedScenes.length,
      completedScenes: 0,
      plannedShots: 0,
      currentSceneNumber: plannedScenes[0]?.sceneNumber,
      currentSceneTitle: plannedScenes[0]?.title,
      sceneCheckpoints,
      scope: {
        kind: expectedSceneIds.length === session.scenes.length ? "all" : expectedSceneIds.length === 1 ? "scene" : "batch",
        sceneIds: expectedSceneIds,
        label: scopeLabel,
      },
      startedAt: runningAt,
      updatedAt: runningAt,
    };
    await startSceneBuilderShotPlanning({
      projectId: job.projectId,
      sessionId,
      expectedSourceSetSha256,
      expectedStyleConceptSha256,
      expectedStyleProofRunId,
      expectedStyleProofArtifactSha256,
      progress,
    });
    assertLive();
    /*
     * WAIT for the shared heavy slot; never refuse it. Same reasoning as the
     * analysis worker: this job is already queued and claimed, so contention is
     * a reason to hold rather than to fail the producer's planning run.
     */
    heavySlot = await awaitSceneBuilderHeavySlot({
      jobId: job.id,
      label: "Scene Builder · semantic Shot planning",
      fence,
      assertLive,
      onWaiting: async (holder) => {
        await updateSceneBuilderShotPlanning({
          projectId: job.projectId,
          sessionId,
          runId: job.id,
          patch: {
            status: "planning",
            phase: "preparing-model",
            currentSceneTitle: `waiting for the workstation · ${holder}`,
            updatedAt: now(),
          },
        }).catch(() => undefined);
      },
    });
    heavySlotHeartbeat = startHeavyGpuLeaseHeartbeat(heavySlot);
    const vlm = await ensureSceneBuilderVlmReady("semantic Shot planning");
    if (!vlm.ok) throw new Error(vlm.body.error);
    assertLive();
    const semantics = await planSceneBuilderShotSemantics({
      scenes: session.scenes,
      slots: scopedSlots,
      style,
      signal: abort.signal,
      onProgress: async (next) => {
        assertLive();
        const checkpointAt = now();
        await updateSceneBuilderShotPlanning({
          projectId: job.projectId,
          sessionId,
          runId: job.id,
          patch: {
            status: "planning",
            phase: "planning-scene",
            totalScenes: next.totalScenes,
            completedScenes: next.completedScenes,
            plannedShots: next.plannedShots,
            currentSceneNumber: next.scene.sceneNumber,
            currentSceneTitle: next.scene.title,
            sceneCheckpoints: checkpointScenes(plannedScenes, scopedSlots, {
              sceneId: next.scene.id,
              completedScenes: next.completedScenes,
              phase: next.phase,
              updatedAt: checkpointAt,
            }),
            updatedAt: checkpointAt,
          },
        });
      },
    });
    assertLive();
    await updateSceneBuilderShotPlanning({
      projectId: job.projectId,
      sessionId,
      runId: job.id,
      patch: {
        status: "planning",
        phase: "assembling-plan",
        completedScenes: plannedScenes.length,
        currentSceneNumber: undefined,
        currentSceneTitle: undefined,
        sceneCheckpoints: checkpointScenes(plannedScenes, scopedSlots, {
          sceneId: plannedScenes[plannedScenes.length - 1]?.id ?? "",
          completedScenes: plannedScenes.length,
          phase: "scene-completed",
          updatedAt: now(),
        }),
        updatedAt: now(),
      },
    });
    const items = parseSceneBuilderShotSemantics({
      raw: semantics,
      slots: scopedSlots,
      scenes: session.scenes,
      style,
      analysis: null,
      projectKind: project.kind,
    });
    const warnings: string[] = [];
    // Items and locations stopped being declared planning facts with #57 --
    // they are prompt words now and block nothing. Scene LOOKS still can.
    if (Object.keys(project.sceneLooks ?? {}).length > 0) {
      warnings.push("Canvas Looks remain declared planning facts; current keyframe Recipes may block until a composite Recipe is qualified.");
    }
    const createdAt = now();
    const plan: SceneBuilderShotPlanV1 = {
      version: 1,
      id: randomUUID(),
      sourceSetSha256: session.sourceSetSha256,
      styleConceptSha256: style.sha256,
      styleProofRunId: proof.runId,
      styleProofArtifactSha256: proof.artifactSha256,
      planner: { kind: "local-cpu-vlm", model: SCENE_BUILDER_VLM_MODEL, timingPolicy: "semantic-ltx25-v1" },
      items,
      warnings,
      createdAt,
    };
    const updated = await commitSceneBuilderShotPlan({ projectId: job.projectId, sessionId, plan, planningRunId: job.id });
    if (!updated) throw new Error("Project disappeared before Shot planning could be committed.");
    await logActivity(job.projectId, "scene", `Scene Builder planned ${scopeLabel}: ${items.length} semantic sovereign-LTX Shot${items.length === 1 ? "" : "s"} · no render queued`, "info");
    updateJobStrict(job.id, {
      status: "succeeded",
      result: { adoption: "applied", sessionId, shotPlanId: plan.id, shotCount: items.length },
      finishedAt: createdAt,
    }, fence);
  } catch (error) {
    const status = visionStatus(error);
    const message = error instanceof Error ? error.message : "Scene Builder Shot planning failed.";
    await updateSceneBuilderShotPlanning({
      projectId: job.projectId,
      sessionId,
      runId: job.id,
      patch: {
        status: "failed",
        phase: "failed",
        error: status === "stopped" ? "Shot planning was cancelled. No Shots, keyframes, or videos were created." : message,
        completedAt: now(),
        updatedAt: now(),
      },
    }).catch(() => null);
    updateJobStrict(job.id, {
      status,
      lastError: status === "stopped" ? null : message,
      result: { adoption: "not-applied", cancelled: status === "stopped", error: status === "stopped" ? null : message },
      finishedAt: now(),
    }, fence);
  } finally {
    clearInterval(heartbeat);
    heavySlotHeartbeat?.stop();
    // Release on EVERY exit path, including a throw: a leaked slot blocks every
    // render on the rig until its 20-minute self-expiry.
    heavySlot?.release();
  }
}
