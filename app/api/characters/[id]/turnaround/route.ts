import { NextResponse, type NextRequest } from "next/server";

import { makeCharacterTurnaround } from "@/lib/projects/character-turnaround-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST — the machine's half of a character's turnaround: for
 * the NEXT view the character lacks (Full Body, then Headshot for a
 * front-sourced character, then Side, Back), issue a candidate, accept it and
 * admit its Run through the studio's managed-reference lifecycle. The review
 * and the adoption stay the artist's, in the studio; the other missing views,
 * and a view the lifecycle cannot start yet, are reported as waiting, in its
 * words. 202 when a Run was queued, else 200; 404 for an unknown character.
 * Idempotent: call again after a review to advance.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const result = await makeCharacterTurnaround(id);
  if (result.outcome === "no-character") return NextResponse.json({ error: "Character not found." }, { status: 404 });
  return NextResponse.json(result, { status: result.queued.length > 0 ? 202 : 200 });
}
