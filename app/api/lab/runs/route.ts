import { NextResponse, type NextRequest } from "next/server";
import { parseLabRunRequest } from "@/lib/lab/lab-run-contract";
import { admitLabRuns, labRunAdmissionErrorBody } from "@/lib/lab/lab-run-server";
import { LabTakeQueryError, labTakeJson, labTakeSearchInputFromParams, searchLabTakes } from "@/lib/lab/lab-take-search-server";
import { LAB_CURATION_TAGS_RULE, labCurationTags } from "@/lib/lab/lab-store";

export const dynamic = "force-dynamic";

/**
 * GET: the Lab's gallery, newest first. A read; it never creates the database.
 *
 * The legacy parameters keep their exact behaviour: `limit` (120, at most
 * 500), `mode`, `package`, `starred=1`, `status`, `takes=1` (leave out the
 * windows Lab chains made) and `before=<createdAt>`. Unknown parameters are
 * ignored. The take browser adds (lib/lab/lab-take-search-server.ts):
 *
 *   q        the take query language, ANDed with the legacy parameters
 *   lock     a second query ANDed on the server, which nothing in q can loosen
 *   tz       the IANA zone its dates are read in (UTC)
 *   from/to  a half-open [from, to) on created_at: one day section
 *   cursor   the next page (keyset, stable under equal timestamps)
 *   since    the rows newer than the head row, under the same query
 *   ids      up to 120 rows' current state, whatever the filters
 *   fields=tile  the slim row; count=1  adds `total`
 *
 * A malformed query, cursor, zone or range is a 400 with `code` and the words.
 */
export async function GET(request: NextRequest) {
  try {
    const body = searchLabTakes(labTakeSearchInputFromParams(request.nextUrl.searchParams));
    return labTakeJson(request.headers?.get("accept-encoding"), body);
  } catch (error) {
    if (error instanceof LabTakeQueryError) return NextResponse.json(error.body(), { status: 400, headers: { "cache-control": "no-store" } });
    throw error;
  }
}

/**
 * POST: admit one Lab Run per requested seed through the ordinary guarded
 * worker. The body is the closed Lab intent (lib/lab/lab-run-contract.ts);
 * an unknown key is a 400 that names it. Beside it, optional `tags` (up to 12
 * words) are written to each new take's curation row and nowhere else. The
 * prompt slot receives the body's bytes. Returns 202 with the admitted Run
 * ids; rendering happens in the one GPU worker, in queue order, behind any
 * production work.
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The Lab request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  /*
   * `tags` rides BESIDE the closed intent, never in it: curation for the take's row (a script tags its test
   * renders "test" as it makes them), split off before the intent is parsed, so the intent keeps refusing
   * every key it has no field for, and the tags reach no source, payload, receipt or graph.
   */
  let curation: { tags?: readonly string[] } = {};
  if (body && typeof body === "object" && !Array.isArray(body) && Object.hasOwn(body, "tags")) {
    const { tags: raw, ...intent } = body as Record<string, unknown>;
    const tags = labCurationTags(raw);
    if (!tags) return NextResponse.json({ error: LAB_CURATION_TAGS_RULE, code: "invalid-request" }, { status: 400 });
    curation = { tags };
    body = intent;
  }
  try {
    const runs = await admitLabRuns(parseLabRunRequest(body), {}, {}, curation);
    return NextResponse.json({ runs }, { status: 202 });
  } catch (error) {
    const refused = labRunAdmissionErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
