import { NextResponse } from "next/server";
import { LabTakeFrameError, labTakeFrameFacts } from "@/lib/lab/lab-take-frame-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: what "Use this frame" needs to scrub a finished Lab take by frame: how
 * many frames it has, at what rate and size, its stream format and colour
 * tags, and the take file's SHA-256 (re-hashed now against its receipt). A
 * read: ffmpeg reads the file and nothing is written. Saving a frame is
 * `POST /api/lab/inputs { fromTakeFrame: { runId, frame } }`.
 */
export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  try {
    return NextResponse.json({ facts: await labTakeFrameFacts(id) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof LabTakeFrameError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a Lab take's frames failed", error);
    return NextResponse.json({ error: "The take could not be read." }, { status: 500 });
  }
}
