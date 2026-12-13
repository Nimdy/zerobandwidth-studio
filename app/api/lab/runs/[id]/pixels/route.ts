import { NextResponse, type NextRequest } from "next/server";
import { labPixelsKind, labPixelsResponse } from "@/lib/lab/viz/pixels-server";
import { labPrismTapsKind, labPrismTapsResponse } from "@/lib/lab/lab-prism-taps-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET ?kind=meta|lattice|atlas: one Lab take reduced for the Visualize tab,
 * decoded from the Run's own output file (lib/lab/viz/pixels-server.ts).
 * `meta` is JSON (sizes, the latent grouping, per-frame means, luma and
 * change), `lattice` raw Uint8 latent-frame x height x width x RGB means,
 * `atlas` a JPEG of tiled frames for display only. The ETag is the output's
 * sha256 and the answer is immutable under it. A read: nothing is written.
 *
 * A Prism take's tap tensors come from here too (lib/lab/lab-prism-taps-server.ts):
 * `kind=taps` is the receipt's record of every tap and arm file, each marked
 * on disk or pruned, and `kind=tap&path=<session>/<label>/<stream>/<file>`
 * is one file's bytes, served only when they re-hash to the receipt's SHA.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { id } = await params;
  const raw = request.nextUrl.searchParams.get("kind");
  const tapsKind = labPrismTapsKind(raw);
  if (tapsKind) {
    return labPrismTapsResponse(id, tapsKind, request.nextUrl.searchParams.get("path"), request.headers.get("if-none-match"));
  }
  const kind = labPixelsKind(raw);
  if (!kind) return NextResponse.json({ error: "kind is meta, lattice, atlas, taps or tap." }, { status: 400 });
  return labPixelsResponse(id, kind, request.headers.get("if-none-match"));
}
