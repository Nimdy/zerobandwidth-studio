import { readSpatialView } from "@/lib/forensics/spatial-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the spatial view of one completed spatial receipt, after re-validating its retained outputs: its
 * dataset, training state and history, preview, render, evaluation or consistency report, the source geometry
 * view, and governed source and synthesized artifact URLs.
 * Path `id`: the receipt id. 409 when it is not a completed spatial receipt or its outputs differ. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return forensicJson(await readSpatialView(forensicId((await params).id))); }
  catch (error) { return forensicError(error); }
}
