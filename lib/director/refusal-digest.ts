import "server-only";
/**
 * WHAT A REFUSED COMMAND MAY HAVE WRITTEN OUTSIDE THE PROJECT'S RECORDS SHA (S1 review H1, recheck LOWs, 2026-11-27).
 *
 * When a planning or story owner was called and then threw, the route says "saved nothing" only if the project's
 * `recordsSha` AND this digest are equal before and after the command (`directorRefusedCommandOutcome`). `recordsSha`
 * drives settling and is left as it is; this digest adds the in-scope owners' writes it does not cover:
 *   - the project's planning job ids, in any status (a job taken and failed or cancelled before the reread has left
 *     the active jobs the records sha holds), from the planning stage table the conversation reading already holds;
 *   - the story adoption marker (`directorStoryAdoption`, which an adoption can change alone), from the project read;
 *   - kept presses (deferred runs) written during the turn: before the owner ran there are none by construction, after
 *     it the rows written since then (`planningDeferredRunsWrittenSince`, the one added read, on the refusal path only).
 * Null when anything it needs was not read: the comparison then says the change could not be confirmed.
 */
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import type { DirectorConversationSnapshot } from "./conversation-types";
import type { Project } from "@/lib/projects/types";

export const DIRECTOR_REFUSAL_DIGEST_VERSION = "director-refusal-digest-v1";
export function directorRefusalDigest(input: {
  readonly projectId: string;
  readonly snapshot: DirectorConversationSnapshot | null | undefined;
  readonly project: Pick<Project, "id" | "directorStoryAdoption"> | null | undefined;
  readonly pressesWritten: readonly { readonly stage: string; readonly key: string; readonly status: string; readonly updatedAt: string }[] | null;
}): string | null {
  const { snapshot, project, pressesWritten } = input;
  if (!snapshot || snapshot.state.error || !project || project.id !== input.projectId || !pressesWritten) return null;
  const jobs = [...new Set(snapshot.state.planningStages.flatMap(stage => stage.keys.flatMap(key => key.jobs
    .filter(job => job.projectId === input.projectId).map(job => job.id))))].sort();
  const presses = pressesWritten.map(row => [row.stage, row.key, row.status, row.updatedAt]).sort((a, b) => a.join("\u0000").localeCompare(b.join("\u0000")));
  return planningSha(planningJsonValue({ schema: DIRECTOR_REFUSAL_DIGEST_VERSION, projectId: input.projectId, jobs, adoption: project.directorStoryAdoption ?? null, presses }));
}
