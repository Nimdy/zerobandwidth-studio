import { listCaseReconstructions } from "@/lib/forensics/scene-source-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Lists the reconstructions of one case that the 3D scene workspace can open: every completed `scene-geometry` (F4),
 * `scene-geometry-incremental` and `learned-geometry` (DA3-BASE) receipt, as `{ reconstructions: [{ receiptId, method, methodLabel, sealedAt, workspace }] }`
 * (`workspace` is the page that opens it). Nothing is verified or drawn by listing. 404 for an unknown case. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return forensicJson({ reconstructions: listCaseReconstructions(forensicId((await params).id)) }); }
  catch (error) { return forensicError(error); }
}
