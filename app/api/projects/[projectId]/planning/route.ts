import { planningResponse, readPlanningStageTable } from "@/lib/projects/planning/planning-route-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE PLANNING STAGE TABLE (design §3.2): per registered Director planning
 * stage, the accepted and draft versions, the artist's lock, whether the
 * accepted version is stale and why, finding counts, the upstream inputs not
 * yet accepted, and the planning jobs. Derived on every read; a pure GET.
 */
export async function GET(_request: Request, { params }: Ctx) {
  const { projectId } = await params;
  return planningResponse(() => readPlanningStageTable(projectId));
}
