import { NextResponse } from "next/server";
import { listLabSources } from "@/lib/lab/lab-sources-server";

export const dynamic = "force-dynamic";

/**
 * GET: what the Lab tools' pickers offer — shots that have a clip, projects
 * that have an export, and Lab Runs that have an output. A read of the
 * read-only project store and the ledger; nothing is copied until a tool runs.
 *
 * The Image → Video picture well's shot keyframes are a separate, narrower
 * read: `GET /api/lab/sources/keyframes`.
 */
export async function GET() {
  return NextResponse.json(await listLabSources(), { headers: { "cache-control": "no-store" } });
}
