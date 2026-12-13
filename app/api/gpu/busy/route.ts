import { NextResponse } from "next/server";
import { gpuBusy } from "@/lib/projects/gpu-busy";

export const dynamic = "force-dynamic";

/** Read-only GPU/heavy-load status, so a UI can warn before starting work that
 * would contend with a heavy render. Its original caller was the Live Code Room
 * (a 22B render starved scsynth's real-time thread and audio stuttered); that
 * room was deleted with Tidal on 2026-08-19, but the signal is generic and the
 * route is still read. */
export async function GET() {
  return NextResponse.json({ busy: gpuBusy() });
}
