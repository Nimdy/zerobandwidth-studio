import { NextResponse, type NextRequest } from "next/server";
import { LocationAngleError, promoteLocationAngle } from "@/lib/projects/location-angles-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST `{ runId, sha256, name }`: make one finished drawing of this location
 * its own place. A NEW library location, in the same world as
 * this one (its `parentId`), whose picture is the drawing's exact bytes copied
 * under its own folder and hashed again, whose words are the thing the view
 * looks toward then this location's words, and which records where it came
 * from (`promotedFrom`). Refused like Keep for a drawing that is not this
 * location's, not finished, not the picture shown, or drawn from an earlier
 * picture or words. This location is only read. 201 with `{ location, from }`.
 * Queues nothing and writes no receipt.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await request.json().catch(() => undefined);
  try {
    return NextResponse.json(await promoteLocationAngle(id, body), { status: 201 });
  } catch (error) {
    if (error instanceof LocationAngleError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
