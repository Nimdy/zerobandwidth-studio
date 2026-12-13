import { lockPlanningStage, planningResponse } from "@/lib/projects/planning/planning-route-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; stage: string }> };

/**
 * POST `{ key, locked }`: the artist's lock on the accepted version. A locked
 * version still reports when it has gone stale; it is simply never replaced
 * by a pass until it is unlocked.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  const body = await request.json().catch(() => undefined);
  return planningResponse(() => lockPlanningStage(projectId, stage, body));
}
