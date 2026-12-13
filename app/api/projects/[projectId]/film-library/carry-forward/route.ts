import { planningResponse } from "@/lib/projects/planning/planning-route-server";
import { saveFilmLibraryCarryForward } from "@/lib/projects/planning/film-library-carry-forward-server";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST `{ stage }` — "UPDATE · KEEPS YOUR CHOICES" after a swap or removal in Your world. For the look
 * ("film-look") or the cast design ("film-design-presence"), saves a DRAFT that copies the accepted version with only
 * the changed library binding replaced (`saveFilmLibraryCarryForward`), and answers `{ artifact, diff, choice }`:
 * the draft, the change in plain words, and the look's letter to accept it with. Nothing is accepted, chosen or
 * rendered; no planner runs. A locked version, or one out of date for anything but Your world, is refused (409).
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const body = await request.json().catch(() => undefined) as { stage?: unknown } | undefined;
  return planningResponse(async () => {
    if (!body || typeof body.stage !== "string") throw new PlanningError("Send the stage to update.", 400);
    const saved = await saveFilmLibraryCarryForward(projectId, body.stage);
    void logActivity(projectId, "planning", `Carried forward · ${body.stage} · draft v${saved.artifact.version} from v${saved.artifact.metrics.editedFromVersion ?? "?"} · only the changed library binding`, "info");
    return { body: saved };
  });
}
