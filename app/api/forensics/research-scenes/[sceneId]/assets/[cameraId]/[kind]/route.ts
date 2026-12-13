import { absentResearchArchive, readResearchSceneAsset } from "@/lib/forensics/research-scene";
import type { ResearchAssetKind } from "@/lib/forensics/research-scene-types";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Serves one retained image of the LEGO 30K research scene as PNG, re-hashed against its registered SHA-256.
 * Path: `sceneId` must be `lego-30k`; `cameraId` a registered camera; `kind` one of `original`, `prediction`,
 * `residual`, `depth`, `alpha`, `target` or `sheet`. 404 otherwise, or when that camera kept no such image. 404
 * `{ available: false, reason }` when the research archive is not on this host (a fresh install), never a 500.
 * Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ sceneId: string; cameraId: string; kind: string }> }) {
  try {
    const { sceneId, cameraId, kind } = await params;
    if (sceneId !== "lego-30k" || !["original", "prediction", "residual", "depth", "alpha", "target", "sheet"].includes(kind)) return forensicJson({ error: "Research observation not found." }, 404);
    const image = await readResearchSceneAsset(cameraId, kind as ResearchAssetKind);
    return new Response(new Uint8Array(image.bytes), { headers: { "content-type": "image/png", "content-length": String(image.byteLength), "x-content-sha256": image.sha256, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  } catch (error) {
    const absent = absentResearchArchive(error, "LEGO 30K research archive");
    return absent ? forensicJson({ error: absent.reason, ...absent }, 404) : forensicError(error);
  }
}
