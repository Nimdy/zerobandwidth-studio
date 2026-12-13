/**
 * WHAT THE MACHINE IS DOING, AND WHY (Training Studio NOW card, issue #181).
 * Client-safe and pure.
 *
 * `trainingNow` reads the run's state from its records (the ledger row's
 * status and phase, the supervisor's `activity` from ai-toolkit's own lines,
 * the last events, the stop request, the settled outcome) into ONE state the
 * Studio draws: queued, admitting, refused, loading, caching, previewing,
 * training, saving, stopping, stopped, done, failed or orphaned.
 * `trainingNarration` turns that state into one sentence of what and one of
 * why. Every number it prints is handed to it (G0's table, this run's own
 * rate); a refusal or a failure is shown in the words the Cockpit recorded,
 * never rephrased.
 */

import { G0_RATES, type TrainingBucket } from "@/lib/training/training-rates";
import type { TrainingActivity, TrainingEventRow } from "@/lib/training/training-live";

export type TrainingNowKind =
  | "queued" | "admitting" | "refused" | "loading" | "caching" | "previewing" | "training" | "saving"
  | "stopping" | "stopped" | "done" | "failed-memory" | "failed" | "orphaned";

export interface TrainingNow {
  readonly kind: TrainingNowKind;
  /** The bar's count (the step), where it means something. */
  readonly step: number | null;
  readonly maxSteps: number;
  /** A sub-progress: latents cached k of n, previews drawn k of n. */
  readonly k: number | null;
  readonly n: number | null;
  /** The last loading or caching marker ai-toolkit printed (load-transformer, cache-text, ...). */
  readonly sub: string | null;
  readonly stopMode: "checkpoint" | "now" | null;
  /** The Cockpit's own recorded sentence for a refusal or a failure, verbatim. */
  readonly sentence: string | null;
}

export interface TrainingNowInput {
  /** The Training Run row's status (stopping when a live attempt has a Stop requested). */
  readonly runStatus: "queued" | "running" | "stopping" | "stopped" | "succeeded" | "failed";
  /** The live attempt's ledger status and phase (preflight, guardian, materializing, launching, training), or null when none is live. */
  readonly jobStatus: string | null;
  readonly jobPhase: string | null;
  readonly activity: TrainingActivity | null;
  readonly step: number | null;
  readonly maxSteps: number;
  readonly stopMode: "checkpoint" | "now" | null;
  /** The last settled attempt's outcome and sentence (the runner's words). */
  readonly outcome: string | null;
  readonly outcomeSentence: string | null;
  /** The live launch's events, for the loading and caching sub-step. */
  readonly events: readonly TrainingEventRow[];
}

const LOADING_MARKERS = new Set(["spawned", "load-transformer", "load-text-encoder", "load-vaes", "lora-network", "cache-latents", "cache-text", "te-unload", "preprocess-start", "preprocess-done"]);

export function trainingNow(input: TrainingNowInput): TrainingNow {
  const base = { step: input.step, maxSteps: input.maxSteps, k: null, n: null, sub: null, stopMode: null, sentence: null };
  const live = input.jobStatus !== null && ["admitting", "queued", "claimed", "running"].includes(input.jobStatus);
  if (!live) {
    switch (input.outcome) {
      case "completed": return { ...base, kind: "done" };
      case "stopped-at-checkpoint":
      case "stopped":
      case "stopped-before-start": return { ...base, kind: "stopped", sentence: input.outcomeSentence };
      case "refused": return { ...base, kind: "refused", sentence: input.outcomeSentence };
      case "watchdog-memory": return { ...base, kind: "failed-memory", sentence: input.outcomeSentence };
      case "orphaned": return { ...base, kind: "orphaned", sentence: input.outcomeSentence };
      case null: break;
      default: return { ...base, kind: "failed", sentence: input.outcomeSentence };
    }
    if (input.runStatus === "succeeded") return { ...base, kind: "done" };
    if (input.runStatus === "stopped") return { ...base, kind: "stopped" };
    if (input.runStatus === "failed") return { ...base, kind: "failed" };
    return { ...base, kind: "queued" };
  }
  if (input.runStatus === "stopping" || input.stopMode) return { ...base, kind: "stopping", stopMode: input.stopMode ?? "checkpoint" };
  if (input.jobStatus === "queued" || input.jobStatus === "admitting" || input.jobStatus === "claimed") return { ...base, kind: "queued" };
  if (input.jobPhase && ["preflight", "guardian", "materializing", "launching"].includes(input.jobPhase)) return { ...base, kind: "admitting", sub: input.jobPhase };
  const activity = input.activity;
  const lastMarker = [...input.events].reverse().find((event) => LOADING_MARKERS.has(event.kind))?.kind ?? null;
  if (!activity) return { ...base, kind: "loading", sub: lastMarker };
  switch (activity.kind) {
    case "previewing": return { ...base, kind: "previewing", step: activity.step, k: activity.k, n: activity.n };
    case "saving": return { ...base, kind: "saving", step: activity.step };
    case "caching": return { ...base, kind: "caching", k: activity.k, n: activity.n, sub: lastMarker };
    case "loading": return { ...base, kind: "loading", sub: lastMarker };
    default: return { ...base, kind: "training" };
  }
}

