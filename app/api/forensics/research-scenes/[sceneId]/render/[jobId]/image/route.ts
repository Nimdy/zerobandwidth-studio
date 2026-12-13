import { readResearchRenderImage } from "@/lib/forensics/research-scene-execution";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Serves the PNG of one finished LEGO 30K research view render, re-hashed against its recorded result.
 * Query: `sessionId`, the viewer session that requested it (404 for another session's job or a `sceneId` other
 * than `lego-30k`). 409 until the render has succeeded, or when the output differs. Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ sceneId: string; jobId: string }> }) {
  try {
    const { sceneId, jobId } = await params;
    if (sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    const image = await readResearchRenderImage(forensicId(jobId), forensicId(new URL(request.url).searchParams.get("sessionId")));
    return new Response(new Uint8Array(image.bytes), { headers: { "content-type": "image/png", "content-length": String(image.bytes.length), "x-content-sha256": image.sha256, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  } catch (error) { return forensicError(error); }
}
