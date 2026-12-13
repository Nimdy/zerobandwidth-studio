import { NextResponse, type NextRequest } from "next/server.js";
import { refreshProjectShotsFromStoryboardBoard } from "@/lib/projects/storyboard-build-server";
import { DirectorProposalError } from "@/lib/director/reorder-proposal";
import { issueShotOrder } from "@/lib/director/reorder-proposal-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — the built shots follow their panels again: the same plan the build
 * runs, written through the same `updateShot`, only where it differs. A
 * planning write: no prompt queued, no GPU slot, no receipt. Body:
 * `{ shotIds?: string[] }` to narrow it.
 *
 * On a Film board the reply also carries `order`: whether the Shots play in
 * the accepted plan's order, and the order that would fix them; and `follow`,
 * what else stands between the Shots and the plan. The refresh moves no Shot:
 * when the Shots do not follow the plan it OFFERS the fix as one Shot order
 * proposal (`orderProposal`, P3), issued for review exactly as any other, which
 * only the artist's accept applies.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { shotIds?: unknown } | null;
  const shotIds = body?.shotIds;
  if (shotIds !== undefined && (!Array.isArray(shotIds) || shotIds.some((id) => typeof id !== "string" || !id))) {
    return NextResponse.json({ error: "shotIds must be a list of shot ids when given." }, { status: 400 });
  }
  const result = await refreshProjectShotsFromStoryboardBoard(projectId, { shotIds: shotIds as readonly string[] | undefined });
  if (result.outcome === "invalid-film-plan") return NextResponse.json({error:result.message}, {status:409});
  if (result.outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (result.outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 409 });
  let orderProposal = null;
  if (result.follow?.needed) {
    try { orderProposal = await issueShotOrder(projectId, [{ op: "follow-plan" }], "plan"); }
    catch (error) { if (!(error instanceof DirectorProposalError)) throw error; }
  }
  return NextResponse.json({
    refreshed: result.refreshed,
    unchanged: result.unchanged,
    refused: result.refused,
    warnings: result.plan.warnings,
    order: result.order,
    follow: result.follow,
    orderProposal,
  });
}
