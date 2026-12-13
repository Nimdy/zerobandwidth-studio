import { NextResponse, type NextRequest } from "next/server";
import { applyHueRevisions, parseHueApplyBody } from "@/lib/projects/hue-revision";
import { getStoryboardBoard } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — write the hue rewrites the artist accepted, and only those.
 *
 * Body `{ changes: [{ panelId, before, after }] }`, each exactly as the preview
 * showed it. No brain call. Every rewrite is judged against the panel as stored,
 * under the store lock: picture words edited since the reviser read them, or a
 * rewrite the reviser's own verification refuses (a hue still named, a gutted
 * panel, a camera word), is reported in `refused` and writes nothing.
 *
 * NO MAINTENANCE WRAPPER, for the reason the panel PATCH route gives.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const parsed = parseHueApplyBody(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const result = await applyHueRevisions(projectId, parsed.changes);
  if (result.outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (result.outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  return NextResponse.json({ applied: result.applied, refused: result.refused, board: await getStoryboardBoard(projectId) });
}
