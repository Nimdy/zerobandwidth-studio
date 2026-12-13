import { NextResponse, type NextRequest } from "next/server.js";
import { DirectorProposalError, parseDirectorReorderRequest, parseShotOrderOps, parseShotOrderOrigin } from "@/lib/director/reorder-proposal";
import { issueDirectorReorder, issueShotOrder, readDirectorReorders } from "@/lib/director/reorder-proposal-server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Lists the project's Director Reorder Proposals and Shot order proposals, decided or pending.
 * Returns `{ proposals }`, each `{ proposal, historySyncPending }`; 404 when the project is missing.
 * Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    return NextResponse.json({ proposals: await readDirectorReorders((await params).projectId) });
  } catch (error) {
    if (error instanceof DirectorProposalError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * Issues a preview only; no shot is edited here. Two closed bodies:
 *   { shotId, direction: "earlier" | "later" }        the Director's one place earlier or later;
 *   { ops: [...], origin: "artist" | "plan" }          a Shot order proposal (P3): moves, the whole order, insert, copy,
 *                                                      split, merge, out of the film and back, or a Film's Shots
 *                                                      following its plan.
 * Either way the answer is the complete reviewed preview, and only the artist's accept (`/api/director/execute`) applies it.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const projectId = (await params).projectId;
  try {
    if (body && typeof body === "object" && !Array.isArray(body) && Object.hasOwn(body, "ops")) {
      const keys = Object.keys(body);
      const origin = parseShotOrderOrigin(body.origin);
      if (keys.length !== 2 || !Object.hasOwn(body, "origin") || !origin || origin === "director") {
        return NextResponse.json({ error: "A Shot order proposal is { ops, origin: \"artist\" | \"plan\" }." }, { status: 400 });
      }
      const ops = parseShotOrderOps(body.ops);
      if (typeof ops === "string") return NextResponse.json({ error: ops }, { status: 400 });
      return NextResponse.json(await issueShotOrder(projectId, ops, origin), { status: 201 });
    }
    const input = parseDirectorReorderRequest(body);
    if (!input) return NextResponse.json({ error: "Choose one shot and an earlier or later direction." }, { status: 400 });
    return NextResponse.json(await issueDirectorReorder(projectId, input), { status: 201 });
  } catch (error) {
    if (error instanceof DirectorProposalError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
