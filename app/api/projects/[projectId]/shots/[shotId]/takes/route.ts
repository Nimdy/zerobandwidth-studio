import { NextResponse } from "next/server";
import { readShotTakePieces } from "@/lib/projects/film-multishot-take-server";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readShotTakeRuns } from "@/lib/projects/take-stack-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * GET — the shot's still and clip Runs, newest first, as takes (spec §3, P4): each Run's status, the output it wrote and
 * the digest the worker recorded, the seed its receipt bound, its package and, for a clip, the still it opened on. The
 * page joins these to the shot it already holds (`takeStack`), so the stack follows the shot as it changes.
 * `pieces` are the shot's recorded multi-shot pieces, each with the one take and the Run it was cut from (a piece has
 * no Run of its own), so the stack names a piece's take and its receipt instead of "no receipt".
 *
 * A pure read of the ledger, the receipts and the candidate records: no migration, no reconciliation, no write.
 * Restoring a take is `restore-take`; stopping one is `render-stop`.
 */
export async function GET(_request: Request, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const project = await getProjectReadOnly(projectId);
  if (!project?.shots.some((shot) => shot.id === shotId)) {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  /* A candidate store that cannot be read gives no pieces: the stack shows what it showed before. */
  const pieces = await readShotTakePieces(projectId, shotId).catch(() => []);
  return NextResponse.json({ runs: readShotTakeRuns(projectId, shotId), pieces }, { headers: { "Cache-Control": "no-store" } });
}
