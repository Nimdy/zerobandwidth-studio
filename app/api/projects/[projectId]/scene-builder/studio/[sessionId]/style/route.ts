import { NextResponse, type NextRequest } from "next/server";
import { selectSceneBuilderStudioStyle } from "@/lib/projects/store";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance } from "@/lib/projects/destructive-admission";
import { SceneBuilderStudioRefusalError } from "@/lib/projects/scene-builder-studio";
import { logActivity } from "@/lib/projects/activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string; sessionId: string }> };

/**
 * Selects one style Candidate for a Scene Builder Studio session. No render is queued.
 * Body (exactly): `conceptId`, `sourceSetSha256` and `conceptSetSha256`, the last two matching the
 * session's current Reference Pack analysis. Choosing a different concept clears the session's adopted
 * Style Proof, Shot planning and Shot plan. Logs the selection.
 * Returns `{ project }`. 400 on a malformed body; 404 when the project is missing; 409 when the session
 * or concept is missing, the analysis changed, or this project has active generation work (a queued Shot plan
 * reads the selection).
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (
    !body
    || Object.keys(body).some((key) => !["conceptId", "sourceSetSha256", "conceptSetSha256"].includes(key))
    || typeof body.conceptId !== "string"
    || typeof body.sourceSetSha256 !== "string"
    || typeof body.conceptSetSha256 !== "string"
  ) {
    return NextResponse.json({ error: "Exact style selection evidence is required." }, { status: 400 });
  }
  try {
    const { projectId, sessionId } = await params;
    const project = await withProjectTimelineMutationMaintenance(projectId, () => selectSceneBuilderStudioStyle({
      projectId,
      sessionId,
      conceptId: body.conceptId as string,
      expectedSourceSetSha256: body.sourceSetSha256 as string,
      expectedConceptSetSha256: body.conceptSetSha256 as string,
    }));
    if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    await logActivity(projectId, "scene", `Selected Scene Builder style ${body.conceptId} · no render queued`, "info");
    return NextResponse.json({ project }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SceneBuilderStudioRefusalError || error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Selecting a Scene Builder style failed", error);
    return NextResponse.json({ error: "Style selection failed." }, { status: 409 });
  }
}
