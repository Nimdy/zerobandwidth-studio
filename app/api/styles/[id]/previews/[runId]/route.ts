import { NextResponse, type NextRequest } from "next/server";

import { forgetStylePreview, styleProofIsStale } from "@/lib/projects/style-store";

export const dynamic = "force-dynamic";

interface Ctx { params: Promise<{ id: string; runId: string }> }

/**
 * DELETE — forget one remembered render.
 *
 * A style keeps every render it has produced, which is right for a producer
 * choosing between variants and wrong for a render nobody will ever want. The
 * bug that rotated a style's subject left three pictures of a different scene
 * in one strip, and there was no way to drop them.
 *
 * Refuses the render the library SHOWS, with the remedy named. A cascade would
 * make the delete pick a new proof, and choosing what a style looks like is a
 * decision rather than a side effect.
 *
 * The file on disk is untouched. This store has never deleted a render's bytes,
 * and a picture somebody re-adopts later is cheaper to keep than to re-earn.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id, runId } = await params;
  const result = await forgetStylePreview(id, runId);
  if (result.outcome === "missing") {
    return NextResponse.json({ error: "That render is not in this style." }, { status: 404 });
  }
  if (result.outcome === "is-proof") {
    return NextResponse.json(
      {
        error: "That is the render this style shows. Choose a different one as the "
          + "library proof first, then this can go.",
      },
      { status: 409 },
    );
  }
  return NextResponse.json({
    style: { ...result.style, proofStale: styleProofIsStale(result.style) },
  });
}
