import { labPosterResponse } from "@/lib/lab/lab-poster-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: a finished Lab take's poster, read from disk (lib/lab/lab-poster-server.ts):
 * a WebP sprite of nine cells for a clip (its first frame, its middle and its
 * last among them, from the Run's own output, never its proxy) or one cell for
 * a still, at w=320 or 640 (a still also at 1280, which the inspector shows, so
 * a still draws while ComfyUI is stopped). Cached by the output's SHA-256 beside the database,
 * never in ComfyUI's tree; 304 on a matching ETag after the row read alone; 400
 * for a bad id or a width it does not draw; 404 when there is no such Run or it
 * made nothing; 409 when the take is not finished or its file no longer matches
 * its receipt; 410 when the take was deleted permanently, or its file is gone
 * and no poster was made; 502 in ffmpeg's words. No
 * redirect. A read of the Run: nothing about it is written.
 */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const url = new URL(request.url);
  return labPosterResponse({ runId: id, width: url.searchParams.get("w"), ifNoneMatch: request.headers.get("if-none-match"), signal: request.signal });
}
