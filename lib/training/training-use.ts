import type { LabVerdictId } from "@/lib/lab/lab-verdicts";
import type { TrainingEvaluation } from "@/lib/training/training-evaluation";
import { judgeCompareSides, type JudgeCompareSide } from "@/lib/training/training-judge";

/**
 * WHICH SAVE POINT DID YOU JUDGE BEST? (Train step 5 · Use; owner, 2026-11-15: "the use tab is confusing ... a new user
 * wouldn't know what to click or what is going on here"). Client-safe and pure.
 *
 * Use listed every save point a run kept, each with its own reason box and Mark available, so the page asked the
 * artist to remember which one they had judged in step 4. This reads that back instead: each save point's own
 * evaluation (the takes Judge counted and the verdicts the artist saved on them) becomes plain lines in the takes'
 * strength names ("Full better than LoRA off"), and the save point to suggest is the one where the artist said the
 * LoRA beat LoRA off and never said both were bad, newest verdict first. It suggests; it never marks. Nothing here
 * scores a likeness: every line is something the artist said.
 */

export interface TrainingUseVerdict {
  readonly kind: LabVerdictId;
  /** The better take; null for "about the same" and "both bad". */
  readonly winner: JudgeCompareSide | null;
  readonly loser: JudgeCompareSide | null;
  /** The pair, weaker first. */
  readonly sides: readonly [JudgeCompareSide, JudgeCompareSide];
  /** What was said, in the takes' names: "Full better than LoRA off". */
  readonly words: string;
  readonly note: string;
  readonly createdAt: string;
}

export interface TrainingUseEvidence {
  readonly sha256: string;
  readonly step: number | null;
  /** Newest first. */
  readonly verdicts: readonly TrainingUseVerdict[];
  /** A take with the LoRA on beat LoRA off. */
  readonly likeness: boolean;
  /** LoRA off beat a take with the LoRA on. */
  readonly offWon: boolean;
  readonly bothBad: boolean;
  /** The strength the verdicts favour: the newest winner between two LoRA-on strengths, else the one that beat LoRA off, else 1. */
  readonly strength: number;
  /** The take to show: the newest winning take with the LoRA on, with its test scene. */
  readonly shown: { readonly runId: string; readonly strength: number; readonly name: string; readonly scene: string } | null;
}

export interface TrainingUseAdvice {
  readonly sha256: string;
  readonly step: number | null;
  readonly strength: number;
  /** A reason in the artist's own verdicts, to start the box with; the artist can change every word. */
  readonly reason: string;
}

/** A save point by its step, as Use and Judge name it. */
export function trainingUseStepName(step: number | null): string {
  return step === null ? "the final save" : `step ${step.toLocaleString("en-US")}`;
}

/**
 * A saved verdict in the takes' strength names ("Full better than LoRA off", "Medium and Full about the same"), when
 * both takes' strengths are known; null otherwise, so the caller keeps the verdict's own label.
 */
export function trainingVerdictWords(
  record: { readonly runA: string; readonly runB: string; readonly verdict: LabVerdictId },
  strengths: ReadonlyMap<string, number>,
): string | null {
  const a = strengths.get(record.runA);
  const b = strengths.get(record.runB);
  if (a === undefined || b === undefined) return null;
  const sides = judgeCompareSides({ runId: record.runA, strength: a }, { runId: record.runB, strength: b });
  const name = (runId: string) => sides.find((side) => side.runId === runId)!.name;
  if (record.verdict === "a-better") return `${name(record.runA)} better than ${name(record.runB)}`;
  if (record.verdict === "b-better") return `${name(record.runB)} better than ${name(record.runA)}`;
  return `${sides[0].name} and ${sides[1].name} ${record.verdict === "same" ? "about the same" : "both bad"}`;
}

