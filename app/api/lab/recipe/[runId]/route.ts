import { NextResponse, type NextRequest } from "next/server";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { labRecipeFromReceipt } from "@/lib/lab/lab-recipe";
import { readLabRun } from "@/lib/lab/lab-store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

/**
 * GET: a Lab Run's recipe card, computed from its Generation Receipt (the
 * same projection `GET /api/receipts/<runId>` serves) plus the memory policy
 * the guardian recorded at load. Read back from what ran, not from what the
 * form asked for. A read.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const { runId } = await params;
  const run = readLabRun(runId);
  if (!run) return NextResponse.json({ error: "No such Lab Run." }, { status: 404 });
  const recipe = labRecipeFromReceipt(readGenerationReceipt(runId), { comfyMemoryPolicy: run.memoryPolicy });
  return NextResponse.json({ recipe }, { headers: { "cache-control": "no-store" } });
}
