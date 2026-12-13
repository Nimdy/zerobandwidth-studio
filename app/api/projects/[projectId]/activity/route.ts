import { NextResponse, type NextRequest } from "next/server";
import { readActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Returns the project's activity log, newest first.
 * Returns `{ events }`: the last 200 lines of the project's activity JSONL, corrupt lines skipped; an
 * unknown project or a missing log gives an empty list. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const events = await readActivity(projectId);
  return NextResponse.json({ events });
}
