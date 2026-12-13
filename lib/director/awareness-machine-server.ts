import "server-only";
import { listActiveGpuJobs } from "@/lib/projects/gpu-job-store";
import { listActivePlanningJobs } from "@/lib/projects/planning/job-store";
import { readPlannerResidencyNotes } from "@/lib/projects/planner-residency";
import { plannerStopping, plannerWorkInFlight } from "@/lib/brain/planner-yield";
import type { DirectorAwarenessMachine } from "./awareness";

export const DIRECTOR_MACHINE_UNREAD = "This machine's job ledger could not be read.";

/**
 * THE MACHINE, READ ONCE PER DIRECTOR TURN, IN PROCESS (awareness v1; gap analysis §4.4).
 *
 * What `/api/queue` shows, without its ComfyUI queue read: every non-terminal row of the GPU ledger and every queued or
 * running planning pass, across all projects, split into this project's and the others'; the guardian's two hold notes
 * (passes held for a render, a render waiting for the planner); and the planner's in-process flags. Each is a plain
 * SELECT or an in-memory read: no GPU, no ComfyUI, no model server, no watcher started, nothing written and no poll.
 * `gpuBusy()` is deliberately not called: it reconciles direct-render watchers as it reads, which can start a recovery.
 *
 * A read that throws makes the reading say so (`error`), and the contract then claims nothing about the machine.
 */
export function readDirectorAwarenessMachine(projectId: string, now: () => Date = () => new Date()): DirectorAwarenessMachine {
  const readAt = now().toISOString();
  try {
    const ledger = listActiveGpuJobs(), planning = listActivePlanningJobs(), notes = readPlannerResidencyNotes();
    const holds = [...notes.passHold ? [{ kind: "passes-held" as const, message: notes.passHold.message, since: notes.passHold.since }] : [],
      ...notes.renderWait ? [{ kind: "render-waits" as const, message: notes.renderWait.message, since: notes.renderWait.since }] : []];
    return { readAt,
      ledger: { active: ledger.length, thisProject: ledger.filter(row => row.projectId === projectId).length, otherProjects: ledger.filter(row => row.projectId !== projectId).length,
        kinds: [...new Set(ledger.map(row => row.kind))].sort() },
      planning: { queued: planning.filter(row => row.status === "queued").length, running: planning.filter(row => row.status === "running").length,
        thisProject: planning.filter(row => row.projectId === projectId).length, otherProjects: planning.filter(row => row.projectId !== projectId).length },
      holds, planner: { workInFlight: plannerWorkInFlight(), stopping: plannerStopping() }, error: null };
  } catch (error) {
    /* A runtime failure's own words stay in the server log (P0 #18); the reading carries a fixed sentence. */
    console.error("director awareness: the machine reading failed", error);
    return { readAt, ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] }, planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 },
      holds: [], planner: { workInFlight: false, stopping: false }, error: DIRECTOR_MACHINE_UNREAD };
  }
}
