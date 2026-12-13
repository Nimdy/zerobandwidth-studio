import { planningResponse, postPlanningRun } from "@/lib/projects/planning/planning-route-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; stage: string }> };

/**
 * POST `{ key?, note? }`: queue one planning pass. 202 `{ planningJobId }`;
 * the in-process planning runner takes it from there. Refused while an
 * upstream input has nothing accepted, while the accepted version is locked,
 * and while the same pass is already queued or running.
 *
 * POST `{ all: true }` on a Film stage planned in separate parts (its places,
 * its scenes' blocking, their shot lists): queue every pass of the stage that
 * nothing answers yet, each through the same admission, to run one after
 * another. 202 when anything was queued or kept for its picture, else 200;
 * `{ queued, kept, waiting, active, review, accepted }` names each part and,
 * for one that waits, what it waits on. Nothing is accepted, and an accepted,
 * drafted or running part is never run again by it.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  const text = await request.text().catch(() => "");
  let body: unknown;
  try {
    body = text.trim() ? JSON.parse(text) : undefined;
  } catch {
    return Response.json({ error: "The request body must be JSON." }, { status: 400 });
  }
  return planningResponse(() => postPlanningRun(projectId, stage, body));
}
