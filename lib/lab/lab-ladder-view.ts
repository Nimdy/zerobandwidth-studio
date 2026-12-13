import "server-only";

import {
  countLabLadderCellsDone,
  listLabLadderCellRuns,
  listLabLadders,
  readLabLadder,
  type LabLadderCellRunState,
  type LabLadderRow,
} from "@/lib/lab/lab-ladder-store";

/**
 * WHAT THE LADDERS TAB READS: a ladder, and for every cell of its frozen
 * spec the Run each attempt admitted, joined to that Run's ledger state and
 * output. Pure reads through the read-only connection; opening a ladder never
 * starts or resumes its runner.
 */

export interface LabLadderCellView {
  readonly ordinal: number;
  readonly base: number;
  readonly arm: number;
  readonly seed: number;
  /** Every attempt's Run, oldest first; the last one is the cell's current Run. */
  readonly attempts: readonly Pick<LabLadderCellRunState, "attempt" | "runId" | "status" | "lastError">[];
  /** The current attempt's Run, with its output (none once deleted permanently) and its Trash state, or null before the cell is admitted. */
  readonly run: Pick<LabLadderCellRunState, "runId" | "status" | "lastError" | "output" | "startedAt" | "finishedAt" | "trashedAt" | "purgedAt"> | null;
}

export interface LabLadderView {
  readonly ladder: LabLadderRow;
  readonly cells: readonly LabLadderCellView[];
  readonly done: number;
}

export function readLabLadderView(ladderId: string): LabLadderView | null {
  const ladder = readLabLadder(ladderId);
  if (!ladder) return null;
  const admitted = listLabLadderCellRuns(ladderId);
  const cells = ladder.spec.cells.map((cell): LabLadderCellView => {
    const attempts = admitted.filter((entry) => entry.ordinal === cell.ordinal);
    const current = attempts.at(-1) ?? null;
    return Object.freeze({
      ordinal: cell.ordinal,
      base: cell.base,
      arm: cell.arm,
      seed: cell.seed,
      attempts: Object.freeze(attempts.map(({ attempt, runId, status, lastError }) => Object.freeze({ attempt, runId, status, lastError }))),
      run: current
        ? Object.freeze({
          runId: current.runId,
          status: current.status,
          lastError: current.lastError,
          output: current.output,
          startedAt: current.startedAt,
          finishedAt: current.finishedAt,
          trashedAt: current.trashedAt,
          purgedAt: current.purgedAt,
        })
        : null,
    });
  });
  return Object.freeze({
    ladder,
    cells: Object.freeze(cells),
    done: cells.filter((cell) => cell.run?.status === "succeeded").length,
  });
}

/** The ladders, newest first, with how many cells of each have finished. */
export function listLabLadderSummaries(limit = 50): readonly (LabLadderRow & { readonly done: number })[] {
  const done = countLabLadderCellsDone();
  return Object.freeze(listLabLadders(limit).map((ladder) => Object.freeze({ ...ladder, done: done.get(ladder.ladderId) ?? 0 })));
}
