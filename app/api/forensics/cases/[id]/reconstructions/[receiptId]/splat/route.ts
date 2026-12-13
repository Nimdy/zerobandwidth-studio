import { openReconstructionSplat } from "@/lib/forensics/scene-source-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Streams the Gaussian splat (PLY) one settled `gaussian-reconstruction/v1` receipt trained from this reconstruction, for the
 * scene workspace to draw as appearance at estimated poses, not a measurement. Path: case `id` and the incremental
 * reconstruction's `receiptId`; query: exactly one `receipt`, the reconstruction receipt (400 otherwise). Every binding check
 * runs again before a byte is sent: same case, settled, trained from this reconstruction's own sealed geometry record, PLY
 * SHA-256 and length equal to its artifact, its report and the bytes on disk, the job's 62-field layout, at most the job's own 512 MiB derived-artifact limit
 * (409 `splat-refused` otherwise; 404 when the reconstruction is not a completed receipt of the case). The bytes are hashed
 * before and while they are sent (`x-content-sha256`); Range requests are refused (416). Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; receiptId: string }> }) {
  try {
    const query = new URL(request.url).searchParams;
    if ([...query.keys()].some(k => k !== "receipt") || query.getAll("receipt").length !== 1) return forensicJson({ error: "Name exactly one reconstruction receipt." }, 400);
    if (request.headers.has("range")) return forensicJson({ error: "The verified splat requires a complete transfer." }, 416);
    const { id, receiptId } = await params;
    const splat = await openReconstructionSplat(forensicId(id), forensicId(receiptId), forensicId(query.get("receipt")), request.signal);
    return new Response(splat.stream, { headers: {
      "content-type": "application/octet-stream", "content-length": String(splat.byteLength), "x-content-sha256": splat.sha256,
      "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) { return forensicError(error); }
}
