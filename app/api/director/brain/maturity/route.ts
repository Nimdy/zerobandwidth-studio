import { NextResponse } from "next/server.js";
import { readBrainMaturity } from "@/lib/director/brain-maturity-server";

export const dynamic = "force-dynamic";

/**
 * The Director Brain's Maturity view (`director-brain-maturity-v1`): how mature the Director is, read at request time
 * from the development records this installation holds, if any (a public installation holds none and the view says so),
 * with each file's sha256 and modification time, the served build's identity, and the
 * operation catalogue's unsupported operations. Read-only and local: it uploads nothing and reads no conversation,
 * trace or telemetry. Tables and statements are returned verbatim with their file, heading, line and written date;
 * evidence rows are classified only by the documents' own words; a part that cannot be parsed is returned as
 * `{ unparsed: true, source, reason }`. It returns no score and no aggregate.
 */
export async function GET() {
  const body = await readBrainMaturity();
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
