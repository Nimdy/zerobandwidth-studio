import { NextResponse, type NextRequest } from "next/server";
import { DirectionError, redrawDirectionFrame } from "@/lib/projects/directions-server";
import { isStoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST: one key frame of one direction, ready to draw again.
 * Body: { optionId, frameIndex, engine?, subject?, picture? }. A fresh seed,
 * the engine named (this machine's default when absent), and new words when
 * both subject and picture are given. Queues nothing: the frame is then drawn
 * by the concept lane's own admission, from a button.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { optionId?: unknown; frameIndex?: unknown; engine?: unknown; subject?: unknown; picture?: unknown } | null;
  if (typeof body?.optionId !== "string" || typeof body.frameIndex !== "number" || !Number.isInteger(body.frameIndex) || body.frameIndex < 0 || body.frameIndex > 3) {
    return NextResponse.json({ error: "Name the frame: { optionId, frameIndex } with frameIndex 0 to 3." }, { status: 400 });
  }
  if (body.engine !== undefined && !isStoryboardConceptEngine(body.engine)) return NextResponse.json({ error: "engine must be z-image-turbo or flux2-klein." }, { status: 400 });
  if ((body.subject !== undefined && typeof body.subject !== "string") || (body.picture !== undefined && typeof body.picture !== "string")) {
    return NextResponse.json({ error: "subject and picture must be text." }, { status: 400 });
  }
  try {
    const { board, conceptId, engine } = await redrawDirectionFrame(projectId, body.optionId, body.frameIndex, {
      engine: body.engine as never,
      subject: body.subject as string | undefined,
      picture: body.picture as string | undefined,
    });
    return NextResponse.json({ directions: board.directions, conceptId, engine });
  } catch (error) {
    if (error instanceof DirectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
