import { NextResponse, type NextRequest } from "next/server";

import {
  CharacterLookDecisionError,
  decideCharacterLookRun,
} from "@/lib/projects/character-look-decision-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = {
  params: Promise<{ id: string; lookId: string; runId: string }>;
};

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** POST — record Discard or Use New; only Use New mutates the Look image. */
export async function POST(request: NextRequest, { params }: Ctx) {
  let body: unknown;
  try {
    body = JSON.parse(await request.text()) as unknown;
  } catch {
    return json({ error: "Character Look decision must be valid JSON." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Character Look decision must be an object." }, 400);
  }
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).some((key) => key !== "decision" && key !== "note")
    || (value.decision !== "use-new" && value.decision !== "discard")
    || (value.note !== undefined && value.note !== null && typeof value.note !== "string")
  ) {
    return json({ error: "Character Look decision must contain decision and optional note only." }, 400);
  }
  try {
    const { id, lookId, runId } = await params;
    const result = await decideCharacterLookRun({
      characterId: id,
      lookId,
      runId,
      decision: value.decision,
      actor: "character-studio-easy-mode",
      note: value.note as string | null | undefined,
    });
    return json(result, result.inserted ? 201 : 200);
  } catch (error) {
    if (error instanceof CharacterLookDecisionError) {
      return json({ error: error.message, code: error.code }, error.status);
    }
    return json({ error: "Character Look decision failed." }, 500);
  }
}
