import { NextResponse, type NextRequest } from "next/server";
import { CastingDesignError, pickCastingCandidate } from "@/lib/projects/casting-design-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * POST: the artist's pick among a card's drawn candidates. Body:
 * { conceptId }. The pick is what "Create it officially" makes the record
 * from; nothing is created here.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  const body = (await request.json().catch(() => null)) as { conceptId?: unknown } | null;
  if (typeof body?.conceptId !== "string" || !body.conceptId) return NextResponse.json({ error: "conceptId must be given." }, { status: 400 });
  try {
    return NextResponse.json(await pickCastingCandidate(projectId, cardId, body.conceptId));
  } catch (error) {
    if (error instanceof CastingDesignError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
