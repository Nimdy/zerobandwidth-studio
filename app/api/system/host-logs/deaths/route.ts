import { NextResponse } from "next/server";
import { readMachineView } from "@/lib/system/machine-deaths-server";

export const dynamic = "force-dynamic";

/**
 * GET: the Eight Deaths (Visualize, Machine mode). Every kernel OOM kill the
 * journal import kept, as an autopsy: the victim's numbers from the kernel's
 * own lines, the lines around it, what the ledger says was running (by time
 * overlap, labelled as such), the memwatch samples of the minutes before, and
 * what the guardian's records say about those Runs; every ComfyUI life from
 * systemd's lines; and the guardian's report card. A read: nothing is written,
 * nothing is run. Machine records about this host: they stay in the cockpit and
 * no export or publishable route reads this.
 */
export async function GET() {
  return NextResponse.json(readMachineView(), { headers: { "cache-control": "no-store" } });
}
