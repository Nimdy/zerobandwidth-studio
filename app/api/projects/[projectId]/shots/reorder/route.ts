import { NextResponse, type NextRequest } from "next/server.js";
import { logActivity } from "@/lib/projects/activity";
import { ReorderError } from "@/lib/projects/shot-reorder";
import { reorderShots, restoreShotOrder } from "@/lib/projects/store";
import {
  DestructiveMaintenanceBusyError,
  withProjectTimelineMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Reorder the film's Shots directly (the artist's own timeline makes a reviewed Shot order proposal instead; this
 * stays for scripts and the restore path's readers).
 * Body: { order: [shotId, ...] } → re-flow shots through the fixed slots in
 * that order (first reorder snapshots the original order).
 *       { restore: true } → put shots back into the snapshotted order.
 * The board's panels follow in the same write.
 *
 * THE FENCE IS THIS PROJECT'S (P3, spec §9.3): `withProjectTimelineMutationMaintenance` refuses while a job of this
 * project is admitted, and never takes the global heavy slot or reads ComfyUI's queue, so a render of another project
 * no longer refuses an edit of this one's order.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    order?: unknown;
    restore?: boolean;
  } | null;

  try {
    return await withProjectTimelineMutationMaintenance(projectId, async () => {
      if (body?.restore === true) {
        const project = await restoreShotOrder(projectId);
        if (!project) {
          return NextResponse.json({ error: "Project not found." }, { status: 404 });
        }
        await logActivity(projectId, "storyboard", "Shot order restored to original.");
        return NextResponse.json({ project });
      }

      const order = body?.order;
      if (
        !Array.isArray(order) ||
        order.length === 0 ||
        !order.every((id): id is string => typeof id === "string")
      ) {
        return NextResponse.json(
          { error: "Body must be { order: [shotId, ...] } or { restore: true }." },
          { status: 400 },
        );
      }

      const project = await reorderShots(projectId, order);
      if (!project) {
        return NextResponse.json({ error: "Project not found." }, { status: 404 });
      }
      await logActivity(projectId, "storyboard", "Shots reordered on the timeline.");
      return NextResponse.json({ project });
    });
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
