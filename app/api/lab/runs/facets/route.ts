import { NextResponse, type NextRequest } from "next/server";
import { LabTakeQueryError, labTakeFacets, labTakeJson, labTakeSearchInputFromParams } from "@/lib/lab/lab-take-search-server";

export const dynamic = "force-dynamic";

/**
 * GET: the Runs browser's facets for a search (`q`, `lock`, `tz`, `takes`):
 * disjunctive counts per tool, status, package, lane, star, tag, lineage and
 * note, the local days holding a match under the whole search, the total, the
 * universe the search narrows, how many are in flight, and the head cursor the
 * browser's `since` polls with (lib/lab/lab-take-search-server.ts). A read;
 * this static segment wins over `[id]`.
 */
export async function GET(request: NextRequest) {
  try {
    const body = labTakeFacets(labTakeSearchInputFromParams(request.nextUrl.searchParams));
    return labTakeJson(request.headers?.get("accept-encoding"), body);
  } catch (error) {
    if (error instanceof LabTakeQueryError) return NextResponse.json(error.body(), { status: 400, headers: { "cache-control": "no-store" } });
    throw error;
  }
}
