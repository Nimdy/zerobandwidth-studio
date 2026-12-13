import { NextResponse, type NextRequest } from "next/server";
import {
  CharacterMotionReferenceError,
  composeCharacterMotionReference,
  projectCharacterMotionReference,
} from "@/lib/projects/character-motion-reference-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET: the character's composed motion reference, the views it is built from, and whether it is stale. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try {
    return NextResponse.json(await projectCharacterMotionReference(id));
  } catch (error) {
    if (error instanceof CharacterMotionReferenceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * POST: compose the character's motion reference from its current Full Body,
 * Headshot and Back, and record it. Body: { backdrop?: "own" | "black" }. CPU
 * only: it queues no ComfyUI prompt, claims no GPU slot and writes no receipt.
 * A clip's reference lane binds it in place of the raw source.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { backdrop?: unknown } | null;
  if (body?.backdrop !== undefined && body.backdrop !== "own" && body.backdrop !== "black") {
    return NextResponse.json({ error: "backdrop must be \"own\" or \"black\"." }, { status: 400 });
  }
  try {
    const composed = await composeCharacterMotionReference(id, body?.backdrop ? { backdrop: body.backdrop as "own" | "black" } : {});
    return NextResponse.json(composed, { status: 201 });
  } catch (error) {
    if (error instanceof CharacterMotionReferenceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
