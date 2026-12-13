import { NextResponse, type NextRequest } from "next/server";
import { CastingDesignError, editCastingCardWords } from "@/lib/projects/casting-design-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * PATCH: the artist's own words on a casting card. Body: any of
 * { role, subject, description, picture }. A planning write: nothing is drawn,
 * and an official card's words are refused (they are the record's).
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Send the words to change." }, { status: 400 });
  const words: { role?: string; subject?: string; description?: string; picture?: string } = {};
  for (const field of ["role", "subject", "description", "picture"] as const) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== "string") return NextResponse.json({ error: `${field} must be text.` }, { status: 400 });
    words[field] = body[field] as string;
  }
  if (Object.keys(words).length === 0) return NextResponse.json({ error: "Send the words to change." }, { status: 400 });
  try {
    return NextResponse.json(await editCastingCardWords(projectId, cardId, words));
  } catch (error) {
    if (error instanceof CastingDesignError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
