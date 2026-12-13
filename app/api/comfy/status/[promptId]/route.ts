import { NextResponse, type NextRequest } from "next/server";
import { ComfyError, getRenderStatus } from "@/lib/comfy/client";
import { statusForRenderJob } from "@/lib/projects/render-job-server";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import {
  statusForWorkflowPackageJob,
  workflowPackageStatusScopeError,
} from "@/lib/projects/workflow-package-job-status";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ promptId: string }> };

/**
 * Read the current render-status projection for a prompt id. Observation is
 * intentionally side-effect free: durable workers own settlement and Shot
 * adoption. `projectId` / `shotId` are used only to enforce package scope.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { promptId } = await params;
  const projectId = request.nextUrl.searchParams.get("projectId");
  const shotId = request.nextUrl.searchParams.get("shotId");
  const jobRead = readJobByIdReadOnly(promptId);
  if (jobRead.error) {
    return NextResponse.json({ error: jobRead.error }, { status: 503 });
  }
  const job = jobRead.job;

  if (job?.kind === "render-stage" || job?.kind === "render-chain") {
    try {
      return NextResponse.json(await statusForRenderJob(job));
    } catch (error) {
      if (error instanceof ComfyError) return NextResponse.json({ error: error.message }, { status: error.status });
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
      console.error("Reading a render job's status failed", error);
      return NextResponse.json({ error: "Failed to read render job status." }, { status: 500 });
    }
  }

  if (job?.kind === "workflow-package") {
    const scopeError = workflowPackageStatusScopeError(job, projectId, shotId);
    if (scopeError) {
      return NextResponse.json({ error: scopeError }, { status: 409 });
    }
    // Package terminal observation, artifact adoption, and resource mutation
    // belong exclusively to the durable worker. Browser polling is projection.
    return NextResponse.json(statusForWorkflowPackageJob(job));
  }

  let status;
  try {
    status = await getRenderStatus(promptId);
  } catch (error) {
    if (error instanceof ComfyError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a render's status failed", error);
    return NextResponse.json({ error: "Failed to read render status." }, { status: 500 });
  }

  return NextResponse.json(status);
}
