import { getProjectReadOnly } from "@/lib/projects/store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { stillProvenance } from "@/lib/projects/still-provenance";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * GET — what package actually drew the still currently on this shot.
 *
 * Reads the keyframe Run's receipt, never the shot's `stillEngine` selector:
 * that selector is a choice about the NEXT render and was measured null beside
 * a real Qwen-drawn picture on 2026-09-17. `provenance: null` is an honest
 * "no Run to read", and is not an error — a caption must never break a panel.
 */
export async function GET(_request: Request, { params }: Context) {
  try {
    const { projectId, shotId } = await params;
    const project = await getProjectReadOnly(projectId);
    const shot = project?.shots.find((entry) => entry.id === shotId);
    if (!project || !shot) return Response.json({ error: "Shot not found." }, { status: 404 });
    const runId = shot.keyframeRunId ?? null;
    if (!runId) return Response.json({ provenance: null });
    let receipt: unknown = null;
    try { receipt = readGenerationReceipt(runId); } catch { receipt = null; }
    return Response.json({ provenance: stillProvenance(runId, receipt) });
  } catch {
    return Response.json({ provenance: null });
  }
}
