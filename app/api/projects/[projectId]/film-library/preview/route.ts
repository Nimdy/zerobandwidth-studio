import { planningResponse } from "@/lib/projects/planning/planning-route-server";
import { previewFilmLibraryChange } from "@/lib/projects/planning/film-library-impact-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST `{ filmLibrary }` — WHAT A CHANGE TO YOUR WORLD WOULD PUT OUT OF DATE. A read: nothing is written, nothing runs.
 *
 * The proposed picks and swaps (`Project.filmLibrary`, the shape the project PATCH takes) are checked as the PATCH
 * checks them, and the film's accepted versions are compared from what each recorded: `impact.affected` lists every
 * stage and key that would go out of date, why, and whether Update carries it forward keeping the artist's choices
 * ("carry-forward"), runs the Director ("pass") or is held by a lock ("locked"), and when ("now", or "after-look" once
 * the look is updated); `impact.stays` and `impact.keeps` say what stays; `impact.sentence` says it in plain words.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const body = await request.json().catch(() => undefined);
  return planningResponse(async () => ({ body: await previewFilmLibraryChange(projectId, body) }));
}
