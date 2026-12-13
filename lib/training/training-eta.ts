/**
 * WHEN A TRAINING RUN WILL BE DONE, AND THE SUM BEHIND IT (Training Studio
 * B21, issue #181). Client-safe and pure. Always an ESTIMATE, and always
 * shown with its arithmetic and its basis.
 *
 *   steps     remaining steps x seconds a step: this run's own mean over its
 *             last 100 steps once it has 20 (saves and previews left out,
 *             lib/training/training-live.ts stepDurations), plus or minus two
 *             standard errors of that mean; before that, G0's rate for the
 *             set's buckets, mixed by the set's items (each item is drawn
 *             once an epoch at batch size 1: ai-toolkit concatenates the
 *             datasets into one, toolkit/data_loader.py 709) and spanning the
 *             slowest and fastest bucket present;
 *   previews  the points still to draw x cells x seconds a still: this run's
 *             median still once it has one, else the spec's arithmetic
 *             (125-149 s, unmeasured);
 *   saves     the saves still to come x G0's save time for the bucket;
 *   load      before the first step: G0's load and first-step warm-up, less
 *             the time already spent loading.
 *
 * G0 ran with the studio DOWN; with it up the rate is unmeasured, and the
 * words say so. Nothing here reads a clock but the `nowMs` it is handed.
 */

import { G0_RATES, bucketForFrames, previewStillSeconds, type TrainingBucket } from "@/lib/training/training-rates";
import { previewSteps, type PreviewPlan } from "@/lib/training/training-preview-plan";
import type { TrainingRecipe } from "@/lib/training/training-recipes";

/** The spec's re-plan point: the first 20 steps of a launch replace G0 with the run's own rate. */
export const ETA_OWN_RATE_AFTER = 20;
export const ETA_WINDOW = 100;

export type EtaBasis = "g0" | "this-run" | "arithmetic";

export interface EtaInput {
  readonly recipe: Pick<TrainingRecipe, "steps" | "checkpointEvery" | "clipFrames" | "stillFrames">;
  /** The train items by kind: a clip trains at the recipe's clip frames, a still or frame at 1. */
  readonly mix: { readonly stills: number; readonly clips: number };
  readonly plan: PreviewPlan | null;
  /** The bar's count now (0 before the first step), and the count this launch started at. */
  readonly step: number;
  readonly launchStartStep: number;
  /** True until the trainer's first training step: the load's remainder is added. */
  readonly beforeFirstStep: boolean;
  /** Seconds since this launch's trainer was spawned, or null (queued). */
  readonly sinceSpawnS: number | null;
  /** This launch's step durations, pauses excluded, oldest first. */
  readonly stepDurations: readonly number[];
  /** This run's median preview still, or null. */
  readonly medianStillS: number | null;
  /** Preview steps already drawn and checkpoints already saved. */
  readonly sampled: ReadonlySet<number>;
  readonly saved: ReadonlySet<number>;
  /** Stills already drawn at the point in progress (its step is in `sampled` once done). */
  readonly inProgress: { readonly step: number; readonly drawn: number } | null;
  readonly nowMs: number;
  /** Where the clock stops: a step, and whether that step's previews count. Default: the end, with its previews. */
  readonly target?: { readonly step: number; readonly includePreviews: boolean };
}

export interface EtaPart {
  readonly lowS: number;
  readonly pointS: number;
  readonly highS: number;
  readonly words: string;
}

export interface TrainingEstimate {
  readonly label: "estimate";
  readonly basis: EtaBasis;
  readonly pointS: number;
  readonly lowS: number;
  readonly highS: number;
  readonly finishAt: string;
  readonly lowAt: string;
  readonly highAt: string;
  /** "588 steps × 39.8 s + 6 previews × 9.4 m + 6 saves × 3.3 s" */
  readonly arithmetic: string;
  /** "this run: the mean of its last 100 steps (saves and previews left out); G0 until step 20" */
  readonly basisWords: string;
  readonly parts: { readonly steps: EtaPart; readonly previews: EtaPart; readonly saves: EtaPart; readonly load: EtaPart };
  readonly target: { readonly step: number; readonly includePreviews: boolean };
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sd(values: readonly number[], m: number): number {
  if (values.length < 2) return 0;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1));
}

