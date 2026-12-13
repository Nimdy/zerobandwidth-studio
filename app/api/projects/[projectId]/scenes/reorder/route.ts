import { NextResponse, type NextRequest } from "next/server.js";
import { logActivity } from "@/lib/projects/activity";
import { ReorderError } from "@/lib/projects/shot-reorder";
import { reorderScenes } from "@/lib/projects/store";
import {
  DestructiveMaintenanceBusyError,
  withProjectTimelineMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Reorder SCENES. Body: { order: [sceneNumber, ...] } — the existing scene numbers in their new
 * order (e.g. [2,1,3] moves scene 2 to the front). Renumbers the shots, re-flows the timeline,
 * and re-keys the per-scene cast/location/look maps so a scene's assignments follow it. The board's
 * panels follow the Shots in the same write.
 *
 * Fenced by THIS project's admitted work only (`withProjectTimelineMutationMaintenance`, P3): a render
 * of another project no longer refuses it; a render of one of this project's Shots still does.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { order?: unknown } | null;
  const order = body?.order;
  if (
    !Array.isArray(order) ||
    order.length === 0 ||
    !order.every((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0)
  ) {
    return NextResponse.json(
      { error: "Body must be { order: [sceneNumber, ...] } of positive integers." },
      { status: 400 },
    );
  }

  try {
    return await withProjectTimelineMutationMaintenance(
      projectId,
      async () => {
        const project = await reorderScenes(projectId, order);
        if (!project) {
          return NextResponse.json({ error: "Project not found." }, { status: 404 });
        }
        await logActivity(projectId, "storyboard", `Scenes reordered → ${order.join(", ")}.`);
        return NextResponse.json({ project });
      },
    );
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json(
        { error: error.message, activeShotIds: error.activeShotIds },
        { status: 409 },
      );
    }
    if (error instanceof ReorderError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
