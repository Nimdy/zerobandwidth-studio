import { NextResponse, type NextRequest } from "next/server";

import {
  admitSceneBuilderStyleProofSet,
  projectSceneBuilderStyleProofSet,
  SceneBuilderStyleProofAdmissionError,
} from "@/lib/projects/scene-builder-style-proof-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; sessionId: string }> };

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Admit one exact comparison batch with a shared seed and one proof per concept. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as unknown;
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0) {
        return json({ error: "Style Proof comparison uses fixed Recipe inputs and accepts no controls." }, 400);
      }
    }
    const { projectId, sessionId } = await params;
    return json(await admitSceneBuilderStyleProofSet({ projectId, sessionId }), 202);
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "Style Proof request must be valid JSON." }, 400);
    if (error instanceof SceneBuilderStyleProofAdmissionError) {
      return json({ ...(error.projection ?? {}), error: error.message, runId: error.runId }, error.status);
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Style Proof admission failed", error);
    return json({ error: "Style Proof admission failed." }, 500);
  }
}

/** Read the newest coherent, durable Style Proof comparison batch. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, sessionId } = await params;
  const projection = await projectSceneBuilderStyleProofSet(projectId, sessionId);
  return projection ? json(projection) : json({ error: "Scene Builder analysis not found." }, 404);
}
