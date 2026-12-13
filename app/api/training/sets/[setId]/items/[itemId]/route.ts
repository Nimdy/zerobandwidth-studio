import { NextResponse, type NextRequest } from "next/server";
import { patchTrainingItemFromRequest, trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ setId: string; itemId: string }> };

/**
 * PATCH { caption?, role?, droppedReason?, why?, tags? }: change one item's
 * words, role, why (one line, at most 200 characters) or coverage tags. The
 * item's bytes and lineage never change. The set's digest moves with a
 * caption or role edit (never with why or tags); a Training Run already
 * queued keeps the snapshot it froze.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { setId, itemId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "An item change must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    return NextResponse.json({ item: patchTrainingItemFromRequest(setId, itemId, body) });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
