import { NextResponse, type NextRequest } from "next/server";
import {
  MotionPolishRequestError,
  cancelOrClearMotionPolish,
  runMotionPolish,
} from "@/lib/projects/motion-polish-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/** Backward-compatible URL; the producer-facing operation is Motion Polish. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as { fps?: unknown } | null;
  try {
    const result = await runMotionPolish({ projectId, shotId, fps: body?.fps });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof MotionPolishRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Motion Polish failed", error);
    return NextResponse.json({ error: "Motion Polish failed." }, { status: 500 });
  }
}

/** Cancel the active pass; with no active pass, clear the stored preview. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const result = await cancelOrClearMotionPolish({ projectId, shotId });
  if (result.outcome === "cancelled") return NextResponse.json(result);
  if (result.outcome === "missing") {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  if (result.outcome === "busy") {
    return NextResponse.json(
      { error: "Wait for the current render to finish." },
      { status: 409 },
    );
  }
  return NextResponse.json({ shot: result.shot });
}
