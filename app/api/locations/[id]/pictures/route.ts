import { NextResponse, type NextRequest } from "next/server";
import { DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { LocationPictureError, drawLocationPictures, readLocationPictures, useLocationPicture } from "@/lib/projects/location-pictures-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const failed = (error: unknown) => {
  if (error instanceof LocationPictureError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof DestructiveMaintenanceBusyError) return NextResponse.json({ error: "The GPU is busy. Use this picture when the drawing in progress finishes." }, { status: 409 });
  throw error;
};

/** GET: the new main pictures drawn for this location, newest first, the words to start from, and what draws them here. Reads only. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const reading = await readLocationPictures(id);
  return reading ? NextResponse.json(reading, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Location not found." }, { status: 404 });
}

/**
 * POST `{ prompt, count? }`: draws `count` (1 to 8, default 4) new main pictures for this location from exactly these words, one Lab
 * Run each through the Lab's admission, worker, guardian and receipt, on klein base's card revision where this machine offers it. 202
 * with the reading. The location's picture does not change.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try { return NextResponse.json(await drawLocationPictures(id, await request.json().catch(() => undefined)), { status: 202 }); }
  catch (error) { return failed(error); }
}

/**
 * PUT `{ runId, sha256 }`: makes one finished new main picture this location's picture. Refused unless it was drawn for this location
 * and is the picture shown; its exact bytes are copied under the location's folder inside the library's fence, which waits for the GPU.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try { return NextResponse.json(await useLocationPicture(id, await request.json().catch(() => undefined))); }
  catch (error) { return failed(error); }
}
