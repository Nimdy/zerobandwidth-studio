import "server-only";
import { activeSceneBuilderShotPlanJob } from "@/lib/projects/gpu-job-store";
import { logActivity } from "@/lib/projects/activity";
import { getProject, updateSceneBuilderShotPlanning } from "@/lib/projects/store";
import { emitTrace } from "@/lib/trace/runtime";
import type { Project } from "@/lib/projects/types";

const ORPHAN_GRACE_MS = 30_000;

function staleEnough(updatedAt: string, nowMs: number): boolean {
  const ts = Date.parse(updatedAt);
  return !Number.isFinite(ts) || nowMs - ts >= ORPHAN_GRACE_MS;
}

/**
 * A Scene Builder Shot planning Run is only live when it has a matching
 * durable cockpit_jobs row. After an app/WSL restart, the JSON project state
 * can still say "planning" even though the worker and lease are gone; reconcile
 * that orphan before the UI can show fake progress or a fake cancel button.
 */
export async function reconcileSceneBuilderShotPlanning(projectId: string): Promise<Project | null> {
  let project = await getProject(projectId);
  if (!project?.sceneBuilderStudio?.sessions.length) return project;
  const nowMs = Date.now();
  let reconciled = project;
  for (const session of project.sceneBuilderStudio.sessions) {
    const planning = session.shotPlanning;
    if (planning?.status !== "planning") continue;
    if (!staleEnough(planning.updatedAt, nowMs)) continue;
    if (activeSceneBuilderShotPlanJob(project.id, session.id)) continue;
    const updated = await updateSceneBuilderShotPlanning({
      projectId: project.id,
      sessionId: session.id,
      runId: planning.id,
      patch: {
        status: "failed",
        phase: "failed",
        error: "Shot planning was orphaned outside the durable job ledger after an app restart. No Shots, keyframes, or videos were created. Retry starts a new ledger-owned Run.",
        completedAt: new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString(),
      },
    }).catch(() => null);
    if (updated) {
      reconciled = updated;
      const message = `Scene Builder Shot planning orphan reconciled: ${planning.scope?.label ?? `Run ${planning.id}`} had no active durable job after restart. No Shots, keyframes, or videos were created.`;
      await logActivity(project.id, "scene", message, "warn");
      emitTrace({
        source: "scene-builder",
        kind: "shot-plan.orphan-reconciled",
        level: "warn",
        message,
        projectId: project.id,
        jobId: planning.id,
        path: ["browser", "next-api", "ledger", "scene-builder-store"],
        meta: {
          sessionId: session.id,
          planningRunId: planning.id,
          completedScenes: planning.completedScenes,
          totalScenes: planning.totalScenes,
          plannedShots: planning.plannedShots,
          lastCheckpointAt: planning.updatedAt,
          scope: planning.scope ?? null,
        },
      });
    }
  }
  return reconciled;
}
