import { NextResponse, type NextRequest } from "next/server.js";
import { readRoomPass, readRoomPasses } from "@/lib/brain/room-pass";
import { directorReadRoomPassRows } from "@/lib/director/room-pass-delivery";
import { getProject } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * The room's record for a project: every brain call under the script, prompt and answer whole, newest first. A read.
 * `?passId=` narrows it to one pass in call order -- what a Director turn read and answered.
 * A Director turn's answer is read back only when the turn delivered it as written; `answerHeld` says why not (S1 delivery).
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  if (!(await getProject(projectId))) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const search = new URL(request.url).searchParams;
  const passId = search.get("passId");
  /* A Director turn's raw answer only when the turn delivered it as written (S1 delivery); the Room Pass record keeps it whole. */
  if (passId !== null) return NextResponse.json({ passes: await directorReadRoomPassRows(projectId, readRoomPass(projectId, passId)) });
  const limit = Math.min(200, Math.max(1, Number(search.get("limit") ?? 60) || 60));
  return NextResponse.json({ passes: await directorReadRoomPassRows(projectId, readRoomPasses(projectId, limit)) });
}
