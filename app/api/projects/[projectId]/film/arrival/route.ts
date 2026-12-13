import { NextResponse, type NextRequest } from "next/server";
import { filmArrivalMapKind } from "@/lib/film/arrival-model";
import { filmArrivalFilmView, filmArrivalMapBytes, filmArrivalShotView } from "@/lib/film/arrival-view-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET — the Arrival Map's reads (Visualize v2). A read: nothing is written.
 *
 *   (no shot)              the film's set pieces (its bridges, by what their
 *                          Runs' receipts say executed), each with its trail,
 *                          and the instrument's known answers
 *   ?shot=<id>             one set piece in full: opening, landing, lineage,
 *                          seed and output counter from the receipt, the
 *                          executed graph's guides by link, the measurement
 *   ?shot=<id>&map=ends|stills[&tile=1]
 *                          the map's samples: uint16 little-endian (a browser
 *                          decodes a 16-bit PNG to 8 bits), served only when
 *                          the PNG on disk is the one the receipt names
 *   ?shot=<id>&map=edit    |landing - opening| at 480 lines, an 8-bit PNG
 *
 * The maps are measured by the film's CPU pass (POST .../film/soundtrack
 * { action: "measure" }, lib/film/soundtrack-runner-server.ts), never here.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const search = request.nextUrl.searchParams;
  const shotId = search.get("shot");
  const mapParam = search.get("map");
  if (!shotId) {
    if (mapParam !== null) return NextResponse.json({ error: "map needs a shot." }, { status: 400 });
    const view = await filmArrivalFilmView(projectId);
    if (!view) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
  }
  if (mapParam === null) {
    const view = await filmArrivalShotView(projectId, shotId);
    if ("error" in view) return NextResponse.json({ error: view.error }, { status: view.status });
    return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
  }
  const kind = filmArrivalMapKind(mapParam);
  if (!kind) return NextResponse.json({ error: "map is ends, stills or edit." }, { status: 400 });
  const map = await filmArrivalMapBytes(projectId, shotId, kind, search.get("tile") === "1");
  if ("error" in map) return NextResponse.json({ error: map.error }, { status: map.status });
  if (request.headers.get("if-none-match") === map.headers.etag) return new Response(null, { status: 304, headers: { etag: map.headers.etag } });
  return new Response(new Uint8Array(map.body), { headers: { ...map.headers, "cache-control": "private, max-age=31536000, immutable" } });
}
