import { residentEngine } from "@/lib/projects/model-residency";
import { brainHealth } from "@/lib/brain/client";
import { NextResponse } from "next/server";
import {
  activeAudioSeparation,
  activeGpuJob,
  activeRenderBatch,
} from "@/lib/projects/gpu-job-store";

export const dynamic = "force-dynamic";

/**
 * Compact cockpit-work summary for the header ticker: the active render batch,
 * stem separation, and the GPU job on the card right now. Ids and counters
 * only — no payloads, no secrets.
 */
export async function GET() {
  const batch = activeRenderBatch();
  const separation = activeAudioSeparation();
  const gpuJob = activeGpuJob();
  return NextResponse.json({
    warm: residentEngine(),
    brain: await brainHealth(400),
    batch: batch
      ? {
          projectId: batch.projectId,
          mode: batch.mode,
          phase: batch.phase,
          done: batch.done,
          failed: batch.failed,
          total: batch.total,
          currentShotId: batch.currentShotId,
        }
      : null,
    separation: separation ? { projectId: separation.projectId } : null,
    gpuJob: gpuJob
      ? {
          kind: gpuJob.kind,
          projectId: gpuJob.projectId,
          resourceType: gpuJob.resourceType,
          resourceId: gpuJob.resourceId,
          shotId: gpuJob.shotId,
          stage: gpuJob.stage,
        }
      : null,
  });
}
