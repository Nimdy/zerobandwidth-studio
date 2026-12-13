import { NextResponse } from "next/server";
import { readLabBench } from "@/lib/lab/viz/bench-model-server";
import { readLabRun } from "@/lib/lab/lab-store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: one Lab Run's bench for the Visualize tab: the graph that ran (its
 * stages, their noise ladders found by link, seeds, keyframe locks, latent
 * grids), the model manifest's files, the output file's size and frames, the
 * memory and engine the Run's telemetry recorded, the guardian's floors for
 * its load, and the receipt's ComfyUI window (lib/lab/viz/bench-model-server.ts).
 * 404 for a Run that is not a Lab Run, 410 (code "deleted") for a take
 * deleted permanently. A read: nothing is written.
 */
export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  /*
   * A take deleted permanently has no clip, flight record or telemetry left to put on a stage; a bench built
   * from its receipt alone looked like a take with "no timeline recorded". Visualize says it was deleted.
   */
  const deleted = readLabRun(id);
  if (deleted?.purgedAt) {
    return NextResponse.json({
      error: `Deleted permanently on ${deleted.purgedAt.slice(0, 10)}: its clip, flight record and telemetry are gone. Its receipt stays at /runs/${id}.`,
      code: "deleted",
      purgedAt: deleted.purgedAt,
    }, { status: 410, headers: { "cache-control": "no-store" } });
  }
  const bench = await readLabBench(id);
  if (!bench) return NextResponse.json({ error: "No such Lab Run." }, { status: 404 });
  return NextResponse.json(bench, { headers: { "cache-control": "no-store" } });
}
