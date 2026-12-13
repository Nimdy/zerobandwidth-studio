import { acceptPlanningStageArtifact, planningResponse } from "@/lib/projects/planning/planning-route-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; stage: string }> };

/**
 * POST `{ artifactId, choice?, acknowledge?, confirm? }`: the gate. Makes a
 * draft the accepted version of its (kind, key), superseding the previous one
 * in the same transaction, then runs the stage's projection hook when it has
 * one. `choice` is required where the stage offers options (a look's pitch
 * letter: 400 when missing, 422 when not an option) and refused (400) where it
 * does not; `acknowledge` is the artist's note accepting open blocks (without
 * it, open blocks are 409); `confirm` lists hand-edited panel ids the
 * projection may replace.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  const body = await request.json().catch(() => undefined);
  return planningResponse(() => acceptPlanningStageArtifact(projectId, stage, body));
}
