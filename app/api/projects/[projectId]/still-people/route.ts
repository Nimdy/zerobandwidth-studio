import { getProject } from "@/lib/projects/store";
import { filmStillPeopleChecks } from "@/lib/projects/film-still-people-server";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ projectId: string }> };

/**
 * GET — how many people each Film shot's current still shows, as the picture reader counted it, beside how many the
 * shot plans: `{ checks: { [shotId]: { keyframeRunId, expected, state: "waiting" | "read" | "failed", people, where,
 * error, readAt } } }`. Advisory only and read-only: the counting is the QA worker's, never started here.
 */
export async function GET(_request: Request, { params }: Context) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return Response.json({ error: "Project not found." }, { status: 404 });
  try { return Response.json({ checks: filmStillPeopleChecks(project) }); }
  catch (error) {
    console.error("Reading the Film stills' people counts failed", error);
    return Response.json({ error: "The people counts could not be read." }, { status: 500 });
  }
}
