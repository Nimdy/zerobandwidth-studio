/**
 * THE EMERGENCE STRIP'S COLUMNS (Training Studio §6, issue #181). Client-safe
 * and pure.
 *
 * Rows are the frozen preview plan's cells; the middle columns are the steps
 * ai-toolkit will sample (lib/training/training-preview-plan.ts previewSteps:
 * 0, every save point at the plan's density, and the end). Each column is
 * built from the run's own samples.jsonl rows only: a cell is a preview the
 * trainer drew and the supervisor hashed, or it is empty. Nothing here draws
 * a frame no checkpoint made; between two columns there is a hard cut.
 *
 * A column not yet drawn is HOLLOW from the start (so nothing reflows when a
 * preview lands), labelled with the clock time it is estimated to land at:
 * arithmetic from the run's own estimate, and labelled as one. A column the
 * run will never reach (it stopped, failed or finished short) says so.
 */

import { previewSteps, type PreviewPlan } from "@/lib/training/training-preview-plan";
import type { TrainingEstimate } from "@/lib/training/training-eta";
import type { TrainingActivity, TrainingSampleRow } from "@/lib/training/training-live";

export type StripColumnState = "drawn" | "drawing" | "planned" | "not-drawn";

export interface StripColumn {
  readonly step: number;
  /** The end-of-run column: ai-toolkit's sample(steps) after the final save. */
  readonly final: boolean;
  readonly state: StripColumnState;
  /** The newest recorded preview for each cell of the plan, by the plan's cell order; null where none was drawn. */
  readonly cells: readonly (TrainingSampleRow | null)[];
  readonly drawn: number;
  /** For a planned column: when it is estimated to land (ISO), or null without an estimate. */
  readonly plannedAt: string | null;
  /** For a column that will not be drawn: why, in words. */
  readonly note: string | null;
}

export interface StripInput {
  readonly plan: PreviewPlan | null;
  readonly recipe: { readonly steps: number; readonly checkpointEvery: number };
  readonly samples: readonly TrainingSampleRow[];
  /** Is a trainer attempt live (queued, loading, training, previewing, stopping)? */
  readonly live: boolean;
  /** The step the run has reached (the bar's count), or null before its first step. */
  readonly step: number | null;
  readonly activity: TrainingActivity | null;
  readonly eta: TrainingEstimate | null;
  readonly nowMs: number;
  /** Why a settled run drew no more ("stopped at 500", "failed at 433"), for its undrawn columns. */
  readonly settledNote?: string | null;
}

/** The newest sample for each (step, cell), whatever launch drew it: a resume never draws its checkpoint again. */
export function samplesByStep(samples: readonly TrainingSampleRow[]): ReadonlyMap<number, ReadonlyMap<number, TrainingSampleRow>> {
  const out = new Map<number, Map<number, TrainingSampleRow>>();
  for (const row of samples) {
    if (!Number.isInteger(row.step) || !Number.isInteger(row.index)) continue;
    const byIndex = out.get(row.step) ?? new Map<number, TrainingSampleRow>();
    byIndex.set(row.index, row);
    out.set(row.step, byIndex);
  }
  return out;
}

/**
 * Seconds from now until the run's bar reaches `target`, by the estimate's own
 * rate: its step part per remaining step, and its preview part per remaining
 * preview point. Null without an estimate.
 */
function secondsUntil(target: number, input: StripInput, futurePoints: readonly number[]): number | null {
  const eta = input.eta;
  if (!eta) return null;
  const step = input.step ?? 0;
  const remaining = Math.max(0, input.recipe.steps - step);
  const perStep = remaining > 0 ? eta.parts.steps.pointS / remaining : 0;
  const perPoint = futurePoints.length > 0 ? eta.parts.previews.pointS / futurePoints.length : 0;
  const pointsBefore = futurePoints.filter((point) => point < target).length;
  return Math.max(0, target - step) * perStep + pointsBefore * perPoint + eta.parts.load.pointS;
}

export function stripColumns(input: StripInput): readonly StripColumn[] {
  const plan = input.plan;
  if (!plan || plan.density === "off" || plan.cells.length === 0) return Object.freeze([]);
  const steps = previewSteps(plan, input.recipe, 0);
  const byStep = samplesByStep(input.samples);
  const reached = input.step ?? -1;
  const futurePoints = steps.filter((step) => step >= reached && (byStep.get(step)?.size ?? 0) < plan.cells.length);
  return Object.freeze(steps.map((step, position): StripColumn => {
    const drawnCells = byStep.get(step);
    const cells = plan.cells.map((cell) => drawnCells?.get(cell.index) ?? null);
    const drawn = cells.filter(Boolean).length;
    const final = position === steps.length - 1;
    const drawing = input.live && input.activity?.kind === "previewing" && input.activity.step === step;
    let state: StripColumnState;
    if (drawn === plan.cells.length) state = "drawn";
    else if (drawing) state = "drawing";
    else if (input.live) state = step < reached ? "not-drawn" : "planned";
    else state = "not-drawn";
    let plannedAt: string | null = null;
    let note: string | null = null;
    if (state === "planned") {
      const seconds = secondsUntil(step, input, futurePoints);
      plannedAt = seconds === null ? null : new Date(input.nowMs + seconds * 1000).toISOString();
    } else if (state === "not-drawn") {
      note = drawn > 0
        ? `${drawn} of ${plan.cells.length} drawn; the run went on before the rest`
        : input.live ? "not drawn" : input.settledNote ?? "not drawn";
    }
    return Object.freeze({ step, final, state, cells: Object.freeze(cells), drawn, plannedAt, note });
  }));
}

/** The latest column with at least one preview (the Live column), or -1. */
export function latestDrawnColumn(columns: readonly StripColumn[]): number {
  for (let index = columns.length - 1; index >= 0; index -= 1) if (columns[index].drawn > 0) return index;
  return -1;
}
