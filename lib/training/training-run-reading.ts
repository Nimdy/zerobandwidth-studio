import { fmtDuration } from "@/lib/training/training-studio-status";

/**
 * READING A RUN, IN PLAIN WORDS (owner 2026-11-13, looking at a finished run whose late previews looked wrong: "is
 * that normal ... lets give better educational data too so people can learn what is happening and why these
 * metrics matter if anything"). Client-safe and pure: this run's own numbers turned into one line each of what
 * was measured and why it matters, for the Run stop's "Reading this run" card. The guide
 * (components/rnd/lab/train/run-guide.tsx) explains each section at length.
 *
 * Every row says what the number CAN tell you and what it cannot. None of them says whether the LoRA looks like
 * the subject: only the pictures can, and the strip and the Judge step are where that is decided. The tones are
 * about the machine, never the likeness: "bad" is a broken number (a NaN loss, a checkpoint whose keys differ from
 * the reference, memory under the watchdog's floor), "watch" is a number worth a second look, "good" is a number
 * that is fine, "info" is a fact with no verdict.
 */

export type RunGuideSection = "strip" | "previews" | "loss" | "rate" | "memory" | "checkpoints" | "speed" | "next";
export type RunReadingTone = "good" | "watch" | "bad" | "info";

export interface RunReadingRow {
  readonly id: RunGuideSection;
  readonly label: string;
  /** What this run measured, in its own numbers. */
  readonly fact: string;
  /** Why it matters, and what it cannot tell you. */
  readonly meaning: string;
  readonly tone: RunReadingTone;
}

export interface RunReadingInput {
  /** The subject as the object of a sentence: "her", "him", "them", "it". */
  readonly who: string;
  /** Every logged step in order: its step number and the loss ai-toolkit printed (null when the line carried none). */
  readonly series: readonly { readonly step: number; readonly loss: number | null; readonly dt: number | null }[];
  /** Preview cells at every save point, and how many were drawn. */
  readonly previews: { readonly cells: number; readonly points: number; readonly drawn: number };
  /** The checkpoints the recipe saves (the save points and the final one), and those the run has. */
  readonly checkpoints: { readonly planned: number; readonly saved: readonly { readonly sha256: string | null; readonly keysMatchReference: boolean | null; readonly complete: boolean }[] };
  /** The least free memory the run recorded, the pool's size and the watchdog's floor, in GiB (null: not measured). */
  readonly memory: { readonly leastFreeGiB: number | null; readonly totalGiB: number | null; readonly floorGiB: number };
  /** Wall time from the first start to the end; null while it runs. */
  readonly wallSeconds: number | null;
  /** The run has ended (finished, stopped or failed). */
  readonly settled: boolean;
}

/** Below this many logged losses the trend is not read: a handful of steps says nothing about a flat line. */
export const RUN_READING_MIN_LOSSES = 20;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

const two = (value: number) => value.toFixed(2);

function lossRow(input: RunReadingInput): RunReadingRow {
  const meaning = `How closely the model redraws your training pictures at each step. In LoRA training it usually stays flat and jumpy, because every step sees a different picture under a different amount of noise. It cannot tell you whether it looks like ${input.who}: the pictures can. Worry only if it turns into NaN, or climbs and stays up.`;
  const broken = input.series.find((row) => typeof row.loss === "number" && !Number.isFinite(row.loss));
  if (broken) {
    return { id: "loss", label: "Loss", tone: "bad", meaning, fact: `It turned into NaN at step ${broken.step}: training broke there, and checkpoints after it are not usable.` };
  }
  const losses = input.series.map((row) => row.loss).filter((value): value is number => typeof value === "number");
  if (losses.length < RUN_READING_MIN_LOSSES) {
    return { id: "loss", label: "Loss", tone: "info", meaning, fact: losses.length ? `${losses.length} step${losses.length === 1 ? "" : "s"} logged so far: too few to read a trend.` : "No loss logged yet." };
  }
  const fifth = Math.max(1, Math.floor(losses.length / 5));
  const first = median(losses.slice(0, fifth));
  const last = median(losses.slice(-fifth));
  const band = `most steps between ${two(quantile(losses, 0.1))} and ${two(quantile(losses, 0.9))}`;
  if (last > first * 1.5) {
    return { id: "loss", label: "Loss", tone: "watch", meaning, fact: `It climbed: about ${two(first)} at the start, ${two(last)} at the end (${band}). Look closely at the late save points.` };
  }
  if (last < first / 1.5) {
    return { id: "loss", label: "Loss", tone: "good", meaning, fact: `It fell: about ${two(first)} at the start, ${two(last)} at the end (${band}).` };
  }
  return { id: "loss", label: "Loss", tone: "good", meaning, fact: `Flat and jumpy around ${two(median(losses))}, ${band}: normal for a LoRA.` };
}

