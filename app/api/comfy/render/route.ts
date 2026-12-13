import { NextResponse, type NextRequest } from "next/server";
import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import {
  renderStageErrorMessage,
  renderStageErrorStatus,
} from "@/lib/projects/render-stage-server";
import type { RenderLane } from "@/lib/projects/types";

export const dynamic = "force-dynamic";

/**
 * Render one stage of a shot's pipeline.
 * Body: { projectId, shotId, stage: "keyframe" | "clip", lane?: "ltx-template-reference", skipFree? }
 *   keyframe -> paused: 409 while `UNPACKAGED_GENERATION_ENABLED` is false (lib/recovery/authority.ts)
 *   clip     -> sovereign LTX for public alpha; preserved WAN/S2V lanes fail closed
 * 400 without projectId, shotId and a known stage, or for any other lane.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    projectId?: string;
    shotId?: string;
    stage?: "keyframe" | "clip";
    /** Skip the pre-render VRAM free when a trusted orchestrator knows the next
     * render uses the same resident model. */
    skipFree?: boolean;
    /** Run the canonical LTX template without managed-pipeline mutations. */
    lane?: unknown;
  } | null;

  const stage = body?.stage;
  if (!body?.projectId || !body?.shotId || (stage !== "keyframe" && stage !== "clip")) {
    return NextResponse.json(
      { error: "projectId, shotId and stage ('keyframe'|'clip') are required." },
      { status: 400 },
    );
  }

  if (body.lane !== undefined && body.lane !== "ltx-template-reference") {
    return NextResponse.json(
      { error: "lane must be 'ltx-template-reference' when provided." },
      { status: 400 },
    );
  }

  const lane: RenderLane | undefined =
    body.lane === "ltx-template-reference" ? body.lane : undefined;

  try {
    const result = await enqueueRenderStageJob({
      projectId: body.projectId,
      shotId: body.shotId,
      stage,
      skipFree: body.skipFree,
      lane,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: renderStageErrorMessage(error) },
      { status: renderStageErrorStatus(error) },
    );
  }
}
