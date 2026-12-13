import "server-only";
import { DestructiveMaintenanceBusyError, withShotSourceMutationMaintenance } from "./destructive-admission";
import { identifyLocalArtifact, type LocalArtifactIdentity } from "./local-artifact-identity";
import { commitShotKeyframeAdoption, getProjectReadOnly } from "./store";
import { takeStack } from "./take-stack";
import { readShotTakeRuns } from "./take-stack-server";
import type { Shot } from "./types";

/**
 * AN EARLIER STILL, PUT BACK FROM ITS RUN (spec §3 "Pick", P9). The shot record keeps no history of stills, so the take
 * stack reads them from the Run ledger, and until now an earlier still could only be looked at. This makes one the shot's
 * still again, and only when three things hold:
 *
 *  1. THE BYTES ARE THE RUN'S. The file the Run wrote is hashed now and must equal the SHA-256 (and length) the Run
 *     recorded for its output, from the worker's settlement or its receipt. A file changed, replaced or gone since is
 *     refused with both digests said; a Run that recorded no digest is refused, because nothing could be checked.
 *  2. NOTHING IS LOST. The still it replaces must itself be a Run's (so the stack still shows it, as an earlier take),
 *     and the clip it clears moves into the shot's past takes through the store's own adoption (`adoptKeyframe`, P4).
 *     No file, take, Run or receipt is deleted or rewritten.
 *  3. THE SHOT IS NOT RENDERING. Refused while this shot has a render queued or running, by the shot-scoped source fence
 *     (`withShotSourceMutationMaintenance`) and again inside the store's locked write. Other shots may render.
 *
 * The adoption is the store's existing one (`commitShotKeyframeAdoption`), which now names the Run it was checked against
 * as the still's (`keyframeRunId`), so its receipt and every reader that follows the still read that Run's evidence. The
 * shot's seed and words are not touched. No GPU, no new Run, no migration.
 */
export type StillRestoreAnswer =
  | { readonly outcome: "restored"; readonly shot: Shot; readonly runId: string; readonly sha256: string }
  | { readonly outcome: "refused"; readonly status: 400 | 404 | 409 | 422; readonly error: string };

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
const refused = (status: 400 | 404 | 409 | 422, error: string): StillRestoreAnswer => ({ outcome: "refused", status, error });
const short = (sha: string) => sha.slice(0, 12);
export const STILL_RESTORE_BUSY = "Wait for this shot's render to finish: its still is not swapped while it renders.";

export async function restoreShotStillTake(projectId: string, shotId: string, runId: unknown): Promise<StillRestoreAnswer> {
  if (typeof runId !== "string" || !RUN_ID.test(runId)) return refused(400, "runId (the still's Run) is required.");
  const project = await getProjectReadOnly(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!shot) return refused(404, "Shot not found.");
  if (shot.promptId || shot.status === "queued" || shot.status === "rendering") return refused(409, STILL_RESTORE_BUSY);

  const runs = readShotTakeRuns(projectId, shotId, 200);
  const run = runs.find((candidate) => candidate.runId === runId && candidate.kind === "still") ?? null;
  if (!run) return refused(404, "This shot has no still Run with that id.");
  const entry = takeStack(shot, runs).stills.find((candidate) => candidate.runId === runId) ?? null;
  if (entry?.mark === "selected") return refused(409, "That still is already the shot's still.");
  if (!entry?.restoreStill || !run.output || !run.sha256) return refused(409, entry?.restoreRefusal ?? "That Run did not finish a still, so there is nothing to put back.");

  /* 1. The bytes are the Run's. */
  let found: LocalArtifactIdentity;
  try {
    found = await identifyLocalArtifact(run.output);
  } catch {
    return refused(422, `The file this Run wrote (${run.output.filename}) cannot be read now, so its bytes cannot be checked. Nothing was changed.`);
  }
  if (found.sha256 !== run.sha256 || (run.byteLength !== null && found.byteLength !== run.byteLength)) {
    return refused(422, `The file on disk is not the still this Run recorded: SHA-256 ${short(run.sha256)}… was recorded, ${short(found.sha256)}… is on disk${run.byteLength !== null && found.byteLength !== run.byteLength ? ` (${run.byteLength} bytes recorded, ${found.byteLength} on disk)` : ""}. Nothing was changed.`);
  }

  /* 3. Not while this shot renders; 2. the store's own adoption keeps the clip it clears. */
  try {
    const adoption = await withShotSourceMutationMaintenance(projectId, shotId, "Put back an earlier still", () =>
      commitShotKeyframeAdoption(projectId, shotId, run.output!, undefined, { runId: run.runId }));
    if (adoption.outcome === "missing" || !adoption.shot) return refused(404, "Shot not found.");
    if (adoption.outcome === "busy") return refused(409, STILL_RESTORE_BUSY);
    return { outcome: "restored", shot: adoption.shot, runId: run.runId, sha256: run.sha256 };
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) return refused(409, STILL_RESTORE_BUSY);
    throw error;
  }
}
