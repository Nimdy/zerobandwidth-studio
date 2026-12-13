import "server-only";

import { randomUUID } from "node:crypto";
import {
  enhanceClipVideo,
  probeClipMediaInfo,
} from "@/lib/comfy/ffmpeg";
import {
  appendGenerationReceiptEvidence,
  initializeGenerationReceipt,
} from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { emitTrace } from "@/lib/trace/runtime";
import { logActivity } from "@/lib/projects/activity";
import {
  beginEnhance,
  cancelEnhance,
  currentEnhanceJob,
  endEnhance,
} from "@/lib/projects/enhance-jobs";
import {
  activeMotionPolishJob,
  createMotionPolishJob,
  getJob,
  updateJob,
} from "@/lib/projects/gpu-job-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import {
  MOTION_POLISH_EVIDENCE_EPOCH,
  MOTION_POLISH_RECIPE,
  assertMotionPolishMediaValidation,
  createMotionPolishInitialReceiptEvidence,
  createMotionPolishPreviewRecord,
  createMotionPolishTerminalEvidence,
} from "@/lib/projects/motion-polish-contract";
import {
  clearEnhancedClipPreview,
  commitEnhancedClipPreview,
  getProject,
} from "@/lib/projects/store";
import type {
  MotionPolishReceiptBinding,
  MotionPolishSourceArtifact,
  Shot,
} from "@/lib/projects/types";

export class MotionPolishRequestError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 500,
  ) {
    super(message);
    this.name = "MotionPolishRequestError";
  }
}

function targetFps(value: unknown): number {
  const numeric = typeof value === "number" && Number.isFinite(value) ? value : 32;
  return Math.min(60, Math.max(24, Math.round(numeric)));
}

function receiptBindingForSource(
  runId: string | null,
  sha256: string,
): MotionPolishReceiptBinding | null {
  if (!runId) return null;
  const receipt = readGenerationReceipt(runId);
  const matching = receipt.artifacts.outputs.filter(
    (binding) => binding.state === "present" && binding.identity?.sha256 === sha256,
  );
  if (matching.length !== 1 || !matching[0].identity) return null;
  return {
    runId,
    bindingId: matching[0].bindingId,
    artifactId: matching[0].identity.artifactId,
  };
}

function appendCancelledReceipt(runId: string): void {
  appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: MOTION_POLISH_EVIDENCE_EPOCH,
    eventKey: "output-artifact:cancelled",
    link: "output-artifact",
    state: "not-run",
    payload: { reason: "The producer cancelled Motion Polish before a validated derivative was adopted." },
  });
}

function appendFailedOutputReceipt(runId: string, reason: string): void {
  appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: MOTION_POLISH_EVIDENCE_EPOCH,
    eventKey: "output-artifact:failed",
    link: "output-artifact",
    state: "failed",
    payload: { reason },
  });
}

function appendFailedMeasurementsReceipt(runId: string): void {
  appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: MOTION_POLISH_EVIDENCE_EPOCH,
    eventKey: "measurements:failed",
    link: "measurements",
    state: "failed",
    payload: { reason: "No derivative passed the complete Motion Polish media-integrity gate." },
  });
}

function appendFailedReceipt(runId: string, reason: string): void {
  appendFailedOutputReceipt(runId, reason);
  appendFailedMeasurementsReceipt(runId);
}

export interface RunMotionPolishResult {
  shot: Shot;
  runId: string;
  discarded: boolean;
}

/**
 * Deep operation boundary: exact source binding, deterministic processing,
 * validation, durable receipt, activity, trace, and stale-safe adoption.
 */
