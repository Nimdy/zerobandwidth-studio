import { adapterLoraName } from "@/lib/adapters/adapter-registry";
import type { LabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import type { LabVerdictRecord } from "@/lib/lab/lab-verdicts";
import type { TrainingEvaluation, TrainingEvaluationTake } from "@/lib/training/training-evaluation";

/**
 * THE JUDGE STEP'S PLAN, IN PLAIN WORDS (owner 2026-11-13, on the Judge step: "a new user will still be like [what] am I
 * doing.. but I did one at 1 and now I am doing one at .75"). Client-safe and pure.
 *
 * Judging a checkpoint is three things, and the page now shows them as three things: make the same test scene at the
 * same seed with the LoRA off and at two strengths; compare two of them side by side and say which is better; choose the
 * winner in Use. This module turns one checkpoint's evaluation (lib/training/training-evaluation.ts, every take already
 * checked against its receipt on the server) and the tagged Lab Runs on their way into that ladder, those comparisons
 * and that progress. It scores nothing: a take is "made" when its receipt matches, a comparison is "judged" when the
 * artist saved a verdict in Compare.
 *
 * A take made here is the request Text → Video's Render sends for the same prepared recipe
 * (tests/training-judge-request.test.mjs holds the two equal), with curation tags so the page can find it while it renders.
 */

export interface JudgeStrength {
  readonly strength: number;
  readonly name: string;
  readonly why: string;
  /** Not needed for a verdict; made only when the others call for it. */
  readonly optional: boolean;
}

export const JUDGE_STRENGTHS: readonly JudgeStrength[] = Object.freeze([
  { strength: 0, name: "LoRA off", optional: false, why: "The same words and seed with the LoRA at 0: what the model draws without it. The others are measured against this one." },
  { strength: 0.5, name: "Light", optional: true, why: "Optional. Make it only if 0.75 still looks overcooked." },
  { strength: 0.75, name: "Medium", optional: false, why: "A lighter pull: it can keep the likeness with less of the training set's clothes and backdrop, or lose the likeness altogether. Only the take tells." },
  { strength: 1, name: "Full", optional: false, why: "Everything this save point learned, including what you did not mean it to." },
].map((entry) => Object.freeze(entry)));

/** The questions worth a verdict, weaker take first (it is A in Compare). */
export const JUDGE_COMPARISONS = Object.freeze([
  Object.freeze({ id: "off-full", strengths: [0, 1] as const, question: (who: string) => `Does it look like ${who}? Full should be clearly ${who}; LoRA off shows what the words alone draw.` }),
  Object.freeze({ id: "medium-full", strengths: [0.75, 1] as const, question: (who: string) => `Which strength? Pick Medium if it keeps ${who} with less of the training set's clothes and backdrop.` }),
]);

/** Lab Run states that are still on their way. */
export const JUDGE_ACTIVE_STATES: ReadonlySet<string> = new Set(["admitting", "queued", "claimed", "running"]);

/** A Lab Run as the tagged listing reads it (GET /api/lab/runs?q=tag:…). */
export interface JudgeRow {
  readonly runId: string;
  readonly status: string;
  readonly lastError: string | null;
  readonly tags: readonly string[];
  readonly createdAt: string;
}

export type JudgeSlotState = "made" | "rendering" | "failed" | "unmatched" | "missing";

export interface JudgeSlot extends JudgeStrength {
  /** The newest take of this strength whose receipt matches the checkpoint, words and seed. */
  readonly take: TrainingEvaluationTake | null;
  /** Older matching takes of this strength. */
  readonly earlier: number;
  /** The newest Lab Run this page queued for this slot. */
  readonly row: JudgeRow | null;
  readonly state: JudgeSlotState;
}

const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const hex = (value: string, length: number) => value.replace(/[^A-Za-z0-9]/g, "").slice(0, length);

/** Every take this page makes for one training run carries this tag. */
export function judgeRunTag(trainingRunId: string): string {
  return `judge-${hex(trainingRunId, 12)}`;
}

/** One slot: the checkpoint, the test scene and the strength. */
export function judgeSlotTag(checkpointSha: string, cellIndex: number, strength: number): string {
  return `judge-${hex(checkpointSha, 12)}-c${cellIndex}-s${Math.round(strength * 100)}`;
}

export function judgeTakeTags(trainingRunId: string, checkpointSha: string, cellIndex: number, strength: number): readonly string[] {
  return Object.freeze(["judge", judgeRunTag(trainingRunId), judgeSlotTag(checkpointSha, cellIndex, strength)]);
}

/** The take browser's query for this training run's Judge takes (lib/lab/lab-take-query.ts). */
export function judgeTakeQuery(trainingRunId: string): string {
  return `tag:${judgeRunTag(trainingRunId)}`;
}

type Cell = TrainingEvaluation["cells"][number];
type Prepared = NonNullable<Cell["prepare"]>;

/** The prepared recipe at one strength, as Text → Video's adapter handoff (its validator is checkLabAdapterHandoff). */
export function judgeHandoff(prepare: Prepared, checkpointSha: string, strength: number): LabAdapterHandoff {
  const { sourceRunId: _sourceRunId, ...recipe } = prepare;
  return {
    adapterSha256: checkpointSha,
    adapterStrength: strength,
    recipe: { ...recipe, slotValues: { ...recipe.slotValues, adapter: adapterLoraName(checkpointSha), adapterStrength: strength } },
  };
}

/** What Text → Video's Render posts for that handoff, once its validator has accepted it. */
export function judgeTakeRequest(handoff: LabAdapterHandoff) {
  const recipe = handoff.recipe;
  if (!recipe) throw new Error("A Judge take needs a prepared recipe.");
  return {
    mode: "t2v" as const,
    packageId: recipe.packageId,
    expectedRevision: recipe.expectedRevision,
    prompt: recipe.prompt,
    negativePrompt: recipe.negativePrompt,
    inputs: [] as string[],
    slotValues: recipe.slotValues,
    seeds: [recipe.seed],
  };
}

const newestFirst = <T extends { readonly createdAt: string }>(rows: readonly T[]) => [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** A strength someone made outside the ladder (in Text → Video, or by hand): shown, never required. */
function madeElsewhere(strength: number): JudgeStrength {
  return { strength, name: `Strength ${strength}`, optional: true, why: "A strength made outside this ladder. It is not one of the suggested comparisons; tick it under Compare any two." };
}

/** One checkpoint's ladder for one test scene: a slot per strength, with its take, or the Run on its way; a matching take at any other strength gets its own slot, in order. */
export function judgeLadder(cell: Cell, checkpointSha: string, rows: readonly JudgeRow[]): readonly JudgeSlot[] {
  const takes = newestFirst(cell.takes);
  const tagged = newestFirst(rows);
  const extra = [...new Set(takes.map((take) => take.strength))].filter((strength) => !JUDGE_STRENGTHS.some((entry) => same(entry.strength, strength))).map(madeElsewhere);
  const ladder = [...JUDGE_STRENGTHS, ...extra].sort((a, b) => a.strength - b.strength);
  return Object.freeze(ladder.map((entry) => {
    const matching = takes.filter((take) => same(take.strength, entry.strength));
    const take = matching[0] ?? null;
    const tag = judgeSlotTag(checkpointSha, cell.index, entry.strength);
    const row = tagged.find((candidate) => candidate.tags.includes(tag)) ?? null;
    const state: JudgeSlotState = row && JUDGE_ACTIVE_STATES.has(row.status) ? "rendering"
      : take ? "made"
        : row && row.status === "succeeded" ? "unmatched"
          : row ? "failed" : "missing";
    return Object.freeze({ ...entry, take, earlier: Math.max(0, matching.length - 1), row, state });
  }));
}

export interface JudgePair {
  readonly id: string;
  readonly question: string;
  readonly a: JudgeSlot;
  readonly b: JudgeSlot;
  /** Both takes exist. */
  readonly ready: boolean;
  /** The artist's newest verdict on exactly these two takes, in strength names. */
  readonly verdict: string | null;
  readonly bothBad: boolean;
}

function verdictWords(verdict: LabVerdictRecord, a: JudgeSlot, b: JudgeSlot): string {
  const nameOf = (runId: string) => (runId === a.take?.runId ? a.name : b.name);
  if (verdict.verdict === "a-better") return `${nameOf(verdict.runA)} better`;
  if (verdict.verdict === "b-better") return `${nameOf(verdict.runB)} better`;
  if (verdict.verdict === "same") return "about the same";
  return "both bad";
}

export function judgePairs(slots: readonly JudgeSlot[], judgments: readonly LabVerdictRecord[], who: string): readonly JudgePair[] {
  return Object.freeze(JUDGE_COMPARISONS.flatMap((comparison) => {
    const a = slots.find((slot) => same(slot.strength, comparison.strengths[0]));
    const b = slots.find((slot) => same(slot.strength, comparison.strengths[1]));
    if (!a || !b) return [];
    const ids = a.take && b.take ? [a.take.runId, b.take.runId].sort().join(":") : null;
    const verdict = ids ? newestFirst(judgments).find((entry) => [entry.runA, entry.runB].sort().join(":") === ids) ?? null : null;
    return [Object.freeze({
      id: comparison.id, question: comparison.question(who), a, b, ready: Boolean(a.take && b.take),
      verdict: verdict ? verdictWords(verdict, a, b) : null, bothBad: verdict?.verdict === "both-bad",
    })];
  }));
}

/** One take in Judge's own Compare: its Run, its strength and the name the page gives that strength. */
export interface JudgeCompareSide {
  readonly runId: string;
  readonly strength: number;
  readonly name: string;
}

/**
 * Two takes for Judge's Compare, weaker first (A, as the suggested comparisons put it), each named by its strength
 * ("LoRA off", "Full", or "Strength 0.6" for one made elsewhere); two at the same strength are told apart by their Run.
 */
export function judgeCompareSides(
  first: { readonly runId: string; readonly strength: number },
  second: { readonly runId: string; readonly strength: number },
): readonly [JudgeCompareSide, JudgeCompareSide] {
  const [a, b] = second.strength < first.strength ? [second, first] : [first, second];
  const clash = same(a.strength, b.strength);
  const side = (take: { readonly runId: string; readonly strength: number }): JudgeCompareSide => {
    const name = JUDGE_STRENGTHS.find((entry) => same(entry.strength, take.strength))?.name ?? `Strength ${take.strength}`;
    return Object.freeze({ runId: take.runId, strength: take.strength, name: clash ? `${name} · ${take.runId.slice(0, 8)}` : name });
  };
  return Object.freeze([side(a), side(b)] as const);
}

export interface JudgeProgress {
  readonly made: number;
  readonly needed: number;
  readonly rendering: number;
  readonly judged: number;
  readonly comparisons: number;
}

export function judgeProgress(slots: readonly JudgeSlot[], pairs: readonly JudgePair[]): JudgeProgress {
  const needed = slots.filter((slot) => !slot.optional);
  return Object.freeze({
    made: needed.filter((slot) => slot.take).length,
    needed: needed.length,
    rendering: slots.filter((slot) => slot.state === "rendering").length,
    judged: pairs.filter((pair) => pair.verdict).length,
    comparisons: pairs.length,
  });
}
