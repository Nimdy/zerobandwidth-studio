import { NextResponse, type NextRequest } from "next/server";
import { getProject } from "@/lib/projects/store";
import { logActivity } from "@/lib/projects/activity";
import { getJob, requestStopJob } from "@/lib/projects/gpu-job-store";
import { cancelPrompt } from "@/lib/comfy/client";
import {
  isLtxReferenceJob,
  referenceStopPromptId,
} from "@/lib/projects/reference-render-stop";
import {
  isActiveProjectKeyframeWorkflowPackageOwner,
} from "@/lib/projects/workflow-package-job-status";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * User-initiated stop for a shot's in-flight render. Marks the ledger job
 * stop-requested (the worker's stop path resets the shot via
 * releaseStoppedShot — chains also stop between segments) and best-effort
 * cancels the live ComfyUI prompt so the GPU frees immediately.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const project = await getProject(projectId);
  const shot = project?.shots.find((s) => s.id === shotId);
  if (!shot) {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  if ((shot.status !== "rendering" && shot.status !== "queued") || !shot.promptId) {
    return NextResponse.json({ stopped: false, reason: "Nothing rendering for this shot." });
  }

  const job = getJob(shot.promptId);
  if (job?.kind === "workflow-package") {
    if (
      !isActiveProjectKeyframeWorkflowPackageOwner(
        job,
        projectId,
        shotId,
        shot.promptId,
        shot.status,
        shot.stage,
      )
    ) {
      return NextResponse.json(
        {
          stopped: false,
          stopRequested: false,
          reason: "This Workflow Package Run does not own the active Shot render.",
        },
        { status: 202 },
      );
    }

    // Persist intent before best-effort cancellation. The package worker alone
    // releases Shot ownership and decides terminal state from durable evidence.
    requestStopJob(job.id);
    if (job.promptId) {
      await cancelPrompt(job.promptId).catch(() => undefined);
    }
    await logActivity(
      projectId,
      "render",
      `Render stop requested by director · ${shot.label}`,
      "warn",
    );
    return NextResponse.json(
      { stopped: false, stopRequested: true },
      { status: 202 },
    );
  }

  let referenceStopRequested = false;
  if (job && (job.kind === "render-stage" || job.kind === "render-chain")) {
    requestStopJob(job.id);
    // Persist stop intent before touching ComfyUI. Reference jobs use the Run
    // UUID as their deterministic prompt id until an actual id is recorded.
    referenceStopRequested = isLtxReferenceJob(job);
    const cancelTarget = referenceStopRequested ? referenceStopPromptId(job) : job.promptId;
    if (cancelTarget) await cancelPrompt(cancelTarget);
  } else {
    // Legacy path: the tracking token IS the ComfyUI prompt id.
    await cancelPrompt(shot.promptId);
  }

  if (referenceStopRequested) {
    await logActivity(
      projectId,
      "render",
      `Render stop requested by director · ${shot.label}`,
      "warn",
    );
    return NextResponse.json(
      { stopped: false, stopRequested: true },
      { status: 202 },
    );
  }

  await logActivity(projectId, "render", `Render stopped by director · ${shot.label}`, "warn");
  return NextResponse.json({ stopped: true });
}
