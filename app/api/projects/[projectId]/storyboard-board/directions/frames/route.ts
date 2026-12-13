import { NextResponse, type NextRequest } from "next/server";
import { DirectionError, directionFrameConcepts } from "@/lib/projects/directions-server";
import { isStoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST: an option's four key frames as concepts on the board, created
 * once. Body: { optionId, engine?, redraw? }: the model that draws them
 * (this machine's default when absent) and whether to draw every frame again
 * on a fresh seed. Queues nothing: each frame is then drawn by the concept
 * lane's own admission, one Run per frame, from a button.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { optionId?: unknown; engine?: unknown; redraw?: unknown } | null;
  if (typeof body?.optionId !== "string") return NextResponse.json({ error: "Name the direction: { optionId }." }, { status: 400 });
  if (body.engine !== undefined && !isStoryboardConceptEngine(body.engine)) return NextResponse.json({ error: "engine must be z-image-turbo or flux2-klein." }, { status: 400 });
  if (body.redraw !== undefined && typeof body.redraw !== "boolean") return NextResponse.json({ error: "redraw must be true or false." }, { status: 400 });
  try {
    const { board, conceptIds, engine } = await directionFrameConcepts(projectId, body.optionId, { engine: body.engine as never, redraw: body.redraw as boolean | undefined });
    return NextResponse.json({ directions: board.directions, conceptIds, engine });
  } catch (error) {
    if (error instanceof DirectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
