import { NextResponse, type NextRequest } from "next/server";
import {
  ShotExtendTakeError,
  stopShotExtendTake,
  useShotExtendTake,
} from "@/lib/projects/shot-extend-take-server";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string; candidateId: string }> };

/**
 * POST {op:"use"} — use a finished longer take as the Shot's take; the clip it replaces moves into past takes, and the
 * cut changes only through the editor's reviewed "Newer take". POST {op:"stop"} — ask a queued or running longer take
 * to stop.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, shotId, candidateId } = await params;
    const body = (await request.json().catch(() => null)) as { op?: unknown } | null;
    if (body?.op === "use") {
      const projection = await useShotExtendTake({ projectId, shotId, candidateId });
      cancelEnhance(shotId); // a running enhance targeted the displaced clip
      await logActivity(projectId, "render", "Used a longer take as the shot's take", "info", shotId);
      return NextResponse.json(projection);
    }
    if (body?.op === "stop") {
      return NextResponse.json(await stopShotExtendTake({ projectId, shotId, candidateId }));
    }
    return NextResponse.json({ error: "Unknown op." }, { status: 400 });
  } catch (error) {
    if (error instanceof ShotExtendTakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Changing a longer take failed", error);
    return NextResponse.json({ error: "The longer take could not be changed." }, { status: 500 });
  }
}
