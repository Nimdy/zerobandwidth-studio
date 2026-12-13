import { NextResponse, type NextRequest } from "next/server";
import { labRunAdmissionErrorBody, reproduceLabRun } from "@/lib/lab/lab-run-server";
import { readLabRun } from "@/lib/lab/lab-store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST: run this Lab Run's exact recipe again (same revision, bindings, seed
 * and input bytes) as a new Run recorded `retry-of` it. Refuses by name when
 * the revision is retired, the weights drifted or an input is gone; it never
 * substitutes. Whether the result is byte-identical is measured afterwards,
 * never promised.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const deleted = readLabRun(id);
  if (deleted?.purgedAt) return NextResponse.json({ error: `That take was deleted permanently (${deleted.purgedAt}); it is not run again.`, code: "deleted" }, { status: 410 });
  try {
    const run = await reproduceLabRun(id);
    return NextResponse.json({ runs: [run] }, { status: 202 });
  } catch (error) {
    const refused = labRunAdmissionErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
