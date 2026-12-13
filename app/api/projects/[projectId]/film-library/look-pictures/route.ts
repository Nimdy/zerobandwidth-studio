import { planningResponse, queuePlanningRun } from "@/lib/projects/planning/planning-route-server";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { ensureFilmPlaceHomes, filmPlacesNotFromPicture } from "@/lib/projects/planning/film-place-home-server";
import { logActivity } from "@/lib/projects/activity";
import { refusalText } from "@/lib/server/refusal-text";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — "USE THE PICTURES FROM MY LOOK". Gives each place of the chosen look its look's picture as its Canvas location's own,
 * then queues every place whose words were not written from its picture to be written again from what it shows. The accepted
 * versions stand until the artist accepts the new ones; earlier pictures stay in the location's renders. A place that could not
 * start is said and never stops the others. Answers `{ places, failed }`.
 */
export async function POST(_request: Request, { params }: Ctx) {
  const { projectId } = await params;
  return planningResponse(async () => {
    const made = await ensureFilmPlaceHomes(projectId, { accepted: true });
    const places: string[] = [];
    let failed = made.failed;
    for (const key of new Set([...made.places, ...await filmPlacesNotFromPicture(projectId)])) {
      try { await queuePlanningRun(projectId, "film-design-place", { key, fresh: true }); places.push(key); }
      catch (error) { failed ??= refusalText(error, "the detail is in the server log", "Writing a place from its picture could not start"); }
    }
    if (!places.length) throw new PlanningError(failed ? `Nothing was started: ${failed}` : "Your places are already written from the pictures of your look.", 409);
    void logActivity(projectId, "planning", `Places are written from their look's pictures · ${places.length}`, "info");
    return { body: { places, failed } };
  });
}
