import { NextResponse, type NextRequest } from "next/server";

import {
  admitCharacterLookWorkflowPackage,
  CharacterLookWorkflowPackageAdmissionError,
  projectCharacterLookWorkflowPackage,
} from "@/lib/projects/character-look-workflow-package-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; lookId: string }> };

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** POST — one Easy command admits a fresh receipted Character Look option. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as unknown;
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0) {
        return json({ error: "Character Look generation uses Recipe defaults and accepts no controls." }, 400);
      }
    }
    const { id, lookId } = await params;
    return json(await admitCharacterLookWorkflowPackage({ characterId: id, lookId }), 202);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return json({ error: "Character Look generation body must be valid JSON." }, 400);
    }
    if (error instanceof CharacterLookWorkflowPackageAdmissionError) {
      return json({
        ...(error.projection ?? {}),
        error: error.message,
        runId: error.runId,
      }, error.status);
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Character Look Run admission failed", error);
    return json({ error: "Character Look Run admission failed." }, 500);
  }
}

/** GET — pure current Look + latest durable Run projection. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id, lookId } = await params;
  const projection = await projectCharacterLookWorkflowPackage(id, lookId);
  return projection
    ? json(projection)
    : json({ error: "Character Look not found." }, 404);
}
