import { NextResponse } from "next/server.js";

export const dynamic = "force-dynamic";

/**
 * RETIRED. This moved one shot one place at once, behind the global destructive fence, and nothing
 * calls it any more: the film's order changes through a reviewed shot order proposal (the timeline's drag, the
 * Director's proposal) or `shots/reorder`, each fenced by this project's own work. The path stays in the route table
 * so a deployed build keeps its file list; it fails closed and writes nothing.
 */
export async function POST() {
  return NextResponse.json({
    error: "Moving a shot one place at a time is retired. Change the film's order through a reviewed shot order proposal: drag on the timeline, or accept the Director's proposal.",
  }, { status: 410 });
}
