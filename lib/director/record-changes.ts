/**
 * WHAT CHANGED IN THE RECORDS BETWEEN TWO READINGS, in the card's words. Moved out of `conversation-server.ts` (which
 * re-exports it) so the operational reply's settling (`operational-reply-server.ts`) reads the same function without
 * importing the conversation's model path.
 */
import type { DirectorConversationSnapshot } from "./conversation-types";
import { directorInternalPlanningStage } from "@/lib/director/project-conversation-server";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";

/**
 * What changed between two readings, in at most two clauses: a planning version that arrived (a draft or an acceptance),
 * then a planning pass that started or finished. Named in the card's words (`planningStageName`); ids are never shown.
 */
export function directorRecordChanges(before: DirectorConversationSnapshot | undefined | null, after: DirectorConversationSnapshot | undefined | null): string[] {
  const stages = after?.state.planningStages ?? before?.state.planningStages ?? [];
  const named = (kind: string | null, stage: string | null) => {
    const row = stage ? stages.find(entry => entry.stage === stage) : stages.find(entry => entry.kind === kind);
    return row ? planningStageName(row.stage) : stage ? planningStageName(stage) : null;
  };
  const clauses: string[] = [];
  const was = new Map((before?.state.retrieval?.artifacts ?? []).map(row => [row.id, row]));
  for (const row of after?.state.retrieval?.artifacts ?? []) {
    const earlier = was.get(row.id), name = named(row.kind, null);
    if (!name) continue;
    if (row.status === "accepted" && earlier?.status !== "accepted") clauses.push(`${name} version ${row.version} was accepted`);
    else if (!earlier && row.status === "draft") clauses.push(`a draft of ${name} arrived (version ${row.version})`);
  }
  /* The Director's own specialist passes are not project changes, and their stage ids are never shown (critic conflict 15). */
  const planning = (reading: typeof before) => (reading?.state.retrieval?.jobs ?? []).filter(job => job.kind === "planning" && !directorInternalPlanningStage(job.stage));
  const running = new Set(planning(before).map(job => job.runId)), now = new Set(planning(after).map(job => job.runId));
  for (const job of planning(after)) if (!running.has(job.runId)) { const name = named(null, job.stage); if (name) clauses.push(`${name} ${job.status === "queued" ? "was queued" : "started"}`); }
  for (const job of planning(before)) if (!now.has(job.runId)) { const name = named(null, job.stage); if (name) clauses.push(`${name} finished running`); }
  return [...new Set(clauses)].slice(0, 2);
}
