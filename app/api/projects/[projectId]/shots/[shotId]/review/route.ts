import { NextResponse, type NextRequest } from "next/server";
import { saveShotClipReview, ShotClipReviewError } from "@/lib/projects/shot-clip-review-server";
import { isShotApprovalTake } from "@/lib/projects/shot-approval";
import type { ShotReview } from "@/lib/projects/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

const VERDICTS: ShotReview["verdict"][] = ["keep", "reshoot", "undecided"];

/**
 * Save a producer's remarks on a rendered take.
 *
 * OPTIONAL BY DESIGN. This never gates a render and never blocks the pipeline —
 * it replaces the PURPOSE of the old automated QA gate (which scored every LTX
 * 2.3 take against a WAN one) without replacing its mechanism. That gate had no
 * live writer after render batches were paused, so it sat unsatisfiable and
 * froze every project at a permanent BLOCK.
 *
 * The review is bound to the exact clip filename reviewed, so a re-render cannot
 * inherit an opinion of a take nobody watched. That is the precise trap the old
 * gate documented — matching on shot id alone let last week's review vouch for
 * today's frames — and then fell into anyway.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as
    | { verdict?: unknown; notes?: unknown; expectedTake?: unknown }
    | null;
  const verdict = body?.verdict;
  if (!VERDICTS.includes(verdict as ShotReview["verdict"])) {
    return NextResponse.json(
      { error: `verdict must be one of ${VERDICTS.join("/")}.` },
      { status: 400 },
    );
  }
  if (body?.expectedTake !== undefined && !isShotApprovalTake(body.expectedTake)) {
    return NextResponse.json({ error: "expectedTake must contain an exact clip reference and clipRunId." }, { status: 400 });
  }
  try {
    const result = await saveShotClipReview({ projectId, shotId, verdict: verdict as ShotReview["verdict"],
      notes: typeof body?.notes === "string" ? body.notes : "", expectedTake: body?.expectedTake });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ShotClipReviewError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
