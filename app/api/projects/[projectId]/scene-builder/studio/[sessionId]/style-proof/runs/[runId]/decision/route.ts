import { NextResponse, type NextRequest } from "next/server";

import {
  decideSceneBuilderStyleProof,
  SceneBuilderStyleProofDecisionError,
} from "@/lib/projects/scene-builder-style-proof-decision-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; sessionId: string; runId: string }> };

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Record Discard or Use Style; only Use Style mutates the reviewed session baseline. */
export async function POST(request: NextRequest, { params }: Ctx) {
  let body: unknown;
  try { body = JSON.parse(await request.text()) as unknown; }
  catch { return json({ error: "Style Proof decision must be valid JSON." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Style Proof decision must be an object." }, 400);
  }
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).some((key) => key !== "decision" && key !== "note")
    || (value.decision !== "use-new" && value.decision !== "discard")
    || (value.note !== undefined && value.note !== null && typeof value.note !== "string")
  ) return json({ error: "Style Proof decision must contain decision and optional note only." }, 400);
  try {
    const { projectId, sessionId, runId } = await params;
    const result = await decideSceneBuilderStyleProof({
      projectId,
      sessionId,
      runId,
      decision: value.decision,
      actor: "scene-builder-studio",
      note: value.note as string | null | undefined,
    });
    return json(result, result.inserted ? 201 : 200);
  } catch (error) {
    if (error instanceof SceneBuilderStyleProofDecisionError) {
      return json({ error: error.message, code: error.code }, error.status);
    }
    return json({ error: "Style Proof decision failed." }, 500);
  }
}
