import { NextResponse, type NextRequest } from "next/server.js";
import { directorTurnDetail } from "@/lib/director/turn-trace-read-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ turnId: string }> };

/**
 * One Director turn for the Director Brain: its events in recorded order, the findings they establish, the artist's
 * words and the delivered reply as the chat shows them (omitted for evaluation and machine-scope turns), what its
 * awareness snapshot read (from the stored contract), and a link to its model calls behind the Room Pass's own
 * disclosure. `turnId` is a trace id, or `msg:<message id>` with `?projectId=`. `?current=1` also reads the project's
 * current conversation (a read, the same one the chat's poll makes) to say whether the records changed since the turn.
 * Read-only: replaying, refreshing or comparing a turn never re-runs it.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { turnId } = await params;
  const search = new URL(request.url).searchParams;
  let id: string;
  try { id = decodeURIComponent(turnId); } catch { return NextResponse.json({ error: "turnId must be a trace id or msg:<message id>." }, { status: 400 }); }
  if (!/^(?:[0-9a-f-]{36}|msg:[A-Za-z0-9_:.-]{1,200})$/.test(id)) return NextResponse.json({ error: "turnId must be a trace id or msg:<message id>." }, { status: 400 });
  const current = search.get("current");
  if (current !== null && current !== "1" && current !== "0") return NextResponse.json({ error: "current must be 1 or 0." }, { status: 400 });
  const detail = await directorTurnDetail(id, { projectId: search.get("projectId"), current: current === "1" });
  if (!detail) return NextResponse.json({ error: "No such Director turn." }, { status: 404 });
  return NextResponse.json({ schema: "director-turn-detail-v1", ...detail }, { headers: { "Cache-Control": "no-store" } });
}
