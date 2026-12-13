import { NextResponse, type NextRequest } from "next/server";
import { LAB_LADDER_TEMPLATES } from "@/lib/lab/lab-ladder-plan";
import { createLabLadder, labLadderErrorBody, parseLabLadderRequest } from "@/lib/lab/lab-ladder-server";
import { listLabLadderSummaries } from "@/lib/lab/lab-ladder-view";

export const dynamic = "force-dynamic";

/** GET: every ladder, newest first, with how far each got, and the built-in templates. A read. */
export async function GET(request: NextRequest) {
  const limit = Number(request.nextUrl.searchParams.get("limit") ?? 50) || 50;
  return NextResponse.json(
    { ladders: listLabLadderSummaries(limit), templates: LAB_LADDER_TEMPLATES },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * POST: plan a ladder from finished Lab Runs and one knob per arm (or a
 * built-in template), verified whole before its first Run exists: every arm
 * is compiled beside the control and must differ in exactly its one binding.
 * `dryRun: true` returns the plan and admits nothing. Otherwise the ladder is
 * created and its runner admits one cell's Run at a time through the ordinary
 * guarded worker (202).
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A ladder request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    const created = await createLabLadder(parseLabLadderRequest(body));
    return NextResponse.json(created, { status: created.ladder ? 202 : 200 });
  } catch (error) {
    const refused = labLadderErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
