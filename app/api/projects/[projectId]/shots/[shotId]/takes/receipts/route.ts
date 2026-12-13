import { NextResponse } from "next/server.js";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readTakeReceipts, TAKE_RECEIPTS_MAX } from "@/lib/projects/take-stack-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * GET ?run=<runId>&run=<runId> — what the compared takes' receipts say (spec §3 "Compare", P9): the exact words each
 * bound, any head-angle reading a face instrument recorded, and any verdict the artist recorded. Only Runs of this
 * project and shot are read. A pure read of the receipts: nothing is written, settled or inferred.
 */
export async function GET(request: Request, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const project = await getProjectReadOnly(projectId);
  if (!project?.shots.some((shot) => shot.id === shotId)) return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  const runs = new URL(request.url).searchParams.getAll("run");
  if (runs.length > TAKE_RECEIPTS_MAX) return NextResponse.json({ error: `At most ${TAKE_RECEIPTS_MAX} Runs at once.` }, { status: 400 });
  return NextResponse.json({ receipts: readTakeReceipts(projectId, shotId, runs) }, { headers: { "Cache-Control": "no-store" } });
}
