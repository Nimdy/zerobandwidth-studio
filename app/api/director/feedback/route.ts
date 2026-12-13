import { NextResponse, type NextRequest } from "next/server";
import { setLedgerFeedback } from "@/lib/director/service";
import { DirectorQualityFeedbackError, recordDirectorQualityFeedback } from "@/lib/director/quality-feedback-server";
import { readDirectorQualityReview } from "@/lib/director/quality-review-server";
import type { DirectorQualityFeedbackInput } from "@/lib/director/quality-review-types";

export const dynamic = "force-dynamic";

/**
 * POST — stored usefulness feedback, or a source-bound quality assessment.
 * Body: { id, reward: 1 | -1 | 0, note? } (a note is stored with its reward;
 * a `status` is refused 409, because finding status is validator-owned), or
 * { quality } alone for a source-bound quality assessment (mixed with any
 * ledger field, 400). 404 for an unknown ledger id or nothing to change.
 * reward 1 = solid execution · -1 = "that's bad, be more careful" · 0 = clear.
 * Finding liveness belongs to the current validator result. Feedback may label
 * usefulness, but it cannot acknowledge/dismiss an unresolved fact out of the
 * active evidence view.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    id?: string;
    reward?: number;
    note?: string;
    status?: string;
    quality?: DirectorQualityFeedbackInput;
  } | null;
  if (body?.quality != null) {
    if (body.id != null || body.reward != null || body.note != null || body.status != null) {
      return NextResponse.json({ error: "Choose either ledger usefulness feedback or an exact quality assessment." }, { status: 400 });
    }
    try {
      const event = recordDirectorQualityFeedback(body.quality);
      const qualityReview = await readDirectorQualityReview(event.projectId, {
        reportRequestId: event.reportRequestId, sourceSha: event.sourceSha,
      });
      return NextResponse.json({ ok: true, event, qualityReview });
    } catch (error) {
      if (error instanceof DirectorQualityFeedbackError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }
  if (!body?.id) {
    return NextResponse.json({ error: "id is required." }, { status: 400 });
  }
  if (body.status != null) {
    return NextResponse.json(
      { error: "Finding status is validator-owned during baseline recovery." },
      { status: 409 },
    );
  }
  let touched = false;
  if (body.reward === 1 || body.reward === -1 || body.reward === 0) {
    touched = setLedgerFeedback(body.id, body.reward as 1 | -1 | 0, body.note) || touched;
  }
  if (!touched) {
    return NextResponse.json({ error: "Unknown ledger id (or nothing to change)." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
