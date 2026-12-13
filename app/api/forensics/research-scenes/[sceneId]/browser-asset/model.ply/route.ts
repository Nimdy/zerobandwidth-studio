import { readBrowserResearchAsset } from "@/lib/forensics/research-browser-asset";
import { absentResearchArchive } from "@/lib/forensics/research-scene";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Streams the registered browser derivative of the LEGO 30K research model, verified as it is sent.
 * `sceneId` must be `lego-30k` (404). Range requests are refused (416): the browser takes the whole verified file.
 * Cacheable as immutable under its SHA-256 ETag. 404 `{ available: false, reason }` when the derivative is not on this
 * host (a fresh install), never a 500. Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ sceneId: string }> }) {
  try {
    if ((await params).sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    if (request.headers.has("range")) return forensicJson({ error: "The verified research derivative requires a complete transfer." }, 416);
    const asset = await readBrowserResearchAsset(request.signal);
    return new Response(asset.stream, { headers: {
      "content-type": "application/octet-stream", "content-length": String(asset.byteLength),
      "x-content-sha256": asset.sha256, etag: `"sha256-${asset.sha256}"`,
      "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) {
    const absent = absentResearchArchive(error, "LEGO 30K browser research asset");
    return absent ? forensicJson({ error: absent.reason, ...absent }, 404) : forensicError(error);
  }
}
