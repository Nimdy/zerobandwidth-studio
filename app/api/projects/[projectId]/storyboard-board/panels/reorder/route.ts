import { NextResponse, type NextRequest } from "next/server";
import { reorderStoryboardPanels, StoryboardBoardConflictError } from "@/lib/projects/store";
import { validateStoryboardPanelOrder } from "@/lib/projects/storyboard-board-contracts";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — set the panel order.
 *
 * The body must be a full permutation. Shape is checked here; uniqueness and
 * set-equality need the board and are checked in the store, which refuses with
 * a 409 rather than silently dropping the panels a partial list omits.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { orderedIds?: unknown } | null;
  const invalid = validateStoryboardPanelOrder(body?.orderedIds);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  try {
    const board = await reorderStoryboardPanels(projectId, body!.orderedIds as string[]);
    if (!board) return NextResponse.json({ error: "Board not found." }, { status: 404 });
    return NextResponse.json({ board });
  } catch (error) {
    if (error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
