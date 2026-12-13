import { NextResponse, type NextRequest } from "next/server";
import {
  addStoryboardPanel,
  getStoryboardBoard,
  StoryboardBoardConflictError,
} from "@/lib/projects/store";
import { pickStoryboardPanelEdit } from "@/lib/projects/storyboard-board-contracts";
import { validateStoryboardPanelInput } from "@/lib/projects/storyboard-panel-contract";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — add one panel.
 *
 * No maintenance wrapper: adding a planning record frees no GPU memory and
 * deletes no file, which is the test the destructive machinery exists for. The
 * board's own cap is enforced in the store, where the panel count lives.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Send a panel object." }, { status: 400 });
  }
  const input = pickStoryboardPanelEdit(body);
  const invalid = validateStoryboardPanelInput(input, { require: true });
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  try {
    const panel = await addStoryboardPanel(projectId, input as never);
    if (!panel) {
      return NextResponse.json({ error: "Open the board before adding panels." }, { status: 404 });
    }
    return NextResponse.json({ panel, board: await getStoryboardBoard(projectId) }, { status: 201 });
  } catch (error) {
    /*
     * ARMED, not swallowed. `StoryboardBoardConflictError` is a producer-facing
     * refusal; unarmed it surfaces as a bare 500 with an empty body, and a
     * refusal a producer cannot read is indistinguishable from a bug. Anything
     * else rethrows.
     */
    if (error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
