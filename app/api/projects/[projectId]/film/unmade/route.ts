import { NextResponse, type NextRequest } from "next/server";
import { filmUnmadeSelftest } from "@/lib/film/unmade-model";
import { filmUnmadeCallText, filmUnmadeView } from "@/lib/film/unmade-view-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET — The Unmade (Visualize v2, row 4). A read: nothing is written.
 *
 *   (no query)     the tree: the made film, every planning record and room
 *                  pass behind it, and everything the Director wrote and did
 *                  not make (pitches not chosen, refused answers with their
 *                  refusals and what each repair changed, calls cut off and
 *                  where, versions replaced or never accepted, answers not
 *                  kept, what a pass dropped), each with how it is linked
 *                  and its recorded size. The reasoning's words are NOT in it.
 *   ?call=<room pass row id>&part=reasoning|answer
 *                  one call's recorded words, fetched when a person expands it
 *   ?selftest=1    the instrument's own proof on a fixture (one prompt byte
 *                  changed must unplace the failed pass it placed)
 *
 * The answer carries the project's own planning words: a local read, never an
 * export (lib/film/unmade-view-server.ts).
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const search = request.nextUrl.searchParams;
  const headers = { "cache-control": "no-store" };
  if (search.get("selftest") === "1") {
    const result = filmUnmadeSelftest();
    return NextResponse.json(result, { status: result.ok ? 200 : 500, headers });
  }
  const callId = search.get("call");
  if (callId !== null) {
    const part = search.get("part");
    if (part !== "reasoning" && part !== "answer") return NextResponse.json({ error: "part is reasoning or answer." }, { status: 400, headers });
    const text = await filmUnmadeCallText(projectId, callId, part);
    if ("error" in text) return NextResponse.json({ error: text.error }, { status: text.status, headers });
    return NextResponse.json(text, { headers });
  }
  const view = await filmUnmadeView(projectId);
  if ("error" in view) return NextResponse.json({ error: view.error }, { status: view.status, headers });
  return NextResponse.json(view, { headers });
}
