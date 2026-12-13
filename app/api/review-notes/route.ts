import { NextResponse } from "next/server";
import { listReviewNotes } from "@/lib/receipts/review-notes";

export const dynamic = "force-dynamic";

/**
 * The review WORKBENCH: every human verdict, joined to the exact configuration it
 * judged.
 *
 * A verdict on its own is a rubber stamp. What makes the review system worth
 * keeping across model versions is the pairing — "this worked well" beside the
 * recipe, package revision and evidence epoch that produced it, so the same note
 * can be read years later against a different base model and still mean something.
 *
 * Read-only, and deliberately a projection rather than an authority: the receipt
 * remains the record, this only makes it legible (ADR-003 — a GET stays pure).
 */
export async function GET() {
  return NextResponse.json({ notes: listReviewNotes() });
}
