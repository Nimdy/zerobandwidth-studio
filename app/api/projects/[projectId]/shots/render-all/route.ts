import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { bindDirectorStills } from "@/lib/projects/planning/director-stills-server";
import { enqueueProjectRenders, type RenderAllPhase } from "@/lib/projects/render-all-server";
import { getProject } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — Generate all stills / Animate all: admit every target shot
 * through the admission its own button uses, then let the ledger own it.
 * The route is the wiring only; the policy and its refusals are in
 * `render-all-server`, held with fakes.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { phase?: unknown; shotIds?: unknown; expectedDirectionRevisions?: unknown } | null;
  const phase = body?.phase;
  if (phase !== "keyframes" && phase !== "clips") {
    return Response.json({ error: "phase must be 'keyframes' or 'clips'." }, { status: 400 });
  }
  const shotIds = body?.shotIds;
  if (shotIds !== undefined && (!Array.isArray(shotIds) || shotIds.some((id) => typeof id !== "string" || !id))) {
    return Response.json({ error: "shotIds must be a list of shot ids when given." }, { status: 400 });
  }
  /*
   * A REVIEWED STILLS BATCH (Completion Matrix P0 #5, 2026-11-27): `expectedDirectionRevisions` names, for every shot in
   * `shotIds` and no other, the SHA-256 revision of the accepted direction the artist was shown. Each shot is admitted
   * only from that direction (the per-shot admission's own check) and refused, with its reason, when it has moved; no
   * landing is bound at queue time. Malformed or partial maps are refused whole, before anything is admitted.
   */
  const revisions = body?.expectedDirectionRevisions;
  if (revisions !== undefined) {
    const entries = revisions && typeof revisions === "object" && !Array.isArray(revisions) ? Object.entries(revisions as Record<string, unknown>) : null;
    const ids = Array.isArray(shotIds) ? new Set(shotIds as string[]) : null;
    if (phase !== "keyframes" || !ids || !entries || entries.length !== ids.size
      || entries.some(([id, revision]) => !ids.has(id) || typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision))) {
      return Response.json({
        error: "expectedDirectionRevisions is for stills only, and must name one SHA-256 revision for each shot in shotIds and no other. Nothing was drawn.",
      }, { status: 400 });
    }
  }
  const result = await enqueueProjectRenders(
    {
      projectId, phase: phase as RenderAllPhase, shotIds: shotIds as readonly string[] | undefined,
      ...(revisions !== undefined ? { expectedDirectionRevisions: revisions as Readonly<Record<string, string>> } : {}),
    },
    {
      getProject,
      admitArtistKeyframe: async (pid, shotId, expectedDirectionRevision) => {
        const projection = await admitProjectKeyframeArtistWorkflowPackage({ projectId: pid, shotId, ...(expectedDirectionRevision ? { expectedDirectionRevision } : {}) });
        return { runId: projection.runId };
      },
      enqueueClip: (input) => enqueueRenderStageJob({ projectId: input.projectId, shotId: input.shotId, stage: "clip", lane: input.lane }),
      /* The Director's own bind over that one landing, the one the render batch runs before drawing it. */
      bindLanding: async (pid, shotId) => {
        const result = await bindDirectorStills(pid, { shotIds: [shotId] });
        return result.shots[0] ?? { outcome: "refused", reason: "The landing's still direction could not be bound." };
      },
    },
  );
  if (result.outcome === "no-project") {
    return Response.json({ error: "Project not found." }, { status: 404 });
  }
  return Response.json({ ...result, project: await getProject(projectId) });
}
