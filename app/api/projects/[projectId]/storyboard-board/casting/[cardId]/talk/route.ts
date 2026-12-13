import { NextResponse, type NextRequest } from "next/server";
import { CastingDesignError, talkToCastingCard } from "@/lib/projects/casting-design-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * POST: the artist tells the Director what this character or place should be.
 * Body: { message }. The Director rewrites the card's words on the
 * local brain and answers; nothing is drawn. Refused for an official card,
 * and when the card changed while the Director was writing.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  const body = (await request.json().catch(() => null)) as { message?: unknown } | null;
  if (typeof body?.message !== "string") return NextResponse.json({ error: "message must be text." }, { status: 400 });
  try {
    return NextResponse.json(await talkToCastingCard(projectId, cardId, body.message));
  } catch (error) {
    if (error instanceof CastingDesignError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