function fmtS(seconds: number): string {
  return seconds >= 100 ? seconds.toFixed(0) : seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2);
}

function fmtDuration(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} s`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${minutes.toFixed(1)} m`;
  const h = Math.floor(minutes / 60);
  return `${h} h ${Math.round(minutes - h * 60)} m`;
}

/** The buckets a set trains at, with how many items each. */
function buckets(input: EtaInput): { readonly bucket: TrainingBucket; readonly items: number }[] {
  const out: { bucket: TrainingBucket; items: number }[] = [];
  if (input.mix.stills > 0) out.push({ bucket: bucketForFrames(input.recipe.stillFrames), items: input.mix.stills });
  if (input.mix.clips > 0 && input.recipe.clipFrames) out.push({ bucket: bucketForFrames(input.recipe.clipFrames), items: input.mix.clips });
  if (!out.length) out.push({ bucket: bucketForFrames(input.recipe.stillFrames), items: 1 });
  return out;
}

/** Steps still to train before the clock stops: a checkpoint N is saved in the iteration the bar shows N, after its step. */
function stepsTo(input: EtaInput, target: number): number {
  if (target >= input.recipe.steps) return Math.max(0, input.recipe.steps - input.step);
  if (input.saved.has(target)) return 0;
  return Math.max(0, target - input.step + 1);
}

/**
 * The checkpoint a "Stop after N" stops at: the next save still to land. ai-toolkit (ecee894) sets step_num to the
 * iteration's step, trains it, saves and samples at that step, and only then moves the bar on (BaseSDTrainProcess.py
 * 2538, 2549-2553, 2711-2727, 2793), so while the bar shows a multiple N of the save interval, checkpoint N is still
 * to come in that same iteration (the supervisor's checkpoint stop waits for it). It has landed once its optimizer
 * is saved (`saved`), and a launch never saves its own first step (a resume starts at its checkpoint, a fresh run at
 * 0), so then the next is the following multiple.
 */
export function nextCheckpoint(
  step: number,
  recipe: Pick<TrainingRecipe, "steps" | "checkpointEvery">,
  landed: { readonly saved: ReadonlySet<number>; readonly launchStartStep: number },
): number {
  const every = recipe.checkpointEvery;
  const pending = step > 0 && step % every === 0 && step > landed.launchStartStep && !landed.saved.has(step);
  const next = pending ? step : (Math.floor(step / every) + 1) * every;
  return next >= recipe.steps ? recipe.steps : next;
}

