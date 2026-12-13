import { NextResponse, type NextRequest } from "next/server";
import { reportLostRender } from "@/lib/projects/render-failed-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * Durably mark a shot's CURRENT render failed after the client gives up on a
 * lost/timed-out prompt (ComfyUI restarted / cleared its queue). Guarded: only
 * applies when `promptId` still matches the shot's in-flight render and it's
 * still queued/rendering — so a stale give-up for an old prompt can never
 * clobber a newer render or a completed one. Without this, the tab shows failed
 * while the DB stays "queued", and a reload resurrects the stale in-flight state.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as { promptId?: string } | null;
  if (!body?.promptId) {
    return NextResponse.json({ error: "promptId is required." }, { status: 400 });
  }
  const report = await reportLostRender(projectId, shotId, body.promptId);
  if (report.outcome === "missing") {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  return NextResponse.json(
    {
      shot: report.shot,
      applied: report.applied,
      stopRequested: report.stopRequested,
    },
    { status: report.responseStatus },
  );
}
