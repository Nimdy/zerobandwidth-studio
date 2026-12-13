import { NextResponse, type NextRequest } from "next/server";
import { inspectTrainingSetFromRequest, readTrainingSetAudit, trainingSetAuditErrorResponse } from "@/lib/training/training-set-audit-server";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ setId: string }> };

/** Read the latest inspection, or the exact immutable report named by ?sha=. Never runs an inspector. */
export async function GET(request: NextRequest, { params }: Context) {
  const { setId } = await params;
  try {
    return NextResponse.json(await readTrainingSetAudit(setId, new URL(request.url).searchParams.get("sha")), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const failed = trainingSetAuditErrorResponse(error);
    return NextResponse.json(failed.body, { status: failed.status });
  }
}

/** The artist's Inspect action. CPU only; an advisory report never admits or refuses training. */
export async function POST(request: NextRequest, { params }: Context) {
  const { setId } = await params;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "An inspection request must be JSON.", code: "invalid-request" }, { status: 400 }); }
  try {
    return NextResponse.json(await inspectTrainingSetFromRequest(setId, body), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const failed = trainingSetAuditErrorResponse(error);
    return NextResponse.json(failed.body, { status: failed.status });
  }
}
