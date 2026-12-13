import { NextResponse, type NextRequest } from "next/server";
import { listItemRenders } from "@/lib/projects/item-renders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET: every picture this item's reference Runs have produced, newest
 * first, with the exact prompt, seed and size each was drawn from, which one
 * is the image now, and which were drawn from the item's current words (only
 * those can be made the image again). Read-only: a pure SELECT over settled
 * ledger rows, like the location studio's gallery.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const result = await listItemRenders(id);
  if (!result) return NextResponse.json({ error: "Item not found." }, { status: 404 });
  return NextResponse.json({ itemId: id, entries: result.entries }, { headers: { "Cache-Control": "no-store" } });
}