export async function runMotionPolish(input: {
  projectId: string;
  shotId: string;
  fps?: unknown;
}): Promise<RunMotionPolishResult> {
  const fps = targetFps(input.fps);
  const project = await getProject(input.projectId);
  const shot = project?.shots.find((candidate) => candidate.id === input.shotId);
  if (!project || !shot) throw new MotionPolishRequestError("Shot not found.", 404);
  if (!shot.clip) throw new MotionPolishRequestError("Render a clip first.", 400);
  if (shot.promptId || shot.status === "queued" || shot.status === "rendering") {
    throw new MotionPolishRequestError("Wait for the current render to finish.", 409);
  }

  // This is a local single-process cockpit. If the durable ledger says a pass
  // is active but the HMR-stable route ledger has no owner, the process that
  // launched it is gone; settle that orphan before admitting a replacement.
  if (!currentEnhanceJob(input.shotId)) {
    const orphan = activeMotionPolishJob(input.projectId, input.shotId);
    if (orphan) {
      try {
        appendFailedReceipt(
          orphan.id,
          "Motion Polish lost its route owner before completion.",
        );
      } catch {
        // Legacy/uninitialized orphan Runs still settle through lifecycle state.
      }
      updateJob(orphan.id, {
        status: "failed",
        lastError: "Motion Polish lost its route owner before completion.",
        result: { orphaned: true },
        finishedAt: new Date().toISOString(),
      });
    }
  }

  const runId = randomUUID();
  const controller = beginEnhance(input.shotId, fps, runId);
  if (!controller) {
    throw new MotionPolishRequestError(
      "Motion Polish is already running for this shot.",
      409,
    );
  }

  const sourceClip = shot.clip;
  const sourceClipRunId = shot.clipRunId ?? null;
  let runCreated = false;
  let outputEvidenceRecorded = false;
  let measurementEvidenceRecorded = false;
  try {
    const identity = await identifyLocalArtifact(sourceClip);
    const source: MotionPolishSourceArtifact = {
      ref: sourceClip,
      runId: sourceClipRunId,
      sha256: identity.sha256,
      byteLength: identity.byteLength,
      receiptBinding: receiptBindingForSource(sourceClipRunId, identity.sha256),
    };
    const initial = createMotionPolishInitialReceiptEvidence({
      runId,
      projectId: input.projectId,
      shotId: input.shotId,
      source,
      targetFps: fps,
    });
    createMotionPolishJob({
      id: runId,
      projectId: input.projectId,
      shotId: input.shotId,
      payload: {
        operation: MOTION_POLISH_RECIPE.id,
        recipeRevisionId: MOTION_POLISH_RECIPE.revisionId,
        source,
        targetFps: fps,
      },
      initialize: () => {
        initializeGenerationReceipt({
          runId,
          evidenceEpoch: initial.evidenceEpoch,
          evidence: initial.evidence,
        });
      },
    });
    runCreated = true;
    await logActivity(
      input.projectId,
      "export",
      `Motion Polish started · ${shot.label} → ${fps}fps`,
      "info",
      input.shotId,
    );

    const sourceMedia = await probeClipMediaInfo(sourceClip);
    const ref = await enhanceClipVideo(
      sourceClip,
      `export/${project.slug}/motion-polish`,
      `shot-${input.shotId}-${fps}fps-run-${runId}.mp4`,
      fps,
      { signal: controller.signal },
    );
    const [outputIdentity, outputMedia, sourceIdentityAfter] = await Promise.all([
      identifyLocalArtifact(ref),
      probeClipMediaInfo(ref),
      identifyLocalArtifact(sourceClip),
    ]);
    if (
      sourceIdentityAfter.sha256 !== source.sha256
      || sourceIdentityAfter.byteLength !== source.byteLength
    ) {
      throw new Error("The source clip changed while Motion Polish was running.");
    }
    const validation = assertMotionPolishMediaValidation({
      source: {
        durationSeconds: sourceMedia.seconds,
        width: sourceMedia.width,
        height: sourceMedia.height,
        fps: sourceMedia.fps,
        audioSha256: sourceMedia.audioSha256,
      },
      output: {
        durationSeconds: outputMedia.seconds,
        width: outputMedia.width,
        height: outputMedia.height,
        fps: outputMedia.fps,
        audioSha256: outputMedia.audioSha256,
      },
      targetFps: fps,
    });
    const output = {
      ref,
      sha256: outputIdentity.sha256,
      byteLength: outputIdentity.byteLength,
      durationSeconds: outputMedia.seconds,
      width: outputMedia.width,
      height: outputMedia.height,
      fps: outputMedia.fps,
      audioSha256: outputMedia.audioSha256,
    };
    const terminal = createMotionPolishTerminalEvidence({
      runId,
      source,
      output,
      validation,
    });
    controller.signal.throwIfAborted();
    appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: MOTION_POLISH_EVIDENCE_EPOCH,
      eventKey: "output-artifact:terminal",
      link: "output-artifact",
      state: "present",
      payload: terminal.outputArtifact,
    });
    outputEvidenceRecorded = true;
    appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: MOTION_POLISH_EVIDENCE_EPOCH,
      eventKey: "measurements:media-integrity",
      link: "measurements",
      state: "present",
      payload: terminal.measurements,
    });
    measurementEvidenceRecorded = true;
    controller.signal.throwIfAborted();

    const preview = createMotionPolishPreviewRecord({
      runId,
      source,
      output,
      createdAt: new Date().toISOString(),
    });
    const adoption = await commitEnhancedClipPreview(
      input.projectId,
      input.shotId,
      sourceClip,
      sourceClipRunId,
      preview,
    );
    const discarded = adoption.outcome !== "applied";
    updateJob(runId, {
      status: "succeeded",
      result: {
        output,
        validation,
        adoption: adoption.outcome,
      },
      finishedAt: new Date().toISOString(),
    });
    emitTrace({
      source: "motion-polish",
      kind: discarded ? "motion-polish.discarded" : "motion-polish.ready",
      level: discarded ? "warn" : "good",
      message: discarded
        ? "Motion Polish completed but the source take changed before adoption."
        : `Motion Polish ready · ${fps}fps`,
      projectId: input.projectId,
      shotId: input.shotId,
      jobId: runId,
      meta: { recipeRevisionId: MOTION_POLISH_RECIPE.revisionId, validation },
    });
    await logActivity(
      input.projectId,
      "export",
      discarded
        ? `Motion Polish discarded · ${shot.label} · the source take changed`
        : `Motion Polish ready · ${shot.label} → ${fps}fps · receipt ${runId}`,
      discarded ? "warn" : "good",
      input.shotId,
    );
    return {
      shot: adoption.shot ?? shot,
      runId,
      discarded,
    };
  } catch (error) {
    const cancelled = controller.signal.aborted;
    const reason = error instanceof Error ? error.message : "Motion Polish failed.";
    if (runCreated) {
      try {
        if (cancelled) {
          if (!outputEvidenceRecorded) appendCancelledReceipt(runId);
        } else {
          if (!outputEvidenceRecorded) {
            appendFailedOutputReceipt(runId, reason.slice(0, 500));
          }
          if (!measurementEvidenceRecorded) appendFailedMeasurementsReceipt(runId);
        }
      } catch {
        // The durable Run mutation below still exposes the lifecycle failure.
      }
      updateJob(runId, {
        status: cancelled ? "stopped" : "failed",
        lastError: cancelled ? null : reason.slice(0, 500),
        result: { cancelled, error: cancelled ? null : reason.slice(0, 500) },
        finishedAt: new Date().toISOString(),
      });
      await logActivity(
        input.projectId,
        "export",
        cancelled
          ? `Motion Polish cancelled · ${shot.label}`
          : `Motion Polish failed · ${shot.label}: ${reason.slice(0, 180)}`,
        cancelled ? "info" : "warn",
        input.shotId,
      );
    }
    if (cancelled) {
      const fresh = (await getProject(input.projectId))?.shots.find(
        (candidate) => candidate.id === input.shotId,
      );
      return { shot: fresh ?? shot, runId, discarded: true };
    }
    if (error instanceof MotionPolishRequestError) throw error;
    if (reason === "ACTIVE_JOB_EXISTS") {
      throw new MotionPolishRequestError(
        "Motion Polish is already running for this shot.",
        409,
      );
    }
    throw new MotionPolishRequestError(reason.slice(0, 300), 500);
  } finally {
    endEnhance(input.shotId, runId);
  }
}