function memoryRow(input: RunReadingInput): RunReadingRow {
  const { leastFreeGiB: least, totalGiB: total, floorGiB: floor } = input.memory;
  const meaning = `On the Spark the GPU and the system share one ${total !== null ? `${Math.round(total)} GiB ` : ""}memory pool. If it runs out, ComfyUI and this app can go down with the trainer, so a watchdog stops the trainer when free memory falls under ${floor} GiB.`;
  if (least === null) return { id: "memory", label: "Memory", tone: "info", meaning, fact: "Not measured for this run." };
  const margin = least - floor;
  const lowest = `${input.settled ? "The least free memory was" : "The least free memory so far is"} ${Math.round(least)} GiB`;
  if (margin <= 0) return { id: "memory", label: "Memory", tone: "bad", meaning, fact: `${lowest}: under the ${floor} GiB floor.` };
  if (margin < floor * 2) return { id: "memory", label: "Memory", tone: "watch", meaning, fact: `${lowest}, only ${Math.round(margin)} GiB above the floor. Close other GPU work before the next run.` };
  return { id: "memory", label: "Memory", tone: "good", meaning, fact: `${lowest}, ${Math.round(margin)} GiB above the ${floor} GiB floor: plenty of room.` };
}

function checkpointsRow(input: RunReadingInput): RunReadingRow {
  const { planned, saved } = input.checkpoints;
  const meaning = "Each save point is its own LoRA, kept whole. Each one is hashed and its weights checked against the reference, so the one you judge is byte for byte the one you use. The last save is not automatically the best.";
  const kept = saved.filter((entry) => entry.complete);
  const differ = saved.filter((entry) => entry.keysMatchReference === false).length;
  const hashed = kept.filter((entry) => entry.sha256).length;
  const so = input.settled ? "" : " so far";
  if (differ > 0) return { id: "checkpoints", label: "Checkpoints", tone: "bad", meaning, fact: `${differ} checkpoint${differ === 1 ? "'s" : "s'"} weights differ from the reference: do not use ${differ === 1 ? "it" : "them"}.` };
  if (!kept.length) return { id: "checkpoints", label: "Checkpoints", tone: "info", meaning, fact: `None saved${so}: the first lands at the first save point.` };
  const all = hashed === kept.length ? ", each hashed and checked" : `, ${hashed} hashed so far`;
  return { id: "checkpoints", label: "Checkpoints", tone: input.settled && kept.length < planned ? "watch" : "good", meaning, fact: `${kept.length} of ${planned} saved${so}${all}.` };
}

function previewsRow(input: RunReadingInput): RunReadingRow {
  const { cells, points, drawn } = input.previews;
  const planned = cells * points;
  if (planned === 0) {
    return { id: "previews", label: "Previews", tone: "info", fact: "This run draws no previews.", meaning: "Without previews there is no strip to watch: judge its checkpoints as real takes in Judge." };
  }
  return {
    id: "previews",
    label: "Previews",
    tone: input.settled && drawn < planned ? "watch" : "info",
    fact: `${drawn} of ${planned} drawn: ${cells} test scene${cells === 1 ? "" : "s"} at ${points} point${points === 1 ? "" : "s"}.`,
    meaning: "The same scenes with the same seeds at every save point, so what changes along a row is the training, not luck. They are rough on purpose (the trainer's own quick render): judge the real thing in Judge.",
  };
}

function speedRow(input: RunReadingInput): RunReadingRow {
  const steps = input.series.map((row) => row.dt).filter((value): value is number => typeof value === "number" && value > 0);
  const per = steps.length ? `about ${median(steps).toFixed(1)} s a step` : "no step timed yet";
  return {
    id: "speed",
    label: "Speed",
    tone: "info",
    fact: input.wallSeconds !== null ? `${per}; the run took ${fmtDuration(input.wallSeconds)} with its previews.` : `${per}.`,
    meaning: "Time grows with the steps, the picture size, the clip length and the previews. Use it to plan the next run.",
  };
}

/** The Run stop's reading, in the order the card shows it. */
export function trainingRunReading(input: RunReadingInput): readonly RunReadingRow[] {
  return Object.freeze([previewsRow(input), lossRow(input), memoryRow(input), checkpointsRow(input), speedRow(input)].map((row) => Object.freeze(row)));
}
