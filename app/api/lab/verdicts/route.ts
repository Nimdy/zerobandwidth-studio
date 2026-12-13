import { NextResponse, type NextRequest } from "next/server";
import {
  LabVerdictError,
  listLabVerdictsForPair,
  listLabVerdictsForRun,
  recordLabVerdict,
} from "@/lib/lab/lab-verdict-server";

export const dynamic = "force-dynamic";

/**
 * GET ?a=<runId>&b=<runId>: the verdicts given on that pair (either order).
 * GET ?run=<runId>: every verdict that names the Run. A read.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const a = params.get("a");
  const b = params.get("b");
  const run = params.get("run");
  if (a && b) return NextResponse.json({ verdicts: listLabVerdictsForPair(a, b) }, { headers: { "cache-control": "no-store" } });
  if (run) return NextResponse.json({ verdicts: listLabVerdictsForRun(run) }, { headers: { "cache-control": "no-store" } });
  return NextResponse.json({ error: "Name a Run (?run=) or a pair (?a=&b=)." }, { status: 400 });
}

/**
 * POST { a, b, verdict, note? }: the artist's verdict on two Lab Runs,
 * stored once and read against both. What kind of comparison it was (a
 * reproduction, controlled on one knob, not controlled) is computed here
 * from both receipts. Curation only: no generation, no project write.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Send { a, b, verdict, note? }." }, { status: 400 });
  }
  const unexpected = Object.keys(body).filter((key) => !["a", "b", "verdict", "note"].includes(key));
  if (unexpected.length > 0) {
    return NextResponse.json({ error: `A verdict is a, b, verdict and a note; ${unexpected.join(", ")} is not part of it.` }, { status: 400 });
  }
  try {
    return NextResponse.json(recordLabVerdict({ a: body.a, b: body.b, verdict: body.verdict, note: body.note }), { status: 201 });
  } catch (error) {
    if (error instanceof LabVerdictError) return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status });
    throw error;
  }
}
