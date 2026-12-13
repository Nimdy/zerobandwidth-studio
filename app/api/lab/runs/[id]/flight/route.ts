import { NextResponse } from "next/server";
import { readLabFlight } from "@/lib/lab/lab-flight-read-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: one Lab Run's flight record, as node spans with their sampler steps
 * and the receipt's ComfyUI window they are checked against. The frozen record
 * when the Lab flight recorder (or its backfill) holds one; otherwise a
 * projection from the trace table marked `provisional · expires <ts>`; 404 for
 * a Run that is not a Lab Run. A read: nothing is written, the backfill
 * included (lib/lab/lab-flight-read-server.ts).
 */
export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const flight = readLabFlight(id);
  if (!flight) return NextResponse.json({ error: "No such Lab Run." }, { status: 404 });
  return NextResponse.json(flight, { headers: { "cache-control": "no-store" } });
}
