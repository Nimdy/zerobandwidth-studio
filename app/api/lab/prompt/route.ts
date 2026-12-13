import { NextResponse, type NextRequest } from "next/server";
import { LAB_PROMPT_PRESETS } from "@/lib/lab/prompt-presets";
import { LabPromptError, labTextEngineHealth, parseLabTextRequest, runLabText } from "@/lib/lab/lab-prompt-server";
import { listLabTextRuns } from "@/lib/lab/lab-text-store";

export const dynamic = "force-dynamic";

/**
 * GET: the Prompt tab's instructions (every preset, versioned, in full),
 * which CPU engines answer right now, and the latest recorded answers. A read:
 * a health probe of each local service, nothing started.
 */
export async function GET() {
  return NextResponse.json(
    { presets: LAB_PROMPT_PRESETS, health: await labTextEngineHealth(), runs: listLabTextRuns(20) },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * POST: ask one CPU brain once — rewrite the words, or describe a picture or
 * a clip's frames — and record the instruction (with its SHA-256), the
 * parameters, the input and the answer. NO GPU JOB is created and nothing is
 * bound anywhere: the answer comes back for the page to put in a box, where
 * the artist edits it and chooses to render. A refused or failed call is
 * recorded too, and answered 502/503 with its own words.
 */
export async function POST(request: NextRequest) {
  let body;
  try {
    body = parseLabTextRequest(await request.json().catch(() => null));
  } catch (error) {
    if (error instanceof LabPromptError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a Lab Prompt request failed", error);
    return NextResponse.json({ error: "The request is invalid." }, { status: 400 });
  }
  const run = await runLabText(body);
  if (run.status === "failed") {
    /* An engine that is down is a 503 (the page then offers the 4B); anything else it said is a 502 in its own words. */
    const status = /not running|Cannot reach/i.test(run.error ?? "") ? 503 : 502;
    return NextResponse.json({ error: run.error, run }, { status });
  }
  return NextResponse.json({ run });
}
