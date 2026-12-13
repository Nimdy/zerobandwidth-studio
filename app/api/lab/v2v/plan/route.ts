import { NextResponse, type NextRequest } from "next/server";
import { LabToolError } from "@/lib/lab/lab-tools-server";
import { parseLabV2vRequest, planLabV2v } from "@/lib/lab/lab-v2v-server";

export const dynamic = "force-dynamic";

/**
 * POST: the Video → Video pre-render plan — frames, windows and latent
 * positions against the measured ceiling, the exact byte count and SHA-256 of
 * the instruction, and the digest the Render button sends back. A READ
 * computed from its body: nothing is copied, queued or written.
 */
export async function POST(request: NextRequest) {
  try {
    const body = parseLabV2vRequest(await request.json().catch(() => null));
    return NextResponse.json({ plan: await planLabV2v(body) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof LabToolError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Planning a Lab video-to-video effect failed", error);
    return NextResponse.json({ error: "The plan could not be made." }, { status: 500 });
  }
}
