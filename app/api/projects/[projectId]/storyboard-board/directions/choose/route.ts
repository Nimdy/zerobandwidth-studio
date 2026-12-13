import { NextResponse, type NextRequest } from "next/server";
import { DirectionError, chooseDirection } from "@/lib/projects/directions-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST: the artist chooses a direction. Body: { optionId,
 * expectedCreatedAt }. Writes the treatment card and the look contract from
 * the option, together, and records the choice. Refused against a set
 * replaced since it was read, and while a panel sketches.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { optionId?: unknown; expectedCreatedAt?: unknown } | null;
  if (typeof body?.optionId !== "string" || typeof body.expectedCreatedAt !== "string") {
    return NextResponse.json({ error: "Name the direction: { optionId, expectedCreatedAt }." }, { status: 400 });
  }
  try {
    const board = await chooseDirection(projectId, body.optionId, body.expectedCreatedAt);
    return NextResponse.json({ board });
  } catch (error) {
    if (error instanceof DirectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
