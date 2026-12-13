import { NextResponse, type NextRequest } from "next/server";
import {
  deleteStoryboardPanel,
  getStoryboardBoard,
  StoryboardBoardConflictError,
  updateStoryboardPanel,
} from "@/lib/projects/store";
import { pickStoryboardPanelEdit } from "@/lib/projects/storyboard-board-contracts";
import { validateStoryboardPanelInput } from "@/lib/projects/storyboard-panel-contract";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; panelId: string }> };

/**
 * PATCH — edit one panel.
 *
 * NO MAINTENANCE WRAPPER, deliberately. The scoped active-job check for a panel
 * IS the CAS token: `updateStoryboardPanel` refuses while THIS panel's own Run
 * owns it and is indifferent to every other render. Wrapping this in the
 * project-scoped source-mutation helper would take the global slot — that helper
 * is a straight alias for the destructive path — and refuse every board edit for
 * the duration of any render, which AGENTS.md ("Keep creative and execution
 * authority clear": source edits use scoped active-job checks) rules out.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { projectId, panelId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Send a panel object." }, { status: 400 });
  }
  const patch = pickStoryboardPanelEdit(body);
  const invalid = validateStoryboardPanelInput(patch, { require: false });
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  try {
    const panel = await updateStoryboardPanel(projectId, panelId, patch);
    if (!panel) return NextResponse.json({ error: "Panel not found." }, { status: 404 });
    return NextResponse.json({ panel, board: await getStoryboardBoard(projectId) });
  } catch (error) {
    if (error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

/**
 * DELETE — drop one panel and re-densify the order.
 *
 * A SOURCE mutation, not a destructive one: the record goes, the sketch PNG
 * stays in ComfyUI output, and no GPU memory is freed. The store refuses while
 * a Run owns the panel.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId, panelId } = await params;
  try {
    const board = await deleteStoryboardPanel(projectId, panelId);
    if (!board) return NextResponse.json({ error: "Panel not found." }, { status: 404 });
    return NextResponse.json({ board });
  } catch (error) {
    if (error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
