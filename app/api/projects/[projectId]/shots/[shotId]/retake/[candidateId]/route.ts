import { NextResponse, type NextRequest } from "next/server";
import {
  ShotRetakeTakeError,
  discardShotRetakeTake,
  stopShotRetakeTake,
  useShotRetakeTake,
} from "@/lib/projects/shot-retake-take-server";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string; candidateId: string }> };

/**
 * POST {op:"use"|"stop"|"discard"} on one retake: "use" makes a finished retake the Shot's take (the clip it replaces
 * moves into past takes; the cut changes only through the editor's reviewed "Newer take"), "stop" asks a queued or
 * running retake to stop, and "discard" removes a settled retake that is not the Shot's take from its list (the Shot,
 * the Run's receipt and its file stay).
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, shotId, candidateId } = await params;
    const body = (await request.json().catch(() => null)) as { op?: unknown } | null;
    if (body?.op === "use") {
      const projection = await useShotRetakeTake({ projectId, shotId, candidateId });
      cancelEnhance(shotId); // a running enhance targeted the displaced clip
      await logActivity(projectId, "render", "Used a retaken stretch as the shot's take", "info", shotId);
      return NextResponse.json(projection);
    }
    if (body?.op === "stop") {
      return NextResponse.json(await stopShotRetakeTake({ projectId, shotId, candidateId }));
    }
    if (body?.op === "discard") {
      return NextResponse.json(await discardShotRetakeTake({ projectId, shotId, candidateId }));
    }
    return NextResponse.json({ error: "Unknown op." }, { status: 400 });
  } catch (error) {
    if (error instanceof ShotRetakeTakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Changing a retake failed", error);
    return NextResponse.json({ error: "The retake could not be changed." }, { status: 500 });
  }
}