export interface NarrationContext {
  readonly subjectName: string;
  readonly trainItems: number;
  readonly rank: number;
  /** The largest bucket the run trains (G0's figures are quoted for it). */
  readonly bucket: TrainingBucket;
  /** This run's own seconds a step, when it has them. */
  readonly sPerStep: number | null;
  /** The refused attempt was a Resume: the run keeps what it trained, and the ordinary action is Resume, not Start. */
  readonly refusedResume?: boolean;
  /** The run's trainer. G0's figures are ai-toolkit's, so they are quoted for an ai-toolkit run only. */
  readonly backend?: "ai-toolkit" | "ltx-trainer";
}

export interface TrainingNarration {
  readonly title: string;
  readonly what: string;
  readonly why: string;
}

function seconds(value: number): string {
  return value >= 100 ? `${Math.round(value)} s` : `${value.toFixed(1)} s`;
}

export function trainingNarration(now: TrainingNow, context: NarrationContext): TrainingNarration {
  const g0 = G0_RATES[context.bucket];
  const who = context.subjectName.trim() || "the subject";
  /* Lightricks' trainer: its own steps, and no G0 figure, because G0 measured ai-toolkit. */
  const official = context.backend === "ltx-trainer";
  const unmeasured = "Not measured for Lightricks' trainer on the Spark yet; this run's own figures replace this once it has them.";
  if (official) {
    if (now.kind === "loading") return { title: "Loading LTX 2.5", what: "Lightricks' trainer is loading LTX 2.5's dev transformer (BF16) into the pool.", why: `The adapter is trained against the full-precision model. ${unmeasured}` };
    if (now.kind === "caching") return { title: "Preparing the set", what: "Lightricks' own preparation: Gemma reads every caption and the VAE turns every picture into latents, once.", why: "Training then reads them from disk at every step, so the text encoder is not in the pool while it trains." };
    if (now.kind === "saving") return { title: `Saving checkpoint ${now.step ?? ""}`.trim(), what: "Saving the adapter and its resume state.", why: "A save point is where a stop keeps the work and a resume starts from." };
    if (now.kind === "training" && context.sPerStep === null) {
      return {
        title: now.step !== null ? `Training · step ${now.step} of ${now.maxSteps}` : "Training",
        what: `Showing LTX one of ${who}'s ${context.trainItems} train item${context.trainItems === 1 ? "" : "s"} with noise at a random strength; the adapter is nudged where LTX's guess misses.`,
        why: `One small correction a step. ${unmeasured}`,
      };
    }
  }
  switch (now.kind) {
    case "queued":
      return { title: "Waiting for the GPU", what: "The run is in the queue behind the work already on the card.", why: "One heavy job holds the GPU at a time, and a training run holds the whole pool for hours." };
    case "admitting":
      return { title: "Making room", what: "The guardian is emptying the pool: ComfyUI restarts empty and the planner is released.", why: `G0 took ${Math.round(G0_RATES.x1.poolDropGiB)}–${Math.round(G0_RATES.x121.poolDropGiB)} GiB of the pool, so nothing else can stay loaded beside it.` };
    case "refused":
      return context.refusedResume
        ? { title: "Resume refused", what: now.sentence ?? "The resume was refused before anything started.", why: "Nothing started, and the run keeps every checkpoint it saved. The ordinary action is Resume, pressed by you; nothing re-admits it on its own." }
        : { title: "Refused", what: now.sentence ?? "The run was refused before anything started.", why: "Nothing started. Start again is the ordinary Start, pressed by you." };
    case "loading": {
      const sub = now.sub;
      if (sub === "load-text-encoder") return { title: "Loading the text encoder", what: "Loading Gemma, which reads the captions and the preview words once.", why: `It is unloaded after the words are cached, to free its memory for training. G0: ${seconds(g0.phases.textEncoderS)}.` };
      if (sub === "load-vaes") return { title: "Loading the VAE", what: "Loading the video VAE, which turns pictures and clips into latents.", why: `Training works on latents, never on pixels. G0: ${seconds(g0.phases.vaesS)}.` };
      if (sub === "lora-network") return { title: "Attaching the adapter", what: `Attaching the adapter: small low-rank layers (rank ${context.rank}) on the transformer's attention and feed-forward.`, why: "Only these layers train; the base model's own weights never change." };
      return { title: "Loading LTX 2.5", what: "Loading LTX 2.5's dev transformer (INT8 ConvRot) into the pool.", why: `The adapter is trained against the model it will be used with. G0 took ${seconds(g0.loadS)} to load everything.` };
    }
    case "caching": {
      if (now.sub === "cache-text") return { title: "Reading the captions", what: "The text encoder reads every caption once and keeps what it made.", why: "So the text encoder can be unloaded before training starts." };
      if (now.sub === "te-unload") return { title: "Unloading the text encoder", what: "The captions and preview words are cached; the text encoder leaves the pool.", why: "Its memory goes to training." };
      const progress = now.k !== null && now.n !== null ? `: ${now.k} of ${now.n}` : "";
      return { title: "Caching the set", what: `Encoding the set into latents${progress}.`, why: `Each item is encoded once and read from disk at every step after. G0: ${seconds(g0.phases.cacheLatentsS)} for ${g0.phases.cacheLatentsItems} item${g0.phases.cacheLatentsItems === 1 ? "" : "s"} at ${g0.bucket}.` };
    }
    case "previewing": {
      const progress = now.k !== null && now.n !== null ? ` · ${now.k} of ${now.n}` : "";
      if (now.step === 0) return { title: `Preview · step 0${progress}`, what: "Drawing your judging words with the untrained model.", why: "So every later column compares to where it started. A preview is the trainer's own sampler, not a Lab take." };
      return { title: `Preview · checkpoint ${now.step}${progress}`, what: `Drawing checkpoint ${now.step}'s previews: your judging words, the same seeds. Not training during this.`, why: "The same words at every save point make the flipbook. A preview is the trainer's own sampler, not a Lab take, and it is not judged." };
    }
    case "saving":
      return { title: `Saving checkpoint ${now.step ?? ""}`.trim(), what: "Saving the adapter and the optimizer's state.", why: `A save point is where a stop keeps the work and a resume starts from. G0: about ${seconds(g0.saveS)}.` };
    case "training":
      return {
        title: now.step !== null ? `Training · step ${now.step} of ${now.maxSteps}` : "Training",
        what: `Showing LTX one of ${who}'s ${context.trainItems} train item${context.trainItems === 1 ? "" : "s"} with noise at a random strength; the adapter is nudged where LTX's guess misses.`,
        why: context.sPerStep !== null ? `One small correction a step, about ${seconds(context.sPerStep)} each (this run).` : `One small correction a step; G0 took ${seconds(g0.sPerStep)} a step at ${g0.bucket}.`,
      };
    case "stopping":
      return now.stopMode === "now"
        ? { title: "Stopping now", what: "Stopping the trainer now.", why: "ai-toolkit saves nothing on interrupt: the steps since the last checkpoint are lost." }
        : { title: "Stopping at the next checkpoint", what: "Training on to the next checkpoint and its previews, then stopping.", why: "Nothing trained so far is lost; Resume trains on from that checkpoint." };
    case "stopped":
      return { title: "Stopped", what: now.sentence ?? "The run stopped.", why: "Resume reloads the model and trains on from the last checkpoint." };
    case "done":
      return { title: "Finished", what: `Trained every step${now.step !== null ? ` (${now.step})` : ""} and saved the final checkpoint.`, why: "Every checkpoint is kept. The previews are depictions; judge Lab takes." };
    case "failed-memory":
      return { title: "Stopped by the memory watchdog", what: now.sentence ?? "The supervisor's watchdog stopped the trainer.", why: "It kills the trainer before the pool runs out, so the machine keeps running. The last checkpoint is kept." };
    case "orphaned":
      return { title: "No trainer alive", what: now.sentence ?? "The row says running, but no trainer is alive.", why: "Resume starts again from the last checkpoint." };
    default:
      return { title: "Failed", what: now.sentence ?? "The trainer exited without finishing.", why: "The log holds its last lines." };
  }
}
