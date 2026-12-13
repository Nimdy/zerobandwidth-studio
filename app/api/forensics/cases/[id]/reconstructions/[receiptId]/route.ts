import { readCaseReconstructionSource } from "@/lib/forensics/scene-source-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns one case reconstruction as a scene-workspace source (`forensic-scene-source/v1`), after re-verifying the
 * receipt's outputs and every photograph's lineage: its identity (method, receipt, SHA-256s), every source photograph with
 * its outcome and reasons (display-proxy URL; originals are never served or altered here), every model kept apart with its
 * recovered cameras (pose, intrinsics and their labelled claim, wide-baseline guard flag) and triangulated points (track
 * lengths, and where a photograph of that model shows each point), the declared weak-support threshold, the guard rule,
 * and `splat`: the Gaussian splat of the newest settled `gaussian-reconstruction/v1` receipt trained from this reconstruction
 * (receipt, Gaussian count, primary model, PLY SHA-256, length and its `/splat` stream URL, standing "appearance at estimated
 * poses, not a measurement"), or `{ available: false, reason }` with the reason none binds. Path: case `id`, `receiptId` of a
 * completed `scene-geometry` or `scene-geometry-incremental` receipt of that case (404 otherwise; 409 when its sealed
 * outputs or lineage differ). Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; receiptId: string }> }) {
  try {
    const { id, receiptId } = await params;
    return forensicJson(await readCaseReconstructionSource(forensicId(id), forensicId(receiptId)));
  } catch (error) { return forensicError(error); }
}
