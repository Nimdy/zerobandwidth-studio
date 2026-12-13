import { NextResponse, type NextRequest } from "next/server";
import { compileTrainingRun, decodePlanParam } from "@/lib/training/training-compile-server";

export const dynamic = "force-dynamic";

/**
 * GET ?setId=&recipeId=&plan=<base64url JSON>: the dry compile (Training
 * Studio B13). The exact ai-toolkit config a Start would write (the run's id
 * standing as "{runId}"), its SHA-256, the preview plan as it would be frozen
 * with its digest, every refusal a Start would give, and each config field's
 * value and provenance. A read: it writes nothing and starts nothing.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const decoded = decodePlanParam(url.searchParams.get("plan"));
  const compiled = compileTrainingRun({
    setId: url.searchParams.get("setId") ?? "",
    recipeId: url.searchParams.get("recipeId") ?? "",
    plan: decoded.plan,
  });
  const body = decoded.refusal ? { ...compiled, refusals: [decoded.refusal, ...compiled.refusals] } : compiled;
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
