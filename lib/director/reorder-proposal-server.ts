import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import { emitTrace } from "@/lib/trace/runtime";
import { writeLedger } from "@/lib/director/service";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { withProjectTimelineMutationMaintenance } from "@/lib/projects/destructive-admission";
import {
  decideDirectorReorderProposal, issueDirectorReorderProposal, issueShotOrderProposal, readDirectorReorderProposal,
  readDirectorReorderProposals,
} from "@/lib/projects/store";
import type { Project } from "@/lib/projects/types";
import {
  directorProposalShotId, directorProposalTitle,
  type DirectorReorderProposal, type DirectorReorderProposalView, type DirectorReorderRequest, type ShotOrderOp, type ShotOrderOrigin,
} from "./reorder-proposal";

function historyEntries(proposal: DirectorReorderProposal) {
  const versions = proposal.decision ? [{ ...proposal, decision: null }, proposal] : [proposal];
  return versions.map(value => ({
    id: `director-reorder:${value.id}:${value.decision?.kind ?? "proposed"}`,
    phase: value.decision?.kind ?? "proposed",
    value,
    action: { schema: value.version === 2 ? "shot-order-proposal-v2" : "director-reorder-proposal-v1", proposal: value },
  }));
}

/** SQLite is a repairable history projection. The atomic JSON decision owns execution truth. */
export function projectDirectorReorderHistory(proposal: DirectorReorderProposal): void {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const entry of historyEntries(proposal)) {
      const existing = db.prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(entry.id) as { action_json: string } | undefined;
      if (existing?.action_json === JSON.stringify(entry.action)) continue;
      const title = `Shot reorder ${entry.phase}: ${directorProposalTitle(proposal)}`;
      const shotId = directorProposalShotId(proposal);
      writeLedger({
        id: entry.id, kind: "director-reorder-proposal", projectId: proposal.projectId,
        shotId, title, thought: proposal.reason,
        evidence: [
          proposal.version === 1 ? `Producer requested ${proposal.requested.direction} at ${proposal.createdAt}.`
            : `${proposal.origin === "plan" ? "The plan" : proposal.origin === "director" ? "The Director, at the producer's request," : "The producer"} asked for ${proposal.ops.length} change${proposal.ops.length === 1 ? "" : "s"} at ${proposal.createdAt}.`,
          `Source project revision: ${proposal.source.projectRevision}.`,
          entry.value.decision ? `${entry.value.decision.actor} recorded ${entry.phase} at ${entry.value.decision.at}.` : "Awaiting the producer's explicit decision.",
        ],
        recommendation: entry.phase === "proposed" ? "Review the complete cut, timing and scene preview before accepting or refusing." : null,
        action: entry.action, status: entry.phase === "accepted" ? "executed" : entry.phase === "proposed" ? "open" : "dismissed", where: "storyboard",
      });
      const trace = emitTrace({ source: "director", kind: `director.reorder.${entry.phase}`,
        message: title, projectId: proposal.projectId, shotId,
        parentId: proposal.id, meta: { ...entry.action, recordedAt: entry.value.decision?.at ?? proposal.createdAt },
      });
      if (!trace) throw new Error("Director history trace could not be recorded.");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function historySynced(proposal: DirectorReorderProposal): boolean {
  return readExistingDirectorLedger(db => historyEntries(proposal).every(entry => {
    const row = db.prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(entry.id) as { action_json: string } | undefined;
    return row?.action_json === JSON.stringify(entry.action);
  })) ?? false;
}

function projectHistory(proposal: DirectorReorderProposal, projectHistory = projectDirectorReorderHistory): DirectorReorderProposalView {
  try {
    projectHistory(proposal);
    return { proposal, historySyncPending: false };
  } catch {
    // A failed projection must never turn an already-applied reorder into a purported failed action.
    return { proposal, historySyncPending: true };
  }
}

export async function readDirectorReorders(projectId: string): Promise<DirectorReorderProposalView[]> {
  return (await readDirectorReorderProposals(projectId)).map(proposal => ({ proposal, historySyncPending: !historySynced(proposal) }));
}

export async function issueDirectorReorder(projectId: string, requested: DirectorReorderRequest): Promise<DirectorReorderProposalView> {
  return projectHistory(await issueDirectorReorderProposal(projectId, requested));
}

/** A Shot order proposal (P3): the artist's change to the film's built Shots, issued for review; nothing changes yet. */
export async function issueShotOrder(projectId: string, ops: readonly ShotOrderOp[], origin: ShotOrderOrigin): Promise<DirectorReorderProposalView> {
  return projectHistory(await issueShotOrderProposal(projectId, ops, origin));
}

/**
 * THE ARTIST'S DECISION. Only a pending accept edits the film, and it waits only for THIS project's admitted work
 * (`withProjectTimelineMutationMaintenance`, P3): a render of another project, anywhere, no longer refuses it, while a
 * render of one of this project's Shots still does (the fence's scoped ledger check), and the store's in-lock check
 * repeats it on the Shots themselves. Refusal and recorded-decision replay stay available during rendering; the store
 * lock still arbitrates a concurrent decision.
 */
export async function decideDirectorReorder(
  proposalId: string, decision: "accept" | "refuse",
  dependencies: {
    maintain?: typeof withProjectTimelineMutationMaintenance;
    projectHistory?: typeof projectDirectorReorderHistory;
  } = {},
): Promise<DirectorReorderProposalView & { project: Project }> {
  const canonical = await readDirectorReorderProposal(proposalId);
  const commit = () => decideDirectorReorderProposal(canonical.id, decision);
  const result = decision === "accept" && canonical.decision === null
    ? await (dependencies.maintain ?? withProjectTimelineMutationMaintenance)(canonical.projectId, commit)
    : await commit();
  return { ...projectHistory(result.proposal, dependencies.projectHistory), project: result.project };
}
