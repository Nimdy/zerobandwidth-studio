import { NextResponse, type NextRequest } from "next/server";
import { isAdapterEngineFamily, isAdapterState, type AdapterState } from "@/lib/adapters/adapter-registry";
import { listAdapters } from "@/lib/adapters/adapter-store";

export const dynamic = "force-dynamic";

/**
 * GET: the adapter registry, newest import first (lib/adapters/). Optional
 * `state=candidate,available` and `engineFamily=ltx25-22b` narrow it; the
 * Lab's "Who's in it" picker asks for the states a new Run may name. A read:
 * it never creates the database or changes a row.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const stateParam = params.get("state");
  let states: AdapterState[] | undefined;
  if (stateParam) {
    const requested = stateParam.split(",").map((state) => state.trim()).filter(Boolean);
    const unknown = requested.filter((state) => !isAdapterState(state));
    if (unknown.length > 0) return NextResponse.json({ error: `Unknown adapter state ${unknown.join(", ")}.` }, { status: 400 });
    states = requested as AdapterState[];
  }
  const family = params.get("engineFamily");
  if (family !== null && !isAdapterEngineFamily(family)) {
    return NextResponse.json({ error: `Unknown engine family ${family}.` }, { status: 400 });
  }
  const adapters = listAdapters({
    ...(states ? { states } : {}),
    ...(family ? { engineFamily: family } : {}),
    limit: Number(params.get("limit") ?? 200) || 200,
  });
  return NextResponse.json({ adapters }, { headers: { "cache-control": "no-store" } });
}
