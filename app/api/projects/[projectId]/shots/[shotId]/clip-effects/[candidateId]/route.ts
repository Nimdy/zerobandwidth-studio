import { NextResponse, type NextRequest } from "next/server";
import {
  ShotClipEffectError,
  resumeShotClipEffect,
  stopShotClipEffect,
  useShotClipEffectCandidate,
} from "@/lib/projects/shot-clip-effect-workflow-package-server";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string; candidateId: string }> };

/**
 * POST {op:"use"} — use a finished effect result as the Shot's clip; the clip
 * it replaces moves into past takes. POST {op:"stop"} — ask a queued or
 * running effect to stop. POST {op:"resume"} — carry on a windowed effect
 * nothing is driving after a restart.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, shotId, candidateId } = await params;
    const body = (await request.json().catch(() => null)) as { op?: unknown } | null;
    if (body?.op === "use") {
      const projection = await useShotClipEffectCandidate({ projectId, shotId, candidateId });
      cancelEnhance(shotId); // a running enhance targeted the displaced clip
      await logActivity(projectId, "render", "Used an effect result as the shot's clip", "info", shotId);
      return NextResponse.json(projection);
    }
    if (body?.op === "stop") {
      return NextResponse.json(await stopShotClipEffect({ projectId, shotId, candidateId }));
    }
    if (body?.op === "resume") {
      return NextResponse.json(await resumeShotClipEffect({ projectId, shotId, candidateId }));
    }
    return NextResponse.json({ error: "Unknown op." }, { status: 400 });
  } catch (error) {
    if (error instanceof ShotClipEffectError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Changing a clip effect result failed", error);
    return NextResponse.json(
      { error: "The effect result could not be changed." },
      { status: 500 },
    );
  }
}
