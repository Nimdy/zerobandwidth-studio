import { NextResponse, type NextRequest } from "next/server";
import { LabExtendError, parseLabExtendPlanRequest, readLabExtendPlan } from "@/lib/lab/lab-extend-server";

export const dynamic = "force-dynamic";

/**
 * POST: the Extend pre-render plan for a clip in the Lab input store: its size,
 * frames, rate and sound, where the two handles may sit (the context in 8n+1
 * frames, the seconds added in multiples of 8), and, when both are sent,
 * exactly which frames are read and made and what the file will be, or the
 * rule that refuses it (lib/lab/lab-extend.ts). A READ computed from its body:
 * nothing is copied, queued or written. Render is the ordinary
 * POST /api/lab/runs with mode "extend".
 */
export async function POST(request: NextRequest) {
  try {
    const body = parseLabExtendPlanRequest(await request.json().catch(() => null));
    return NextResponse.json(await readLabExtendPlan(body), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof LabExtendError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Planning a Lab extension failed", error);
    return NextResponse.json({ error: "The extension could not be planned." }, { status: 500 });
  }
}
