import { NextResponse } from "next/server.js";
import { directorBrainOverview } from "@/lib/director/brain-overview-server";

export const dynamic = "force-dynamic";

/**
 * The Director Brain's overview (`director-brain-overview-v1`; docs/DIRECTOR_ARCHITECTURE.md, Observability): the
 * serving build, the
 * Director's switches, model service health and the planner's availability for the semantic reading, queued work and
 * running turns, how the most recent 100 captured turns ended, capture health and capability coverage counts. Runtime
 * health only, read at request time; it says nothing about qualification (that is `/api/director/brain/maturity`).
 * Read-only: it probes services with their own health checks and starts, stops or writes nothing.
 */
export async function GET() {
  return NextResponse.json(await directorBrainOverview(), { headers: { "Cache-Control": "no-store" } });
}
