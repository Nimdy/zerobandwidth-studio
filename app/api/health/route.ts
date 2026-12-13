import { NextResponse } from "next/server";
import { cockpitHealth } from "@/lib/system/cockpit-health";

export const dynamic = "force-dynamic";

/**
 * Reports whether ComfyUI answers, which hardware profile this host runs, and which build this Next process serves.
 * Probes ComfyUI's `/system_stats` with a 3 s timeout.
 * Returns `{ online, url, detail?, profileId, hostLabel, generationQualified, policySource, build }`, always
 * with status 200: an unreachable ComfyUI is `online: false` with the reason in `detail`. `build` is
 * `{ buildId, slot, servedRevision }`: the served dist directory's `BUILD_ID`, its slot (`slot-a`/`slot-b`, null for
 * a plain `.next`) and line 2 of `.zb-next-slot` when that pointer names this slot, each null when absent, read once
 * per process. The deploy activator (`scripts/spark/activate-next-slot.py`) verifies a switch and a rollback by it.
 * Writes nothing.
 */
export async function GET() {
  return NextResponse.json(await cockpitHealth());
}
