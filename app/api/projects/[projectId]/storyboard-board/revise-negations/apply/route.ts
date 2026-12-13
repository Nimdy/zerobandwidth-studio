import { NextResponse, type NextRequest } from "next/server";
import { applyNegationRevisions, parseNegationApplyBody } from "@/lib/projects/negation-revision";
import { getStoryboardBoard } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — write the rewrites the artist accepted, and only those.
 *
 * Body `{ changes: [{ panelId, field, before, after }] }`, each exactly as the
 * preview showed it. No brain call. Every rewrite is judged against the panel as
 * stored, under the store lock: a field edited since the reviser read it, or a
 * rewrite the reviser's own verification refuses (a negation still present, a
 * gutted field, a camera word), is reported in `refused` and writes nothing.
 *
 * `field` is carried per change because the two bound fields are not alike:
 * `sketchPrompt` composes into the keyframe prompt, and `motion` goes to the
 * clip lane — the one running at cfg 1, where the negative channel is dead and
 * a negation is therefore read as the thing itself.
 *
 * NO MAINTENANCE WRAPPER, for the reason the panel PATCH route gives.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const parsed = parseNegationApplyBody(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const result = await applyNegationRevisions(projectId, parsed.changes);
  if (result.outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (result.outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  return NextResponse.json({ applied: result.applied, refused: result.refused, board: await getStoryboardBoard(projectId) });
}
