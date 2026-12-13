import { NextResponse, type NextRequest } from "next/server";
import { readPoolView } from "@/lib/system/pool-ledger-server";

export const dynamic = "force-dynamic";

/** A window id: one Run's span, or one whole memwatch log by its file name. */
const WINDOW_ID = /^(?:run:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|log:[a-z0-9][a-z0-9._-]{0,63}\.log)$/i;

/**
 * GET: the Pool (Visualize, Machine mode): the DGX Spark's unified memory by
 * owner, second by second, over one window, from the counters the cockpit
 * recorded (each flight seal's torch allocator series, the memwatch
 * sampler's MemAvailable and ComfyUI VmRSS), with MemTotal read on this host
 * now, the unattributed remainder computed and drawn, the Runs, planning
 * passes, ComfyUI lives, kills and switches that meet the window, and the
 * ledger's own self-test.
 *
 * `?window=run:<id>` (a Run's span) or `?window=log:<file>` (a whole memwatch
 * log); without it, the newest Run whose flight record kept a torch series.
 * A read: nothing is written or run. Machine records about this host: no export
 * or publishable route reads this.
 */
export async function GET(request: NextRequest) {
  const window = request.nextUrl.searchParams.get("window");
  if (window !== null && !WINDOW_ID.test(window)) {
    return NextResponse.json({ error: "window must be run:<run id> or log:<memwatch file name>." }, { status: 400 });
  }
  return NextResponse.json(readPoolView(window), { headers: { "cache-control": "no-store" } });
}
