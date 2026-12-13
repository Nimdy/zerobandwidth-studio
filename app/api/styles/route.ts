import { NextResponse, type NextRequest } from "next/server";
import { createStyle, listStyles, styleProofIsStale } from "@/lib/projects/style-store";
import { StyleInputError } from "@/lib/projects/style-input";

export const dynamic = "force-dynamic";

/** GET — the whole library, with each entry's proof freshness computed. */
export async function GET() {
  const styles = await listStyles();
  return NextResponse.json({
    styles: styles.map((entry) => ({ ...entry, proofStale: styleProofIsStale(entry) })),
  });
}

/**
 * Creates a style library entry, with no proof yet. Nothing renders.
 * Body: `name`, `tags` and `styleTags` (at least one tag between them), and optional `note`,
 * `motionBias` and `kind` ("style", "shot" or "artist").
 * Returns 201 `{ style }`; 400 on invalid input.
 */
export async function POST(request: NextRequest) {
  try {
    const style = await createStyle(await request.json().catch(() => null));
    return NextResponse.json({ style }, { status: 201 });
  } catch (error) {
    if (error instanceof StyleInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
