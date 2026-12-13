import { NextResponse, type NextRequest } from "next/server";
import { checkTrigger, TriggerCheckError } from "@/lib/training/trigger-check-server";

export const dynamic = "force-dynamic";

/**
 * GET ?trigger=<word>[&suggestFor=<name>]: how LTX's own text encoder splits a trigger, whether a piece is a word
 * the model knows, and (for a name) up to four made-up triggers whose pieces mean nothing. Read-only and advisory:
 * nothing is stored and no set is changed.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  try {
    return NextResponse.json(await checkTrigger({ trigger: params.get("trigger"), suggestFor: params.get("suggestFor") ?? undefined }));
  } catch (error) {
    if (error instanceof TriggerCheckError) return NextResponse.json({ error: error.message, code: "invalid-request" }, { status: 400 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Checking a trigger failed", error);
    return NextResponse.json({ error: "The trigger could not be checked.", code: "trigger-check" }, { status: 500 });
  }
}
