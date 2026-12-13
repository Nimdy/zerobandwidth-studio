import { NextResponse, type NextRequest } from "next/server";
import { listLocationRenders } from "@/lib/projects/location-renders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET: every picture this location's establishing Runs have produced, newest
 * first, with the exact prompt, seed and size each was drawn from, which one
 * is the image now, and which were drawn from the record's current words (only
 * those can be made the image again). Read-only: a pure SELECT over settled
 * ledger rows, like the storyboard panel's history.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const result = await listLocationRenders(id);
  if (!result) return NextResponse.json({ error: "Location not found." }, { status: 404 });
  return NextResponse.json({ locationId: id, entries: result.entries }, { headers: { "Cache-Control": "no-store" } });
}
