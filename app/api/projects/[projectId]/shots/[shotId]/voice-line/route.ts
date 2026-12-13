import { NextResponse, type NextRequest } from "next/server";
import { LtxPackageHardwareError } from "@/lib/projects/store";
import { DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { clearShotVoiceLine, setShotVoiceLine, VoiceLineError } from "@/lib/projects/voice-line-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

function refused(error: unknown): NextResponse | null {
  if (error instanceof VoiceLineError) return NextResponse.json({ error: error.message }, { status: error.status });
  /* The audio-to-video lane runs on the DGX Spark only; this machine's own sentence says so. */
  if (error instanceof LtxPackageHardwareError) return NextResponse.json({ error: error.message }, { status: 409 });
  if (error instanceof DestructiveMaintenanceBusyError) {
    return NextResponse.json({ error: error.message, activeShotIds: error.activeShotIds }, { status: 409 });
  }
  return null;
}

/**
 * PUT `{ voiceId, offsetSeconds? }`: this shot speaks that Voice Library sample,
 * starting `offsetSeconds` into the take. Pins the shot
 * to the audio-to-video lane and remembers the pin it replaces. Refused when the
 * sample is gone, when the line does not end inside the take, when the Director
 * plans this shot's lane, and on a machine that does not run the lane. Nothing
 * renders here.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  const unknown = Object.keys(body).filter((key) => key !== "voiceId" && key !== "offsetSeconds");
  if (unknown.length > 0) return NextResponse.json({ error: `Unknown field: ${unknown.join(", ")}.` }, { status: 400 });
  if (typeof body.voiceId !== "string" || !body.voiceId) return NextResponse.json({ error: "voiceId required." }, { status: 400 });
  if (body.offsetSeconds !== undefined && typeof body.offsetSeconds !== "number") {
    return NextResponse.json({ error: "offsetSeconds must be a number of seconds." }, { status: 400 });
  }
  try {
    const result = await setShotVoiceLine(projectId, shotId, {
      voiceId: body.voiceId,
      ...(typeof body.offsetSeconds === "number" ? { offsetSeconds: body.offsetSeconds } : {}),
    });
    return NextResponse.json(result);
  } catch (error) {
    const response = refused(error);
    if (response) return response;
    throw error;
  }
}

/** DELETE: the shot speaks nothing, and gets back the lane it had before its line. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  try {
    return NextResponse.json(await clearShotVoiceLine(projectId, shotId));
  } catch (error) {
    const response = refused(error);
    if (response) return response;
    throw error;
  }
}
