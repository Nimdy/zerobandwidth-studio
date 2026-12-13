import { NextResponse, type NextRequest } from "next/server";
import { listTrainingSets } from "@/lib/training/training-set-store";
import { createTrainingSetFromRequest, trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

/**
 * GET ?subjectId=: every Training Set (or one subject's), newest first, each
 * with its dataset digest and counts. A read. The request is typed as Next's
 * route contract requires (an optional first argument fails `next build`'s
 * route check); a direct call with none lists every set.
 */
export async function GET(request: NextRequest) {
  const subjectId = request?.url ? new URL(request.url).searchParams.get("subjectId") : null;
  return NextResponse.json({ sets: listTrainingSets(100, subjectId || null) }, { headers: { "cache-control": "no-store" } });
}

/**
 * POST { subjectId, trigger, name? }: a new, empty Training Set for one
 * character of the library, with the trigger exactly as the artist typed it
 * (refused, never trimmed or invented, when it is empty or has spaces around
 * it).
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A training set request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    return NextResponse.json({ set: await createTrainingSetFromRequest(body) }, { status: 201 });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