/** One save point's evaluation, read as what the artist said about its takes. */
export function trainingUseEvidence(evaluation: TrainingEvaluation): TrainingUseEvidence | null {
  if (!evaluation.checkpoint) return null;
  const takes = new Map(evaluation.cells.flatMap((cell) => cell.takes.map((take) => [take.runId, { runId: take.runId, strength: take.strength, scene: cell.label }] as const)));
  const verdicts = [...evaluation.judgments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((record): TrainingUseVerdict[] => {
      const a = takes.get(record.runA);
      const b = takes.get(record.runB);
      if (!a || !b) return [];
      const sides = judgeCompareSides(a, b);
      const side = (runId: string) => sides.find((entry) => entry.runId === runId)!;
      const winner = record.verdict === "a-better" ? side(record.runA) : record.verdict === "b-better" ? side(record.runB) : null;
      const loser = winner ? sides.find((entry) => entry !== winner)! : null;
      const words = trainingVerdictWords(record, new Map([[a.runId, a.strength], [b.runId, b.strength]]))!;
      return [Object.freeze({ kind: record.verdict, winner, loser, sides, words, note: record.note.trim(), createdAt: record.createdAt })];
    });
  const on = (side: JudgeCompareSide | null) => side !== null && side.strength > 0;
  const off = (side: JudgeCompareSide | null) => side !== null && side.strength === 0;
  const beatOff = verdicts.find((verdict) => on(verdict.winner) && off(verdict.loser)) ?? null;
  const between = verdicts.find((verdict) => on(verdict.winner) && on(verdict.loser)) ?? null;
  const strength = between?.winner?.strength ?? beatOff?.winner?.strength ?? 1;
  const shownVerdict = verdicts.find((verdict) => on(verdict.winner) && verdict.winner!.strength === strength) ?? verdicts.find((verdict) => on(verdict.winner)) ?? null;
  const shownTake = shownVerdict?.winner ? takes.get(shownVerdict.winner.runId) : undefined;
  return Object.freeze({
    sha256: evaluation.checkpoint.sha256,
    step: evaluation.checkpoint.step,
    verdicts: Object.freeze(verdicts),
    likeness: beatOff !== null,
    offWon: verdicts.some((verdict) => off(verdict.winner) && on(verdict.loser)),
    bothBad: verdicts.some((verdict) => verdict.kind === "both-bad"),
    strength,
    shown: shownVerdict?.winner && shownTake ? Object.freeze({ runId: shownTake.runId, strength: shownTake.strength, name: shownVerdict.winner.name, scene: shownTake.scene }) : null,
  });
}

/**
 * The save point to suggest: one where the LoRA beat LoRA off and nothing was called both bad or lost to LoRA off,
 * the newest verdict first, then the later step. None when nothing was judged that way.
 */
export function trainingUseAdvice(evidence: readonly TrainingUseEvidence[]): TrainingUseAdvice | null {
  const newest = (entry: TrainingUseEvidence) => entry.verdicts[0]?.createdAt ?? "";
  const best = evidence
    .filter((entry) => entry.likeness && !entry.bothBad && !entry.offWon)
    .sort((a, b) => newest(b).localeCompare(newest(a)) || (b.step ?? Number.MAX_SAFE_INTEGER) - (a.step ?? Number.MAX_SAFE_INTEGER))[0];
  if (!best) return null;
  const said = best.verdicts.map((verdict) => `${verdict.words}${verdict.note ? ` (“${verdict.note}”)` : ""}`).join("; ");
  return Object.freeze({ sha256: best.sha256, step: best.step, strength: best.strength, reason: `Judged ${trainingUseStepName(best.step)}: ${said}.` });
}

/** The save points Judge made takes of, by the first 12 hex of their SHA-256, from the take tags `judge-<sha12>-c<scene>-s<strength>`. */
export function trainingUseJudgedPrefixes(rows: readonly { readonly tags?: readonly string[] | null }[]): ReadonlySet<string> {
  const found = new Set<string>();
  for (const row of rows) for (const tag of row.tags ?? []) {
    const match = /^judge-([a-f0-9]{12})-c\d+-s\d+$/.exec(tag);
    if (match) found.add(match[1]);
  }
  return found;
}
