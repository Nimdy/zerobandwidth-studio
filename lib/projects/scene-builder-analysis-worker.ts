import "server-only";
import { createHash, randomUUID } from "node:crypto";
import {
  assembleSceneBuilderStudioExtraction,
  parseSceneBuilderSourceArtJson,
  parseSceneBuilderTimingJson,
  sceneBuilderSourceSetSha256,
  type SceneBuilderSourceArtAnalysis,
} from "@/lib/projects/scene-builder-studio";
import type {
  SceneBuilderReferenceRole,
  SceneBuilderStudioSessionV1,
} from "@/lib/projects/scene-builder-studio-types";
import {
  SCENE_BUILDER_VLM_MODEL,
  SceneBuilderVisionError,
  inspectSceneBuilderSourceArt,
  inspectSceneBuilderTimingSource,
  synthesizeSceneBuilderArtDirection,
} from "@/lib/projects/scene-builder-vision";
import { ensureSceneBuilderVlmReady } from "@/lib/projects/scene-builder-vlm-service";
import { awaitSceneBuilderHeavySlot } from "@/lib/projects/scene-builder-heavy-slot";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { startHeavyGpuLeaseHeartbeat, type HeavyGpuLease } from "@/lib/projects/gpu-busy";
import {
  readSceneBuilderSource,
  saveSceneBuilderAnalysisDiagnostic,
  settleSceneBuilderAnalysisDiagnostic,
  type SceneBuilderAnalysisDiagnosticV1,
} from "@/lib/projects/scene-builder-files";
import {
  currentWorkerGeneration,
  getJob,
  heartbeatJob,
  ownsActiveJobLease,
  updateJobStrict,
  type JobRecord,
  type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";
import { commitSceneBuilderStudioSession, getProject } from "@/lib/projects/store";
import { logActivity } from "@/lib/projects/activity";
import { MAX_VIDEO_SECONDS } from "@/lib/projects/presets";
import type { SceneBuilderScope } from "@/lib/projects/scene-builder";

function now(): string {
  return new Date().toISOString();
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sourceRole(value: unknown): SceneBuilderReferenceRole {
  if (
    value === "series-style-bible"
    || value === "project-storyboard"
    || value === "scene-board"
    || value === "visual-style-reference"
    || value === "other-planning-evidence"
  ) return value;
  throw new Error("Scene Builder analysis Run contains an unsupported source role.");
}

function mediaType(value: unknown): "image/png" | "image/jpeg" | "image/webp" {
  if (value === "image/png" || value === "image/jpeg" || value === "image/webp") return value;
  throw new Error("Scene Builder analysis Run contains an unsupported source media type.");
}

function extension(value: unknown): "png" | "jpg" | "webp" {
  if (value === "png" || value === "jpg" || value === "webp") return value;
  throw new Error("Scene Builder analysis Run contains an unsupported source extension.");
}

function scopeFromPayload(value: unknown): SceneBuilderScope {
  if (!isObject(value)) throw new Error("Scene Builder analysis Run has no scope.");
  if (value.kind === "project") return { kind: "project" };
  if (
    value.kind === "scene"
    && Number.isSafeInteger(value.sceneNumber)
    && (value.sceneNumber as number) > 0
    && typeof value.start === "number"
    && Number.isFinite(value.start)
    && typeof value.end === "number"
    && Number.isFinite(value.end)
    && value.end > value.start
  ) {
    return {
      kind: "scene",
      sceneNumber: value.sceneNumber as number,
      start: value.start,
      end: value.end,
    };
  }
  throw new Error("Scene Builder analysis Run has an invalid scope.");
}

function payloadSources(job: JobRecord): Array<{
  artifactId: string;
  originalName: string;
  declaredRole: SceneBuilderReferenceRole;
  extension: "png" | "jpg" | "webp";
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  byteLength: number;
}> {
  const raw = Array.isArray(job.payload.sources) ? job.payload.sources : [];
  if (!raw.length) throw new Error("Scene Builder analysis Run has no frozen sources.");
  return raw.map((value) => {
    if (!isObject(value)) throw new Error("Scene Builder analysis Run has malformed source evidence.");
    const artifactId = typeof value.artifactId === "string" ? value.artifactId : "";
    const originalName = typeof value.originalName === "string" ? value.originalName : "";
    const byteLength = Number(value.byteLength);
    if (!/^[0-9a-f]{64}$/.test(artifactId) || !originalName || !Number.isSafeInteger(byteLength) || byteLength <= 0) {
      throw new Error("Scene Builder analysis Run has invalid frozen source identity.");
    }
    return {
      artifactId,
      originalName,
      declaredRole: sourceRole(value.declaredRole),
      extension: extension(value.extension),
      mediaType: mediaType(value.mediaType),
      byteLength,
    };
  });
}

function visionStatus(error: unknown): "failed" | "stopped" {
  return error instanceof SceneBuilderVisionError && error.code === "cancelled" ? "stopped" : "failed";
}

export async function runSceneBuilderAnalysisJob(
  job: JobRecord,
  fence: StrictJobWriteFence,
  options: { leaseMs: number; heartbeatMs: number },
): Promise<void> {
  if (job.kind !== "scene-builder-analysis") return;
  let activePhase = "queued for model orchestration";
  let diagnostic: SceneBuilderAnalysisDiagnosticV1 | null = null;
  let heavySlot: HeavyGpuLease | null = null;
  let heavySlotHeartbeat: ReturnType<typeof startHeavyGpuLeaseHeartbeat> | null = null;
  const abort = new AbortController();
  const assertLive = () => {
    if (
      currentWorkerGeneration(fence.workerName) !== fence.generation
      || !ownsActiveJobLease(job.id, fence)
      || getJob(job.id)?.stopRequested
    ) {
      abort.abort();
      throw new SceneBuilderVisionError("cancelled", "Scene Builder analysis was cancelled or detached from the active worker.");
    }
  };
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
    const sources = payloadSources(job);
    const scope = scopeFromPayload(job.payload.scope);
    const running = updateJobStrict(job.id, { status: "running", startedAt: job.startedAt ?? now() }, fence);
    if (!running) return;
    const startedAt = now();
    diagnostic = {
      version: 1,
      batchId: job.id,
      projectId: job.projectId,
      scope: scope.kind === "scene" ? { kind: "scene", sceneNumber: scope.sceneNumber } : { kind: "project" },
      status: "running",
      currentPhase: activePhase,
      sources: sources.map((source, index) => ({
        sourceIndex: index + 1,
        artifactId: source.artifactId,
        originalName: source.originalName,
        declaredRole: source.declaredRole,
      })),
      phases: [],
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    assertLive();

    activePhase = "preparing model resources";
    diagnostic.currentPhase = activePhase;
    diagnostic.updatedAt = now();
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    /*
     * WAIT for the shared heavy slot; never refuse it. This job is already in
     * the queue, so contention is a reason to hold, not to fail -- and the VLM
     * competes for HOST RAM with a running render. Held from here until the
     * `finally`, which spans every VLM phase below.
     */
    heavySlot = await awaitSceneBuilderHeavySlot({
      jobId: job.id,
      label: "Scene Builder · Reference Pack analysis",
      fence,
      assertLive,
      onWaiting: async (holder) => {
        const waitingPhase = `waiting for the workstation · ${holder}`;
        if (!diagnostic || activePhase === waitingPhase) return;
        activePhase = waitingPhase;
        diagnostic.currentPhase = activePhase;
        diagnostic.updatedAt = now();
        await saveSceneBuilderAnalysisDiagnostic(diagnostic).catch(() => undefined);
      },
    });
    heavySlotHeartbeat = startHeavyGpuLeaseHeartbeat(heavySlot);
    if (activePhase !== "preparing model resources") {
      activePhase = "preparing model resources";
      diagnostic.currentPhase = activePhase;
      diagnostic.updatedAt = now();
      await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    }
    const vlm = await ensureSceneBuilderVlmReady("Reference Pack analysis");
    if (!vlm.ok) throw new Error(vlm.body.error);
    assertLive();

    const prepared = await Promise.all(sources.map(async (source) => {
      const bytes = await readSceneBuilderSource(job.projectId, source.artifactId, source.extension);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (sha256 !== source.artifactId || bytes.byteLength !== source.byteLength) {
        throw new Error(`Frozen Reference Pack source ${source.originalName} failed byte-identity verification.`);
      }
      return { ...source, bytes, sha256 };
    }));

    const sourceAnalyses: SceneBuilderSourceArtAnalysis[] = [];
    const analyzerPhases: NonNullable<SceneBuilderStudioSessionV1["analyzer"]["phases"]> = [];
    for (const [index, source] of prepared.entries()) {
      activePhase = `source art ${index + 1}/${prepared.length}`;
      const phase: SceneBuilderAnalysisDiagnosticV1["phases"][number] = {
        name: "source-art",
        sourceIndex: index + 1,
        status: "running",
        startedAt: now(),
      };
      diagnostic.currentPhase = activePhase;
      diagnostic.phases.push(phase);
      diagnostic.updatedAt = phase.startedAt;
      await saveSceneBuilderAnalysisDiagnostic(diagnostic);
      const inspected = await inspectSceneBuilderSourceArt({
        bytes: source.bytes,
        originalName: source.originalName,
        declaredRole: source.declaredRole,
      }, { signal: abort.signal });
      assertLive();
      const responseSha256 = createHash("sha256").update(inspected.raw).digest("hex");
      phase.responseSha256 = responseSha256;
      phase.raw = inspected.raw;
      diagnostic.updatedAt = now();
      await saveSceneBuilderAnalysisDiagnostic(diagnostic);
      const analysis = parseSceneBuilderSourceArtJson(inspected.raw, {
        sourceIndex: index + 1,
        artifact: {
          role: "planning-board",
          artifactId: source.sha256,
          sha256: source.sha256,
          byteLength: source.bytes.byteLength,
          mediaType: source.mediaType,
          originalName: source.originalName,
          width: inspected.inspection.source.width,
          height: inspected.inspection.source.height,
          declaredRole: source.declaredRole,
        },
      });
      sourceAnalyses.push(analysis);
      phase.status = "completed";
      phase.completedAt = now();
      analyzerPhases.push({
        name: "source-art",
        sourceArtifactIds: [source.sha256],
        responseSha256,
        completedAt: phase.completedAt,
      });
      diagnostic.updatedAt = phase.completedAt;
      await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    }

    const timingIndex = prepared.findIndex((source) => source.declaredRole === "project-storyboard" || source.declaredRole === "scene-board");
    const timingSource = prepared[timingIndex];
    if (!timingSource) throw new Error("Scene Builder analysis Run has no timing authority.");
    activePhase = "storyboard timing/OCR";
    const timingPhase: SceneBuilderAnalysisDiagnosticV1["phases"][number] = {
      name: "timing",
      sourceIndex: timingIndex + 1,
      status: "running",
      startedAt: now(),
    };
    diagnostic.currentPhase = activePhase;
    diagnostic.phases.push(timingPhase);
    diagnostic.updatedAt = timingPhase.startedAt;
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    const timingInspected = await inspectSceneBuilderTimingSource({
      bytes: timingSource.bytes,
      originalName: timingSource.originalName,
      declaredRole: timingSource.declaredRole,
    }, scope, { signal: abort.signal });
    assertLive();
    const timingResponseSha256 = createHash("sha256").update(timingInspected.raw).digest("hex");
    timingPhase.responseSha256 = timingResponseSha256;
    timingPhase.raw = timingInspected.raw;
    diagnostic.updatedAt = now();
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    const timing = parseSceneBuilderTimingJson(timingInspected.raw, scope);
    timingPhase.status = "completed";
    timingPhase.completedAt = now();
    analyzerPhases.push({
      name: "timing",
      sourceArtifactIds: [timingSource.sha256],
      responseSha256: timingResponseSha256,
      completedAt: timingPhase.completedAt,
    });
    diagnostic.updatedAt = timingPhase.completedAt;
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);

    activePhase = "art-direction synthesis";
    const synthesisPhase: SceneBuilderAnalysisDiagnosticV1["phases"][number] = {
      name: "style-synthesis",
      status: "running",
      startedAt: now(),
    };
    diagnostic.currentPhase = activePhase;
    diagnostic.phases.push(synthesisPhase);
    diagnostic.updatedAt = synthesisPhase.startedAt;
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    const synthesisRaw = await synthesizeSceneBuilderArtDirection({
      sourceAnalyses,
      signal: abort.signal,
    });
    assertLive();
    const synthesisResponseSha256 = createHash("sha256").update(synthesisRaw).digest("hex");
    synthesisPhase.responseSha256 = synthesisResponseSha256;
    synthesisPhase.raw = synthesisRaw;
    diagnostic.updatedAt = now();
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    const extraction = assembleSceneBuilderStudioExtraction(synthesisRaw, {
      sourceAnalyses,
      timing,
      scope,
    });
    synthesisPhase.status = "completed";
    synthesisPhase.completedAt = now();
    analyzerPhases.push({
      name: "style-synthesis",
      sourceArtifactIds: sourceAnalyses.map((analysis) => analysis.source.artifactId),
      responseSha256: synthesisResponseSha256,
      completedAt: synthesisPhase.completedAt,
    });
    diagnostic.updatedAt = synthesisPhase.completedAt;
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);

    const project = await getProject(job.projectId);
    if (!project) throw new Error("Project disappeared before the analysis session could be committed.");
    const sourceSetSha256 = sceneBuilderSourceSetSha256(extraction.sources);
    const warnings = [...extraction.warnings];
    const end = Math.max(...extraction.scenes.map((scene) => scene.end));
    const target = projectTargetDurationSeconds(project);
    if (target && end > target + 0.01) {
      warnings.push(`The Reference Pack ends at ${Math.round(end)}s, beyond the project's ${Math.round(target)}s target.`);
    }
    if (end > MAX_VIDEO_SECONDS) warnings.push(`This plan exceeds the current ${MAX_VIDEO_SECONDS / 60}-minute project editor limit; shorten the source timing before adoption.`);

    const createdAt = now();
    const session: SceneBuilderStudioSessionV1 = {
      version: 1,
      id: randomUUID(),
      scope: scope.kind === "scene" ? { kind: "scene", sceneNumber: scope.sceneNumber } : { kind: "project" },
      sources: extraction.sources,
      sourceSetSha256,
      analyzer: {
        kind: "orchestrated-vlm",
        model: SCENE_BUILDER_VLM_MODEL,
        batchId: job.id,
        phases: analyzerPhases,
      },
      concept: extraction.concept,
      artDirection: extraction.artDirection,
      artDirectionSha256: extraction.artDirectionSha256,
      styleConcepts: extraction.styleConcepts,
      conceptSetSha256: extraction.conceptSetSha256,
      scenes: extraction.scenes,
      warnings,
      createdAt,
      updatedAt: createdAt,
    };

    activePhase = "commit";
    const commitPhase: SceneBuilderAnalysisDiagnosticV1["phases"][number] = {
      name: "commit",
      status: "running",
      startedAt: now(),
    };
    diagnostic.currentPhase = activePhase;
    diagnostic.phases.push(commitPhase);
    diagnostic.updatedAt = commitPhase.startedAt;
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    assertLive();
    const updated = await commitSceneBuilderStudioSession(job.projectId, session);
    if (!updated) throw new Error("Project disappeared before the analysis session could be committed.");
    commitPhase.status = "completed";
    commitPhase.completedAt = now();
    diagnostic.status = "completed";
    diagnostic.currentPhase = "completed";
    diagnostic.sessionId = session.id;
    diagnostic.updatedAt = commitPhase.completedAt;
    await saveSceneBuilderAnalysisDiagnostic(diagnostic);
    await logActivity(job.projectId, "scene", `Scene Builder analyzed ${session.sources.length} source${session.sources.length === 1 ? "" : "s"}, ${session.styleConcepts.length} style Candidates, and ${session.scenes.length} Scene${session.scenes.length === 1 ? "" : "s"} · no render queued`, "info");
    updateJobStrict(job.id, {
      status: "succeeded",
      result: { adoption: "applied", sessionId: session.id, sourceSetSha256 },
      finishedAt: commitPhase.completedAt,
    }, fence);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scene Builder analysis failed.";
    const status = visionStatus(error);
    await settleSceneBuilderAnalysisDiagnostic(job.projectId, job.id, status, message).catch(() => undefined);
    updateJobStrict(job.id, {
      status,
      lastError: status === "stopped" ? null : message,
      result: { adoption: "not-applied", cancelled: status === "stopped", error: status === "stopped" ? null : message },
      finishedAt: now(),
    }, fence);
  } finally {
    clearInterval(heartbeat);
    heavySlotHeartbeat?.stop();
    // Release on EVERY exit path, including a throw: a slot leaked here blocks
    // every render on the rig until its 20-minute self-expiry.
    heavySlot?.release();
  }
}
