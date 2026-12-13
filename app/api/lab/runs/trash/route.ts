import { NextResponse, type NextRequest } from "next/server";
import { LabDeleteError, parseLabDeleteIds, trashLabRuns } from "@/lib/lab/lab-delete-server";

export const dynamic = "force-dynamic";

/**
 * POST { ids, op: "trash" | "restore" }: move takes to the Lab's Trash, or
 * bring them back. Curation only: nothing is removed, and a trashed take is
 * hidden from every listing and picker until it is restored or deleted
 * permanently. All or nothing: a take still rendering or settling, a chain's
 * window or a deleted take refuses the call in words (409) and nothing moves.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: 'Send { ids, op: "trash" | "restore" }.', code: "invalid-request" }, { status: 400 });
  }
  const unexpected = Object.keys(body).filter((key) => key !== "ids" && key !== "op");
  if (unexpected.length) return NextResponse.json({ error: `The Trash takes ids and op; ${unexpected.join(", ")} is not one of them.`, code: "invalid-request" }, { status: 400 });
  if (body.op !== "trash" && body.op !== "restore") return NextResponse.json({ error: 'op is "trash" or "restore".', code: "invalid-request" }, { status: 400 });
  try {
    const result = trashLabRuns(parseLabDeleteIds(body.ids), body.op);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof LabDeleteError) return NextResponse.json(error.body(), { status: error.status });
    throw error;
  }
}
