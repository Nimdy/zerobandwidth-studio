import { NextResponse, type NextRequest } from "next/server";
import { ffmpegAvailable, ffmpegUnavailableMessage } from "@/lib/comfy/ffmpeg";
import { ExportError, exportProject } from "@/lib/projects/export-server";
import { logActivity } from "@/lib/projects/activity";
import { getProject } from "@/lib/projects/store";
import type { AspectId } from "@/lib/projects/types";

export const dynamic = "force-dynamic";
export const maxDuration = 1800; // ffmpeg encode (+ optional finishing pass) can be minutes

type Ctx = { params: Promise<{ projectId: string }> };

const ASPECTS = new Set<AspectId>(["16:9", "9:16", "1:1"]);

/**
 * Stitch the project's clips (in shot order) + mux the song into one MP4.
 * Body: { aspect?, crossfade?, enhance?, enhanceFps? } — enhance runs the
 * finishing pass (motion-interpolated fps + sharpen) before assembly, at
 * enhanceFps when given (clamped to the finishing pass's range).
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    aspect?: AspectId;
    crossfade?: number;
    enhance?: boolean;
    enhanceFps?: number;
  } | null;

  if (!(await ffmpegAvailable())) {
    return NextResponse.json(
      { error: ffmpegUnavailableMessage() },
      { status: 503 },
    );
  }

  try {
    const { ref, clipCount } = await exportProject(projectId, {
      aspect: body?.aspect && ASPECTS.has(body.aspect) ? body.aspect : undefined,
      crossfade:
        typeof body?.crossfade === "number" ? Math.min(2, Math.max(0, body.crossfade)) : 0,
      enhance: body?.enhance === true,
      enhanceFps: typeof body?.enhanceFps === "number" ? body.enhanceFps : undefined,
    });
    // exportProject wrote project.finalCut — return the updated project so the
    // client can refresh the Final Cut monitor without a reload.
    const project = await getProject(projectId);
    return NextResponse.json({ ref, clips: clipCount, project });
  } catch (error) {
    if (error instanceof ExportError) {
      if (error.status >= 500) await logActivity(projectId, "export", `Export failed: ${error.message}`, "error");
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Exporting the project failed", error);
    await logActivity(projectId, "export", "Export failed; the server log has the detail.", "error");
    return NextResponse.json({ error: "Export failed." }, { status: 500 });
  }
}
