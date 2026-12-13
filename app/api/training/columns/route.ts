import { NextResponse, type NextRequest } from "next/server";
import { parseColumnsQuery, trainingColumns } from "@/lib/training/training-columns-server";

export const dynamic = "force-dynamic";

/**
 * GET ?cells=<base64url JSON [{prompt, seed}]>&reels=<Lab Run ids>: the Lab
 * takes the Training Studio draws beside the trainer's previews (Training
 * Studio §5.2, §6.2): for each preview cell its Before take (the newest
 * finished t2v on exactly those words whose receipt bound that seed) and its
 * Route (that take's newest Image -> Video descendant through a klein edit),
 * and for each before-reel take its arms (the edits of its frames, and the
 * Image -> Video of each edit). Derived from the Lab's own records every time;
 * nothing is stored. A read: it writes nothing and starts nothing.
 */
export async function GET(request: NextRequest) {
  const query = parseColumnsQuery(new URL(request.url).searchParams);
  if (query.refusal) return NextResponse.json({ error: query.refusal, code: "invalid-request" }, { status: 400 });
  return NextResponse.json(trainingColumns(query), { headers: { "cache-control": "no-store" } });
}
