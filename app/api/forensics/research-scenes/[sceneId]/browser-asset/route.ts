import { browserResearchAssetMetadata } from "@/lib/forensics/research-browser-asset";
import { absentResearchArchive } from "@/lib/forensics/research-scene";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the metadata of the LEGO 30K research model's browser derivative (its SHA-256, byte length and download
 * URL) after checking the registered file is in place. When the derivative is not on this host (a fresh install),
 * returns 200 `{ available: false, reason }` instead. `sceneId` must be `lego-30k` (404).
 * It is an interactive display asset with no evidence receipt. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ sceneId: string }> }) {
  try {
    if ((await params).sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    try { return forensicJson(await browserResearchAssetMetadata()); }
    catch (error) { const absent = absentResearchArchive(error, "LEGO 30K browser research asset"); if (absent) return forensicJson(absent); throw error; }
  } catch (error) { return forensicError(error); }
}
