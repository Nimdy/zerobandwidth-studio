import "server-only";

import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { compareLabRecipes, type LabRecipeComparison } from "@/lib/lab/lab-compare";
import { labRecipeFromReceipt } from "@/lib/lab/lab-recipe";
import { readLabRun } from "@/lib/lab/lab-store";
import {
  LAB_VERDICT_NOTE_MAX,
  isLabVerdictId,
  type LabVerdictId,
  type LabVerdictRecord,
} from "@/lib/lab/lab-verdicts";

/**
 * COMPARE VERDICTS (`lab_verdicts`): stored once, read against both Runs.
 *
 * The comparison a verdict was given under is computed HERE, from both
 * Generation Receipts (`compareLabRecipes` over `labRecipeFromReceipt`), and
 * never taken from the page: a verdict recorded as "controlled on
 * slot:saveCrf" is one the server saw differ in exactly that.
 */

export class LabVerdictError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = "LabVerdictError";
    this.status = status;
    this.code = code;
  }
}

interface VerdictDbRow {
  verdict_id: string;
  run_a: string;
  run_b: string;
  verdict: LabVerdictId;
  note: string;
  comparison: LabVerdictRecord["comparison"];
  knob: string | null;
  created_at: string;
}

function rowToVerdict(row: VerdictDbRow): LabVerdictRecord {
  return Object.freeze({
    verdictId: row.verdict_id,
    runA: row.run_a,
    runB: row.run_b,
    verdict: row.verdict,
    note: row.note,
    comparison: row.comparison,
    knob: row.knob,
    createdAt: row.created_at,
  });
}

/** The comparison two Lab Runs' receipts describe, as Compare shows it. */
export function labRunComparison(a: string, b: string): LabRecipeComparison {
  const recipe = (runId: string) => labRecipeFromReceipt(readGenerationReceipt(runId), { comfyMemoryPolicy: readLabRun(runId)?.memoryPolicy });
  return compareLabRecipes(recipe(a), recipe(b));
}

export function recordLabVerdict(
  input: { readonly a: unknown; readonly b: unknown; readonly verdict: unknown; readonly note?: unknown },
  dependencies: { readonly now?: () => Date; readonly randomUuid?: () => string } = {},
): { readonly verdict: LabVerdictRecord; readonly comparison: LabRecipeComparison } {
  if (typeof input.a !== "string" || typeof input.b !== "string" || input.a === input.b) {
    throw new LabVerdictError(400, "A verdict compares two different Lab Runs, a and b.");
  }
  if (!isLabVerdictId(input.verdict)) {
    throw new LabVerdictError(400, "verdict must be a-better, b-better, same or both-bad.");
  }
  const note = input.note === undefined || input.note === null ? "" : input.note;
  if (typeof note !== "string" || note.length > LAB_VERDICT_NOTE_MAX) {
    throw new LabVerdictError(400, `note must be text of up to ${LAB_VERDICT_NOTE_MAX} characters.`);
  }
  for (const runId of [input.a, input.b]) {
    const run = readLabRun(runId);
    if (!run) throw new LabVerdictError(404, `No Lab Run ${runId}.`);
    /* A take deleted permanently had its verdicts deleted with it; a new one would write that row back. */
    if (run.purgedAt) throw new LabVerdictError(410, `${runId.slice(0, 8)} was deleted permanently (${run.purgedAt.slice(0, 10)}); no verdict is given on it.`, "deleted");
  }
  const comparison = labRunComparison(input.a, input.b);
  const counted = comparison.differences.filter((difference) => difference.counted);
  const record: LabVerdictRecord = Object.freeze({
    verdictId: (dependencies.randomUuid ?? randomUUID)(),
    runA: input.a,
    runB: input.b,
    verdict: input.verdict,
    note,
    comparison: comparison.verdict,
    knob: comparison.verdict === "controlled" ? counted[0].knob : null,
    createdAt: (dependencies.now ?? (() => new Date()))().toISOString(),
  });
  cockpitDb().prepare(
    `INSERT INTO lab_verdicts (verdict_id, run_a, run_b, verdict, note, comparison, knob, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(record.verdictId, record.runA, record.runB, record.verdict, record.note, record.comparison, record.knob, record.createdAt);
  return { verdict: record, comparison };
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

/** Every verdict that names this Run, as A or as B, newest first. A read. */
export function listLabVerdictsForRun(runId: string): readonly LabVerdictRecord[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT * FROM lab_verdicts WHERE run_a = ? OR run_b = ? ORDER BY created_at DESC LIMIT 200",
    ).all(runId, runId)) ?? [];
    return Object.freeze((rows as VerdictDbRow[]).map(rowToVerdict));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/** The verdicts given on exactly this pair, in either order, newest first. A read. */
export function listLabVerdictsForPair(a: string, b: string): readonly LabVerdictRecord[] {
  return Object.freeze(listLabVerdictsForRun(a).filter((record) =>
    (record.runA === a && record.runB === b) || (record.runA === b && record.runB === a)));
}
