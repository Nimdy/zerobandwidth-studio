import { NextResponse, type NextRequest } from "next/server";
import {
  DestructiveMaintenanceBusyError,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import {
  LocationAngleError,
  applyLocationAnglePicks,
  drawLocationAngle,
  keepLocationAngle,
  readLocationAngles,
} from "@/lib/projects/location-angles-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET: the location's views in one reading: its wide and its words, every kept
 * view (a slot view kept
 * before a location held many is marked legacy), every drawing newest first
 * with its Lab Run's state and its pick, how many picks wait for the GPU, the
 * drawing the GPU is on now, each kind's newest kept picture for the
 * References card, and what this machine draws them with. Nothing is queued.
 * The one write: picks recorded while the GPU was busy are copied into the
 * location's coverage (and un-picks taken out) when the GPU is free now,
 * inside the library's source-mutation fence; while it is busy they wait.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const sweep = await applyLocationAnglePicks(id);
  const reading = await readLocationAngles(id, {}, sweep);
  if (!reading) return NextResponse.json({ error: "Location not found." }, { status: 404 });
  return NextResponse.json(reading, { headers: { "Cache-Control": "no-store" } });
}

/**
 * POST `{ kind, toward, from, setting?, seed?, count? }`: draw one angle `count`
 * times (1 to 8, default 1) as candidates. `setting` ("interior" or
 * "exterior") is where the viewpoint stands, as the caller states it; without
 * it a side or reverse view keeps the measured room wording. Side and closer
 * edit the location's own picture, bound by its digest; reverse is drawn by
 * the place lane from its words and its world's look with the clause. One Lab
 * Run per drawing through the Lab's admission, worker, guardian and receipt,
 * admitted in order with its own seed (a seed asked for, then the ones after
 * it); a drawing never becomes a view on its own. 202 with
 * `{ location, draw, draws, refused }`: `draw` is the first, `draws` all of
 * them, `refused` why a later admission stopped.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await request.json().catch(() => undefined);
  try {
    const drawn = await drawLocationAngle(id, body);
    return NextResponse.json(drawn, { status: 202 });
  } catch (error) {
    if (error instanceof LocationAngleError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * PUT `{ runId, sha256 }`: keep one finished drawing as one of the location's
 * views, the artist's press. Refused unless the drawing is this location's,
 * its picture is the one shown and still the bytes its Run recorded, and it
 * was made from what the location is now. Its bytes are copied under the
 * location's folder and appended to its coverage (any number of each kind);
 * a slot view kept before stays as stored. Inside the library's
 * source-mutation fence, so it is refused while a GPU job is active (a pick,
 * `PUT .../angles/picks`, is not). Queues nothing and writes no receipt.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await request.json().catch(() => undefined);
  try {
    return await withLibrarySourceMutationMaintenance(id, "Keep a location angle", async () => {
      const kept = await keepLocationAngle(id, body);
      return NextResponse.json(kept);
    });
  } catch (error) {
    if (error instanceof LocationAngleError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof DestructiveMaintenanceBusyError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
