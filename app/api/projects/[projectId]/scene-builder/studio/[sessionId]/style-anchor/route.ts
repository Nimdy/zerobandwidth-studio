import { NextResponse, type NextRequest } from "next/server";

import { selectSceneBuilderStudioStyleAnchor } from "@/lib/projects/store";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance } from "@/lib/projects/destructive-admission";
import { SceneBuilderStudioRefusalError } from "@/lib/projects/scene-builder-studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; sessionId: string }> };

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * CPU-only producer decision: bind one uploaded source as Style Proof authority. A different source clears the
 * session's selected style, adopted Style Proof, Shot planning and Shot plan.
 * Returns `{ project }`. 400 on a malformed body; 404 when the project is missing; 409 when the session or source is
 * missing, the analysis changed, or this project has active generation work (a Style Proof draws from the anchor,
 * and a queued Shot plan reads the style it clears).
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { projectId, sessionId } = await params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (
    !body
    || Object.keys(body).sort().join(",")
      !== "conceptSetSha256,sourceArtifactId,sourceSetSha256"
    || typeof body.sourceArtifactId !== "string"
    || typeof body.sourceSetSha256 !== "string"
    || typeof body.conceptSetSha256 !== "string"
  ) {
    return json({ error: "Style-anchor selection requires one exact Reference Pack source and current analysis hashes." }, 400);
  }
  try {
    const project = await withProjectTimelineMutationMaintenance(projectId, () => selectSceneBuilderStudioStyleAnchor({
      projectId,
      sessionId,
      sourceArtifactId: body.sourceArtifactId as string,
      expectedSourceSetSha256: body.sourceSetSha256 as string,
      expectedConceptSetSha256: body.conceptSetSha256 as string,
    }));
    return project ? json({ project }) : json({ error: "Project not found." }, 404);
  } catch (error) {
    if (error instanceof SceneBuilderStudioRefusalError || error instanceof DestructiveMaintenanceBusyError) {
      return json({ error: error.message }, 409);
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Selecting a Scene Builder style anchor failed", error);
    return json({ error: "Style anchor could not be selected." }, 409);
  }
}
