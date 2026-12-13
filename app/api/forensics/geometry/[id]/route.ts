import { readGeometryView } from "@/lib/forensics/geometry-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the geometry view of one completed `scene-geometry`, `arc-analysis` or `scene-geometry-incremental`
 * receipt, after re-validating its retained outputs: `{ receiptId, method, notice, geometrySha256, geometry,
 * pathAnalysis, trajectory, artifactUrls, incremental }` (path analysis and trajectory only for `arc-analysis`;
 * `incremental` only for `scene-geometry-incremental`, whose `geometry` is its primary model's view). `notice` is
 * null unless no frame registered, when it says plainly that every frame was rejected and why.
 * Path `id`: the receipt id. 404 for any other or incomplete receipt; 409 when its outputs differ. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return forensicJson(await readGeometryView(forensicId((await params).id))); }
  catch (error) { return forensicError(error); }
}