export function trainingEstimate(input: EtaInput): TrainingEstimate {
  const target = input.target ?? { step: input.recipe.steps, includePreviews: true };
  const present = buckets(input);
  const largest = present.map((entry) => G0_RATES[entry.bucket]).sort((a, b) => b.frames - a.frames)[0];

  // Steps.
  const remaining = stepsTo(input, target.step);
  const window = input.stepDurations.slice(-ETA_WINDOW);
  let basis: EtaBasis;
  let stepPart: EtaPart;
  let basisWords: string;
  if (input.stepDurations.length >= ETA_OWN_RATE_AFTER) {
    const m = mean(window);
    const se = sd(window, m) / Math.sqrt(window.length);
    basis = "this-run";
    stepPart = { pointS: m * remaining, lowS: Math.max(0, m - 2 * se) * remaining, highS: (m + 2 * se) * remaining, words: `${remaining} steps × ${fmtS(m)} s` };
    basisWords = `this run: the mean of its last ${window.length} steps (saves and previews left out), ± 2 standard errors; G0 until step ${ETA_OWN_RATE_AFTER}`;
  } else {
    const items = present.reduce((sum, entry) => sum + entry.items, 0);
    const rates = present.map((entry) => G0_RATES[entry.bucket].sPerStep);
    const mixed = present.reduce((sum, entry) => sum + G0_RATES[entry.bucket].sPerStep * entry.items, 0) / items;
    basis = present.length > 1 ? "arithmetic" : "g0";
    stepPart = { pointS: mixed * remaining, lowS: Math.min(...rates) * remaining, highS: Math.max(...rates) * remaining, words: `${remaining} steps × ${fmtS(mixed)} s` };
    basisWords = present.length > 1
      ? `G0's rates mixed by the set's items (${present.map((entry) => `${entry.items} at ${entry.bucket} ${G0_RATES[entry.bucket].sPerStep} s`).join(", ")}; each item is drawn once an epoch: ai-toolkit concatenates the datasets, data_loader.py 709), spanning the fastest and slowest; the studio up is unmeasured; this run's own rate after ${ETA_OWN_RATE_AFTER} steps`
      : `G0 at ${present[0].bucket}: ${G0_RATES[present[0].bucket].sPerStep} s a step (30 steps, the studio down); this run's own rate after ${ETA_OWN_RATE_AFTER} steps`;
  }

  // Previews: the points after now up to the target, less the stills already drawn at a point in progress.
  const points = previewSteps(input.plan, input.recipe, input.launchStartStep)
    .filter((step) => !input.sampled.has(step))
    .filter((step) => step >= input.step || (input.inProgress?.step === step))
    .filter((step) => (target.includePreviews ? step <= target.step : step < target.step));
  const measured = input.medianStillS !== null && input.medianStillS > 0;
  const arithmetic = previewStillSeconds();
  const cells = input.plan?.cells.length ?? 0;
  const stillLow = measured ? input.medianStillS! : arithmetic.low;
  const stillHigh = measured ? input.medianStillS! : arithmetic.high;
  const stillsLeft = points.reduce((sum, step) => sum + cells - (input.inProgress?.step === step ? Math.min(cells, input.inProgress.drawn) : 0), 0);
  const previewPart: EtaPart = {
    lowS: stillsLeft * stillLow,
    highS: stillsLeft * stillHigh,
    pointS: stillsLeft * (stillLow + stillHigh) / 2,
    words: points.length ? `${points.length} preview point${points.length === 1 ? "" : "s"} × ${fmtDuration(cells * (stillLow + stillHigh) / 2)} (${measured ? "this run's median still" : "scaled estimate, not yet timed in this run"})` : "",
  };

  // Saves: every checkpoint from now to the target, and the final one when the target is the end.
  let saves = 0;
  for (let step = input.recipe.checkpointEvery; step < input.recipe.steps; step += input.recipe.checkpointEvery) {
    if (step >= input.step && step <= target.step && !input.saved.has(step) && step > input.launchStartStep) saves += 1;
  }
  if (target.step >= input.recipe.steps) saves += 1;
  const saveS = largest.saveS;
  const savePart: EtaPart = { lowS: saves * saveS, pointS: saves * saveS, highS: saves * saveS, words: saves ? `${saves} save${saves === 1 ? "" : "s"} × ${fmtS(saveS)} s` : "" };

  // Load: before the first step, what is left of G0's load and first-step warm-up.
  let loadPart: EtaPart = { lowS: 0, pointS: 0, highS: 0, words: "" };
  if (input.beforeFirstStep) {
    const warm = Math.max(0, largest.firstStepS - largest.sPerStep);
    const left = Math.max(0, largest.loadS - (input.sinceSpawnS ?? 0)) + warm;
    loadPart = { lowS: left, pointS: left, highS: left, words: `load and first step ≈ ${fmtDuration(left)} (G0 ${largest.bucket})` };
  }

  const parts = { steps: stepPart, previews: previewPart, saves: savePart, load: loadPart };
  const pointS = stepPart.pointS + previewPart.pointS + savePart.pointS + loadPart.pointS;
  const lowS = stepPart.lowS + previewPart.lowS + savePart.lowS + loadPart.lowS;
  const highS = stepPart.highS + previewPart.highS + savePart.highS + loadPart.highS;
  const at = (seconds: number) => new Date(input.nowMs + seconds * 1000).toISOString();
  return Object.freeze({
    label: "estimate" as const,
    basis,
    pointS,
    lowS,
    highS,
    finishAt: at(pointS),
    lowAt: at(lowS),
    highAt: at(highS),
    arithmetic: [stepPart.words, previewPart.words, savePart.words, loadPart.words].filter(Boolean).join(" + "),
    basisWords,
    parts: Object.freeze(parts),
    target: Object.freeze({ ...target }),
  });
}
