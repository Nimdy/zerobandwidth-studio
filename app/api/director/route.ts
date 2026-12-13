import { NextResponse, type NextRequest } from "next/server";
import { directorOverview, runDirectorReview } from "@/lib/director/service";
import { heartbeatStatus } from "@/lib/director/heartbeat";
import { DIRECTOR_AUTHORITY } from "@/lib/director/authority";
import { brainHealth } from "@/lib/brain/client";

export const dynamic = "force-dynamic";

/** GET — the Director's glass box: ledger + open findings + status. */
export async function GET(request: NextRequest) {
  const projectId = request.nextUrl.searchParams.get("projectId");
  const detail = request.nextUrl.searchParams.get("view") === "badge" ? "badge" : "full";
  const [overview, brainOnline] = await Promise.all([directorOverview(projectId, detail), brainHealth()]);
  return NextResponse.json({
    ...overview,
    authority: DIRECTOR_AUTHORITY,
    heartbeat: heartbeatStatus(),
    brainOnline,
  });
}

/** POST — run a read-only flight-check review now. Body: { projectId? }. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { projectId?: string } | null;
  const result = await runDirectorReview(body?.projectId ?? null);
  return NextResponse.json({ ...result, autoExecuted: 0, authority: DIRECTOR_AUTHORITY });
}
