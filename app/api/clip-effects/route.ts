import { NextResponse } from "next/server";
import { clipEffectsOn } from "@/lib/projects/clip-effects";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

export const dynamic = "force-dynamic";

/**
 * GET — which Creative Lab clip effects this machine runs. Asked once by a page
 * so shot cards off the Spark, where the answer is empty, fetch nothing more.
 */
export async function GET() {
  return NextResponse.json({ effects: clipEffectsOn(currentRuntimePolicy().id) });
}
