import { NextResponse, type NextRequest } from "next/server";
import { ActiveRunOwnershipError, StoryboardBoardConflictError } from "@/lib/projects/store";
import { SceneBuilderStudioRefusalError } from "@/lib/projects/scene-builder-studio";
import { adoptSceneBuilderShotPlanAsPanels } from "@/lib/projects/scene-builder-adopt-server";
import {
  DestructiveMaintenanceBusyError,
  withProjectSourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import { logActivity } from "@/lib/projects/activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string; sessionId: string }> };

/**
 * POST -- adopt a reviewed Scene Builder plan onto the storyboard board, as
 * panels. No Shot is written here: Build is the one writer of shots, a
 * separate press once the producer has approved the board. No render is queued.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (
    !body
    || Object.keys(body).some((key) => !["shotPlanId", "replaceProject"].includes(key))
    || typeof body.shotPlanId !== "string"
    || typeof body.replaceProject !== "boolean"
  ) return NextResponse.json({ error: "Exact reviewed Shot plan adoption is required." }, { status: 400 });
  const { projectId, sessionId } = await params;
  try {
    const result = await withProjectSourceMutationMaintenance(
      projectId,
      "Adopt reviewed Scene Builder plan onto the storyboard board",
      () => adoptSceneBuilderShotPlanAsPanels({
        projectId,
        sessionId,
        shotPlanId: body.shotPlanId as string,
        replaceProject: body.replaceProject as boolean,
      }),
    );
    if (result.outcome === "not-found") return NextResponse.json({ error: "Project not found." }, { status: 404 });
    if (result.outcome === "board-not-empty") {
      return NextResponse.json({
        error: `The board already holds ${result.panelCount} panel${result.panelCount === 1 ? "" : "s"}. `
          + "Replace them, or adopt a scene-scoped plan.",
      }, { status: 409 });
    }
    if (result.outcome === "too-many-panels") {
      return NextResponse.json({ error: `A board holds at most 108 panels; this would make ${result.panelCount}.` }, { status: 409 });
    }
    await logActivity(
      projectId, "scene",
      `Adopted ${result.panelCount} reviewed Scene Builder panel${result.panelCount === 1 ? "" : "s"} onto the board · no shot written, no render queued`,
      "good",
    );
    return NextResponse.json(
      { board: result.board, count: result.panelCount, notes: result.notes },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof ActiveRunOwnershipError || error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: "Stop active renders before replacing the board." }, { status: 409 });
    }
    if (error instanceof SceneBuilderStudioRefusalError || error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Adopting a Scene Builder plan failed", error);
    return NextResponse.json({ error: "Plan adoption failed." }, { status: 409 });
  }
}
