import { NextResponse, type NextRequest } from "next/server";
import { DirectionError, directionFrameEngines, writeStoryboardDirections } from "@/lib/projects/directions-server";
import { readDirectionsProgress } from "@/lib/projects/directions-progress";
import { projectBibleSource, projectBibleView } from "@/lib/projects/project-bible";
import { getProject } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/** GET: the three directions on the board, how much of the manifest the Director has read, and the writing pass as it runs. A pure read. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const view = projectBibleView(projectBibleSource(project), project.bible);
  return NextResponse.json({
    directions: project.storyboardBoard?.directions ?? null,
    bible: { read: view.read, total: view.total, complete: view.complete },
    /* the last or running writing pass, call by call, for the status window */
    progress: readDirectionsProgress(projectId),
    /* the models this machine can draw the frames with; klein only where its weights are */
    ...directionFrameEngines(),
  });
}

/**
 * POST: write Direction A, B and C from the Project Bible on the local brain,
 * replacing the last set. Body: { note? } for a Change or a Combine. A
 * planning write: no job, no receipt, nothing queued; drawing the frames is a
 * separate act on the concept lane.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { note?: unknown } | null;
  if (body?.note !== undefined && typeof body.note !== "string") return NextResponse.json({ error: "note must be text." }, { status: 400 });
  try {
    const { board, dropped } = await writeStoryboardDirections(projectId, { note: body?.note as string | undefined });
    return NextResponse.json({ directions: board.directions, dropped });
  } catch (error) {
    if (error instanceof DirectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
