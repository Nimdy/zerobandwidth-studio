import { NextResponse, type NextRequest } from "next/server";
import { CastingDesignError, redesignCastingCard } from "@/lib/projects/casting-design-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * POST: design a new character or place instead of the library record the piece
 * cast. The library record is untouched; the card becomes a
 * proposal to talk through and draw.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  try {
    return NextResponse.json(await redesignCastingCard(projectId, cardId));
  } catch (error) {
    if (error instanceof CastingDesignError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
