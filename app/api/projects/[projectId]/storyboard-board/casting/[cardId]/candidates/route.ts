import { NextResponse, type NextRequest } from "next/server";
import { CastingDesignError, castingCandidateConcepts } from "@/lib/projects/casting-design-server";
import { STORYBOARD_CASTING_CANDIDATES, isStoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * POST: a casting card's three candidates as concepts, created once, in the
 * locked look. Body: { engine?, redraw?, index? }. Nothing is drawn
 * here: each candidate that needs a Run comes back in `toDraw` for the concept
 * lane's own guarded admission.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  const body = (await request.json().catch(() => ({}))) as { engine?: unknown; redraw?: unknown; index?: unknown } | null;
  if (body?.engine !== undefined && !isStoryboardConceptEngine(body.engine)) return NextResponse.json({ error: "Unknown engine." }, { status: 400 });
  if (body?.redraw !== undefined && typeof body.redraw !== "boolean") return NextResponse.json({ error: "redraw must be true or false." }, { status: 400 });
  if (body?.index !== undefined && !(Number.isInteger(body.index) && (body.index as number) >= 0 && (body.index as number) < STORYBOARD_CASTING_CANDIDATES)) {
    return NextResponse.json({ error: `index must be 0 to ${STORYBOARD_CASTING_CANDIDATES - 1}.` }, { status: 400 });
  }
  try {
    return NextResponse.json(await castingCandidateConcepts(projectId, cardId, {
      ...(body?.engine !== undefined ? { engine: body.engine as never } : {}),
      ...(body?.redraw !== undefined ? { redraw: body.redraw as boolean } : {}),
      ...(body?.index !== undefined ? { index: body.index as number } : {}),
    }));
  } catch (error) {
    if (error instanceof CastingDesignError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
