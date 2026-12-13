import { NextResponse, type NextRequest } from "next/server";
import { filmThreadSelftest } from "@/lib/film/thread-model";
import { filmThreadView } from "@/lib/film/thread-view-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET — The Thread (Visualize v2, row 5). A read: nothing is written.
 *
 *   ?shot=<id>[&t=<film seconds>]
 *                  one shot followed backwards BY HASH: its clip and the Run's
 *                  receipt, a bridge's landing edit, the still the clip
 *                  consumed and the images it was given, each Run's bound
 *                  words as spans, the plan row, the section plan, the designs
 *                  and look they read, and the paragraph of the artist's words
 *                  where the idea first appears; every hop with what links it
 *                  (sha match, exact phrase, not found, named by record)
 *   ?selftest=1    the instrument's own proof on a fixture chain (one sha
 *                  tampered must break exactly its hop)
 *
 * The answer carries the project's own words and prompts: a local read, never
 * an export (lib/film/thread-view-server.ts).
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const search = request.nextUrl.searchParams;
  if (search.get("selftest") === "1") {
    const result = filmThreadSelftest();
    return NextResponse.json(result, { status: result.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
  }
  const shotId = search.get("shot");
  if (!shotId) return NextResponse.json({ error: "shot is required." }, { status: 400 });
  const tParam = search.get("t");
  const t = tParam === null || tParam === "" ? null : Number(tParam);
  if (t !== null && !Number.isFinite(t)) return NextResponse.json({ error: "t is a number of seconds into the film." }, { status: 400 });
  const view = await filmThreadView(projectId, shotId, t);
  if ("error" in view) return NextResponse.json({ error: view.error }, { status: view.status });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