export type CancelOrClearMotionPolishResult =
  | { outcome: "cancelled"; runId: string | null }
  | { outcome: "cleared" | "already-clear"; shot: Shot }
  | { outcome: "missing" | "busy"; shot: Shot | null };

export async function cancelOrClearMotionPolish(input: {
  projectId: string;
  shotId: string;
}): Promise<CancelOrClearMotionPolishResult> {
  const active = currentEnhanceJob(input.shotId);
  if (active && cancelEnhance(input.shotId)) {
    const runId = active.runId;
    if (runId && getJob(runId)?.status === "running") {
      try {
        appendCancelledReceipt(runId);
      } catch {
        // The POST owner may win the same idempotent receipt transition.
      }
      updateJob(runId, {
        status: "stopped",
        result: { cancelled: true },
        finishedAt: new Date().toISOString(),
      });
    }
    return { outcome: "cancelled", runId };
  }
  const orphan = activeMotionPolishJob(input.projectId, input.shotId);
  if (orphan) {
    try {
      appendFailedReceipt(
        orphan.id,
        "Motion Polish lost its route owner before completion.",
      );
    } catch {
      // An old uninitialized orphan still settles through lifecycle state.
    }
    updateJob(orphan.id, {
      status: "failed",
      lastError: "Motion Polish lost its route owner before completion.",
      result: { orphaned: true },
      finishedAt: new Date().toISOString(),
    });
  }
  const clear = await clearEnhancedClipPreview(input.projectId, input.shotId);
  if (clear.outcome === "missing") return { outcome: "missing", shot: clear.shot };
  if (clear.outcome === "busy") return { outcome: "busy", shot: clear.shot };
  if (!clear.shot) {
    throw new Error("The cleared Motion Polish preview has no owning Shot.");
  }
  return { outcome: clear.outcome, shot: clear.shot };
}
