import { NextResponse, type NextRequest } from "next/server";
import { LabToolError } from "@/lib/lab/lab-tools-server";
import { parseLabUpscaleRequest, planLabUpscale } from "@/lib/lab/lab-upscale-server";

export const dynamic = "force-dynamic";

/**
 * POST: the Upscale plan for a source, a target and an engine — the geometry,
 * the windows against the ceiling, the words the x2 upscaler would bind and
 * where the new files would go, with the digest the button sends back. A READ
 * computed from its body: nothing is copied, queued or written.
 */
export async function POST(request: NextRequest) {
  try {
    const body = parseLabUpscaleRequest(await request.json().catch(() => null));
    return NextResponse.json({ plan: await planLabUpscale(body) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof LabToolError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Planning a Lab upscale failed", error);
    return NextResponse.json({ error: "The plan could not be made." }, { status: 500 });
  }
}
