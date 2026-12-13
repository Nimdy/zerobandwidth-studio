import { NextResponse, type NextRequest } from "next/server";
import { getProjectReadOnly, restoreShotTake } from "@/lib/projects/store";
import { EARLIER_STILL_CLIP_REFUSAL, takeStack } from "@/lib/projects/take-stack";
import { readShotTakeRuns } from "@/lib/projects/take-stack-server";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * Trusted render-state transition: swap the current clip with a past take
 * (identified by its createdAt stamp). The displaced clip joins the takes
 * history, so restoring is always reversible. 409 while the shot renders, or
 * when the take's clip was animated from an earlier still than the shot holds
 * now (read from its Run): that still goes back first ("Use this still").
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as { createdAt?: string } | null;
  if (!body?.createdAt) {
    return NextResponse.json({ error: "createdAt is required." }, { status: 400 });
  }
  /* A clip animated from an earlier still never comes back beside the still the shot holds now (2026-12-01): a new still
     keeps the clip it clears as a past take, and the way back is that still first. Read from the Runs, as the stack reads it. */
  const shot = (await getProjectReadOnly(projectId))?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (shot) {
    const entry = takeStack(shot, readShotTakeRuns(projectId, shotId, 200)).clips.find((candidate) => candidate.fromEarlierStill && candidate.runId !== null
      && (shot.takes ?? []).some((take) => take.createdAt === body.createdAt && take.clipRunId === candidate.runId));
    if (entry) return NextResponse.json({ error: EARLIER_STILL_CLIP_REFUSAL }, { status: 409 });
  }
  const restored = await restoreShotTake(projectId, shotId, body.createdAt);
  if (restored.outcome === "shot-not-found") {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  if (restored.outcome === "busy") {
    return NextResponse.json({ error: "Wait for the current render to finish." }, { status: 409 });
  }
  if (restored.outcome === "take-not-found") {
    return NextResponse.json({ error: "Take not found." }, { status: 404 });
  }

  cancelEnhance(shotId); // a running enhance targeted the displaced clip
  await logActivity(
    projectId,
    "render",
    `Restored a past take · ${restored.shot?.label ?? shotId}`,
    "info",
    shotId,
  );
  return NextResponse.json({ shot: restored.shot });
}
