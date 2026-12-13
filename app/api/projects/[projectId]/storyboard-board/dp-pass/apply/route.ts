import { NextResponse, type NextRequest } from "next/server";
import { applyDpChanges, parseDpApplyBody } from "@/lib/projects/dp-pass";
import { getStoryboardBoard } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — write the DP changes the artist accepted, and only those.
 *
 * Body `{ changes: [{ panelId, before: { motion, camera, cameraDestination, subjectArrows }, motion?, camera?, cameraDestination?, subjectArrows? }] }`,
 * each change exactly as the preview showed it. No brain call. Every change is
 * judged against the panel as stored, under the store lock: a panel edited
 * since the DP read it, or a value the DP's own rules refuse, is reported in
 * `refused` for that panel and writes nothing to it.
 *
 * NO MAINTENANCE WRAPPER, for the reason the panel PATCH route gives: the store's
 * scoped check refuses a panel whose own sketch Run owns it, and nothing else.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const parsed = parseDpApplyBody(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const result = await applyDpChanges(projectId, parsed.changes);
  if (result.outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (result.outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  return NextResponse.json({ applied: result.applied, refused: result.refused, board: await getStoryboardBoard(projectId) });
}
