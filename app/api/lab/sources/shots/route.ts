import { NextResponse } from "next/server";
import { listLabShotTargets } from "@/lib/lab/lab-send-to-shot-server";

export const dynamic = "force-dynamic";

/**
 * GET: the shots "Send to shot" can open with a Lab picture, newest project
 * first: each shot's label, canvas size and current still, whether that still
 * came from the Lab (and can be put back), and whether the project has render
 * work in flight (a send waits for it). No words, cast, place or look. A read
 * of the read-only project store and the ledger; the send itself is
 * `POST /api/projects/[projectId]/shots/[shotId]/keyframe/from-lab`.
 */
export async function GET() {
  return NextResponse.json({ projects: await listLabShotTargets() }, { headers: { "cache-control": "no-store" } });
}
