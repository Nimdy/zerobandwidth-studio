import type { NextRequest } from "next/server";
import { labPrismAttentionResponse, recordLabPrismAttention } from "@/lib/lab/lab-prism-attention-server";
import { isLabAttentionPackageId } from "@/lib/lab/lab-attention-slots";
import { readLabRun } from "@/lib/lab/lab-store";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Private recorded evidence only: no inference, capture, cache writes or adoption. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if ([...request.nextUrl.searchParams].length) return Response.json({error:"This read accepts no query parameters."},{status:400});
  return labPrismAttentionResponse((await params).id);
}
/**
 * Record a settled attention Run's RETAINED evidence with the settle step's own recorder (recordLabPrismAttention),
 * for a Run whose settle could not record it (for example, one refused by stale receipt-side source pins).
 * Same owner and checks as settle: no inference or capture; it reads only the Run's retained descriptor, capture and
 * manifest under its receipt's authority and appends at most one observation per stage, so a repeat records nothing.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if ([...request.nextUrl.searchParams].length || !UUID.test(id)) return Response.json({error:"Send POST /api/lab/runs/<Run id>/prism/attention with nothing else."},{status:400});
  const run = readLabRun(id);
  if (!run) return Response.json({error:"No such Lab Run."},{status:404});
  if (run.status !== "succeeded" || !isLabAttentionPackageId(run.packageId)) return Response.json({error:"Only a succeeded attention Run's retained evidence is recorded."},{status:409});
  const result = await recordLabPrismAttention(id);
  return Response.json(result, {status: result.skipped.length ? 409 : 200, headers:{"cache-control":"no-store"}});
}
