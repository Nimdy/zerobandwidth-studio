import { NextResponse, type NextRequest } from "next/server";
import {
  acknowledgeDeadLetter,
  DeadLetterAcknowledgementRefusal,
  parseDeadLetterAcknowledgementRequest,
  readDeadLetterAcknowledgements,
  readDeadLetterCounter,
} from "@/lib/qa/telemetry-dead-letter-history";

export const dynamic = "force-dynamic";

/**
 * GET: the telemetry dead-letter counter (per site: count, last error, last failure), when it was last written,
 * and the acknowledgements beside it: per site the count and last failure marked as history, and the append-only
 * history of every acknowledgement. A read.
 */
export async function GET() {
  const counter = readDeadLetterCounter();
  const acknowledgements = readDeadLetterAcknowledgements();
  return NextResponse.json(
    {
      counter: counter.letters,
      counterUpdatedAt: counter.updatedAt,
      acknowledged: acknowledgements.sites,
      history: acknowledgements.history,
    },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * Marks a recovered dead letter as history. Body: `{action: "acknowledge", site, count, lastAt}`, the count and
 * last failure the producer read. Records an acknowledgement beside the counter and appends it to the history;
 * the counter itself is never changed, and the AI Director leaves the site out only while its count and last
 * failure stay exactly these, so a new failure brings the finding back. 409, writing nothing, for a site the
 * counter does not hold, a count or last failure that no longer match the counter's (a stale press), or a site
 * no telemetry has been written since. 200 with `alreadyAcknowledged` when that state was already marked.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as unknown;
  try {
    const result = acknowledgeDeadLetter(parseDeadLetterAcknowledgementRequest(body));
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof DeadLetterAcknowledgementRefusal) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[telemetry dead letters] acknowledgement failed", error);
    return NextResponse.json({ error: "The acknowledgement could not be recorded. Nothing was changed." }, { status: 500 });
  }
}
