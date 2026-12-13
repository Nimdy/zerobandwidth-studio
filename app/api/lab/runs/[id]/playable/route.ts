import { labPlayableResponse } from "@/lib/lab/lab-playable-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: the clip a page plays for a finished Lab Run. An 8-bit clip redirects
 * to itself; a 10-bit one (which most browsers will not play inline) to its
 * 8-bit proxy, written once beside it on first view (lib/lab/lab-playable-server.ts).
 * The 10-bit file is untouched and stays the download. 410 when the take was
 * deleted permanently; 404 when the Run has
 * no finished clip; 502, in ffmpeg's words, when the proxy cannot be made.
 * The redirect is relative: see labPlayableResponse.
 */
export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  return labPlayableResponse(id);
}
