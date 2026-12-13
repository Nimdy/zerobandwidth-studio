import { NextResponse, type NextRequest } from "next/server";
import { LabRetakeError, parseLabRetakePlanRequest, readLabRetakePlan } from "@/lib/lab/lab-retake-server";

export const dynamic = "force-dynamic";

/**
 * POST: the Retake pre-render plan for a clip in the Lab input store: its size,
 * frames, rate and sound, the latent boundaries the range handles sit on, and,
 * when a stretch is sent, exactly which frames and which sound the graph will
 * regenerate or the rule that refuses it (lib/lab/lab-retake.ts). A READ
 * computed from its body: nothing is copied, queued or written. Render is the
 * ordinary POST /api/lab/runs with mode "retake".
 */
export async function POST(request: NextRequest) {
  try {
    const body = parseLabRetakePlanRequest(await request.json().catch(() => null));
    return NextResponse.json(await readLabRetakePlan(body), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof LabRetakeError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Planning a Lab retake failed", error);
    return NextResponse.json({ error: "The retake could not be planned." }, { status: 500 });
  }
}
