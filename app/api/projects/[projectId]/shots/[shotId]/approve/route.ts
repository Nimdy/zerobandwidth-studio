import { NextResponse, type NextRequest } from "next/server";
import { approveShotClip, ShotClipReviewError } from "@/lib/projects/shot-clip-review-server";
import { isShotApprovalTake } from "@/lib/projects/shot-approval";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * Approve a shot's completed clip — a trusted render-state transition the
 * browser can't make via the config PATCH route. Requires a rendered clip.
 *
 * The optional `note` is the point of the review system, not decoration.
 * `recordLtxReferenceHumanVerdict` has always accepted one and bound it to the
 * output's exact `artifactSha256`, but this route took `_request` and dropped the
 * body, so every verdict on record reads `note: null`. A verdict without the
 * producer's words says a take was approved and nothing about WHY — and "why" is
 * the only part that transfers to the next model, the next package, or the next
 * configuration. The receipt already carries the recipe identity and evidence
 * epoch beside it, so a note is automatically scoped to the exact lane it judged.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as { note?: unknown; expectedTake?: unknown } | null;
  const expectedTake = body?.expectedTake;
  if (expectedTake !== undefined && !isShotApprovalTake(expectedTake)) {
    return NextResponse.json({ error: "expectedTake must contain an exact clip reference and clipRunId." }, { status: 400 });
  }
  const rawNote = body && typeof body === "object" ? body.note : undefined;
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== "string") {
    return NextResponse.json({ error: "note must be a string." }, { status: 400 });
  }
  // Empty/whitespace collapses to null so a blank textarea does not record an
  // empty observation that reads as "reviewed and had nothing to say".
  const note = typeof rawNote === "string" && rawNote.trim() ? rawNote.trim() : null;
  try {
    const result = await approveShotClip({ projectId, shotId, expectedTake, note });
    return NextResponse.json({ shot: result.shot });
  } catch (error) {
    if (error instanceof ShotClipReviewError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
