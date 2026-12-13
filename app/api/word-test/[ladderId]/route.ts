import { NextResponse, type NextRequest } from "next/server.js";
import { readWordTestView, startWordTestReading, wordTestErrorBody } from "@/lib/projects/word-test-reading-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ ladderId: string }> };

/**
 * GET: a Word test's results: for each phrase, its cells beside the control's, paired by the
 * seed each Run's receipt bound, with what the picture reader listed only when the phrase is present and the change
 * in the people it listed (and in faces, for readings made before 2026-12-06). A read: nothing is rendered, read or written.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const { ladderId } = await params;
  try {
    return NextResponse.json(readWordTestView(ladderId), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const refused = wordTestErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}

/**
 * POST: read the Word test's finished cells that are not read yet, one at a time on the CPU: the app's picture
 * reader lists what each shows (recorded in lab_text_runs), stored as Lab
 * evidence (lab_word_readings). It returns `{ started, pending }` at once: 202 when a reading started, 200 when none did; GET shows the progress. No GPU, no Run, no render.
 * Outside app/api/lab: no Lab route may reach the vision model or the QA interpreter.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { ladderId } = await params;
  try {
    const { started, pending } = startWordTestReading(ladderId);
    return NextResponse.json({ started, pending }, { status: started ? 202 : 200 });
  } catch (error) {
    const refused = wordTestErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
