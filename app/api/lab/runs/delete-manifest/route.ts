import { NextResponse, type NextRequest } from "next/server";
import {
  LabDeleteError,
  labDeleteManifest,
  listLabRunIdsWithLeftovers,
  listTrashedLabRunIds,
  parseLabDeleteIds,
  type LabDeleteAction,
} from "@/lib/lab/lab-delete-server";

export const dynamic = "force-dynamic";

/**
 * GET: what deleting these takes would remove and what it would keep, and why
 * (lib/lab/lab-delete-server.ts). A pure read: it creates no database and
 * writes no file.
 *
 *   ids=<id,id,…>   the takes (at most 500), or
 *   trash=1         every take in the Trash (what Empty Trash would delete)
 *   leftovers=1     every take deleted permanently that still has something
 *                   on disk or in a table (what "Finish deleting" sweeps)
 *   for=trash|purge the action the refusals are for (purge by default)
 *
 * The answer's `manifestSha256` is what `POST /api/lab/runs/purge` must carry.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const action: LabDeleteAction = params.get("for") === "trash" ? "trash" : "purge";
  try {
    const ids = params.get("trash") === "1" ? listTrashedLabRunIds()
      : params.get("leftovers") === "1" ? await listLabRunIdsWithLeftovers()
        : parseLabDeleteIds(params.get("ids") ?? "");
    return NextResponse.json(await labDeleteManifest(ids, action), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof LabDeleteError) return NextResponse.json(error.body(), { status: error.status, headers: { "cache-control": "no-store" } });
    throw error;
  }
}
