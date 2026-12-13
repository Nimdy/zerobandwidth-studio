import { NextResponse, type NextRequest } from "next/server";

import {
  settledWorkflowPackageJobsForResource,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { getProject } from "@/lib/projects/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; panelId: string }> };

/**
 * EVERY SKETCH THIS PANEL HAS EVER HAD.
 *
 * `StoryboardPanelV1.art` is SINGULAR: a re-render overwrites it, and the
 * previous image stays on disk under a filename nobody records. So a producer
 * comparing two media, or two wordings, could see only whichever they rendered
 * last -- and the comparison a cheap proof tier exists to support was the one
 * thing the board could not show.
 *
 * The ledger already has all of it. Each settled Run wrote its own
 * `result_json` with the ref it produced, so this is a pure SELECT over rows
 * that were always there. Nothing is copied, nothing is re-hashed, and no new
 * store appears: the panel keeps exactly one current art, and this is its
 * history beside it.
 *
 * READ-ONLY, and a GET that writes nothing is the rule the whole workflow-package
 * design turns on (ADR-003): only the durable worker settles a Run.
 *
 * The composed prompt of each entry comes back too, because that is the whole
 * point -- two sketches of one panel differ by their prompt bytes, and without
 * them a producer is comparing pictures with no record of what was asked.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, panelId } = await params;
  const project = await getProject(projectId);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  const panel = project.storyboardBoard?.panels.find((entry) => entry.id === panelId);
  if (!panel) {
    return NextResponse.json({ error: "Panel not found." }, { status: 404 });
  }

  /*
   * Scoped by resource rather than by project, because a panel id is already
   * unique and the ledger's own SQL guard pins `resource_id` to the panel for
   * this resource type.
   */
  const jobs = settledWorkflowPackageJobsForResource("storyboard-panel", panelId);

  const entries = jobs
    .map((job: JobRecord) => {
      /*
       * `workflowPackageOutput.ref`, read off a real stored row rather than
       * guessed. The first version of this reached for `result.art.ref`, which
       * is the shape the PANEL carries, not the shape the LEDGER does -- so it
       * returned an empty history against three real rows and looked like "this
       * panel has never rendered". AGENTS.md contract rule 1: find the writer,
       * read what field it writes, and check THAT.
       */
      const result = job.result as { workflowPackageOutput?: { ref?: unknown } } | undefined;
      const payload = job.payload as {
        resource?: { sourceSnapshot?: { composedPrompt?: unknown; seed?: unknown } };
      } | undefined;
      const snapshot = payload?.resource?.sourceSnapshot;
      return {
        runId: job.id,
        ref: result?.workflowPackageOutput?.ref ?? null,
        composedPrompt: typeof snapshot?.composedPrompt === "string"
          ? snapshot.composedPrompt
          : null,
        seed: typeof snapshot?.seed === "number" ? snapshot.seed : null,
        settledAt: job.finishedAt ?? job.updatedAt,
        /*
         * Which of these the panel is showing NOW. Derived rather than stored,
         * so it cannot disagree with the panel.
         */
        current: panel.art?.runId === job.id,
      };
    })
    .filter((entry) => entry.ref !== null);

  return NextResponse.json(
    { panelId, entries },
    { headers: { "Cache-Control": "no-store" } },
  );
}
