import { NextResponse } from "next/server";
import { getProject } from "@/lib/projects/store";
import { readShotTake } from "@/lib/projects/shot-take-reading-server";

export const dynamic = "force-dynamic";

/**
 * GET — the reading of the take on screen for one Shot (the Run in `shot.clipRunId`, else the latest), as
 * `{ reading }`. Pure projection over receipts
 * and telemetry; it renders nothing and mutates nothing.
 *
 * Exists because the readings were already being recorded on every render and
 * no surface a producer uses showed them. `/studio/takes` did, on a page of its
 * own, which was deleted as a second door onto data that belongs beside the clip.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ projectId: string; shotId: string }> },
) {
  const { projectId, shotId } = await params;
  /*
   * READ THE RUN THAT PRODUCED THE CLIP ON SCREEN, not the newest run.
   *
   * Without this the panel judged a RESTORED take with the numbers of the take
   * it replaced -- "bad / Identity failed: reshoot" printed over a clip whose
   * own run cleared every control. `restoreShotTake` moves clip, clipRunId and
   * output together for exactly this reason; the reader simply was not asking.
   */
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  return NextResponse.json({ reading: readShotTake(shotId, shot?.clipRunId ?? null) });
}
