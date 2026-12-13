import type { BenchModel, BenchStage } from "@/lib/lab/viz/bench-model";

/**
 * THE DEVELOP SCRIPT: when each part of the hero happens, derived from the
 * Run's flight record (Visualize plan, step 4). Pure and client-safe.
 *
 * The MAKE clock runs in ComfyUI's own compute milliseconds, from
 * `execution_start` to `execution_success`, and every beat boundary IS a span
 * boundary from the flight record:
 *
 *   setup     0 .. the first stage's sampler starts (loaders, the prompt, the image)
 *   stage k   the stage's sampler span, its steps at their recorded times
 *   upsample  stage 1 ends .. stage 2 starts (the latent upsampler, the re-lock)
 *   decode    the last stage ends .. the save starts
 *   save      CreateVideo / SaveVideo .. the prompt's end
 *
 * What is NOT recorded is said, not smoothed over:
 *   - with spans but no step timestamps (a trace-backfilled record: the trace
 *     never stored a step), steps are spaced evenly inside their sampler's
 *     span and the script says `illustrative timing`;
 *   - with no spans at all the durations are schematic and the script says
 *     `no timeline recorded`. Where the receipt brackets the Run's ComfyUI
 *     window, the schematic beats are stretched to fill it, so the MAKE total
 *     is at least a recorded number (`schematic: "receipt window"`); their
 *     division is still drawn, not recorded;
 *   - a stage whose ladder is computed in-graph (the dev lane's
 *     LTXVScheduler) has no σ to show: its noise follows the step count and
 *     `sigmaKnown` is false.
 * The first step's interval starts at the sampler span's start, so it holds
 * the model load too; ComfyUI does not say where the load ends (v2 C2 reads it
 * from ComfyUI's log). That step says so (`includesLoad`).
 *
 * σ AT A MOMENT is never interpolated. A sampler step evaluates the model at
 * the ladder's σ_i and steps the latent to σ_(i+1); nothing in between is a
 * σ the Run held. The state says the step's two ladder values (`sigmaFrom`,
 * `sigmaTo`) and the drawn jitter (`noise`), which is a depiction and may
 * glide between them.
 *
 * HOLDS. MAKE is shown at one compression (compute ms per shown ms), so a
 * beat's screen time follows its compute time, and two of the develop's
 * moments are too short to see: the upsampler's 2x2 split (under a second of
 * compute on the House graph) and the save's fold into the film (three
 * seconds of compute, a quarter of a second shown). `developHolds` names them,
 * with the least SHOWN time each gets; the clock slows only inside them and
 * says `held` while it does. A hold is a depiction of time, and says so.
 */

export type DevelopCategory = "load" | "prepare" | "encode" | "sample" | "upsample" | "decode" | "save" | "other";

export interface FlightSpanLike {
  readonly nodeId: string;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly cached: boolean;
  readonly classType?: string | null;
  readonly title?: string | null;
  readonly steps: readonly { readonly tMs: number; readonly value: number; readonly max: number }[];
}

export interface FlightProjectionLike {
  readonly endMs: number | null;
  readonly spans: readonly FlightSpanLike[];
  readonly stepTimestamps?: "recorded" | "not recorded";
}

export interface DevelopSpan {
  readonly nodeId: string;
  readonly classType: string | null;
  readonly title: string | null;
  readonly startMs: number;
  readonly endMs: number;
  readonly cached: boolean;
  readonly category: DevelopCategory;
}

export type DevelopBeatId = "setup" | "stage" | "upsample" | "decode" | "save";

export interface DevelopBeat {
  readonly id: DevelopBeatId;
  /** 1-based stage for a `stage` beat. */
  readonly stage: number | null;
  readonly label: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface DevelopStep {
  readonly stage: number;
  /** 1-based step within its stage. */
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  /** A literal ladder's σ at the step's start and end; null when the ladder is computed in-graph. */
  readonly sigmaFrom: number | null;
  readonly sigmaTo: number | null;
  /**
   * True for a stage's first step on a recorded timeline: its interval starts
   * with the sampler's span, which holds the model load, and ComfyUI does not
   * report where the load ends.
   */
  readonly includesLoad: boolean;
}

export type DevelopTiming = "recorded" | "illustrative timing" | "no timeline recorded";

export interface DevelopScript {
  /** The MAKE length in ComfyUI compute milliseconds. */
  readonly totalMs: number;
  readonly timing: "recorded" | "no timeline recorded";
  readonly stepTiming: DevelopTiming;
  /**
   * With no timeline: what the schematic beats were fitted to. `receipt
   * window` when the receipt's accepted-to-terminal window sized the total
   * (the total is recorded, the division is drawn), `fixed` when nothing did
   * (every duration is drawn). Null on a recorded timeline.
   */
  readonly schematic: "receipt window" | "fixed" | null;
  readonly spans: readonly DevelopSpan[];
  readonly beats: readonly DevelopBeat[];
  readonly steps: readonly DevelopStep[];
}

export function developCategory(classType: string | null, isStage = false): DevelopCategory {
  if (isStage) return "sample";
  const type = classType ?? "";
  if (/^Save|^CreateVideo/.test(type)) return "save";
  if (type === "LTXVLatentUpsampler") return "upsample";
  if (/Decode|CropGuides/.test(type)) return "decode";
  if (/Loader|^Load|GetVideoComponents|GetImageSize/.test(type)) return "load";
  if (/TextEncode|ImgToVideo|ICLoRAGuide|AddGuide|VAEEncode|SetAudioRefTokens/.test(type)) return "encode";
  if (/Sampler|Guider|Sigmas|Noise|Scheduler|Guidance/.test(type)) return "sample";
  if (/Resize|Preprocess|Primitive|Math|FloatToInt|EmptyLTXV|EmptyLatent|ConcatAV|SeparateAV|Conditioning/.test(type)) return "prepare";
  return "other";
}

/* Schematic durations for a Run with no timeline: they say nothing about the Run and are labelled so. */
const SCHEMATIC = Object.freeze({ setupMs: 4_000, stepMs: 1_000, upsampleMs: 2_000, decodeMs: 3_000, saveMs: 1_500 });

function stageSigmas(stage: BenchStage): readonly number[] | null {
  return stage.ladder.kind === "literal" ? stage.ladder.sigmas : null;
}

function stepsFor(stage: BenchStage, startMs: number, endMs: number, recorded: readonly { tMs: number; value: number; max: number }[] | null, spanTimed: boolean): { steps: DevelopStep[]; recorded: boolean } {
  const sigmas = stageSigmas(stage);
  const count = stage.steps ?? (recorded && recorded.length > 0 ? recorded[recorded.length - 1].max : 0);
  if (!count || count < 1) return { steps: [], recorded: false };
  const ends: number[] = [];
  let usable = false;
  if (recorded && recorded.length > 0) {
    /* The last report of each step value 1..count, in order; anything else means the record is not whole. */
    const byValue = new Map<number, number>();
    for (const step of recorded) if (step.value >= 1 && step.value <= count) byValue.set(step.value, step.tMs);
    usable = byValue.size === count && [...Array(count).keys()].every((index) => byValue.has(index + 1));
    if (usable) for (let index = 1; index <= count; index += 1) ends.push(Math.min(endMs, Math.max(startMs, byValue.get(index)!)));
    usable &&= ends.every((value, index) => index === 0 || value >= ends[index - 1]);
  }
  if (!usable) {
    ends.length = 0;
    for (let index = 1; index <= count; index += 1) ends.push(startMs + ((endMs - startMs) * index) / count);
  }
  const steps: DevelopStep[] = ends.map((end, position) => ({
    stage: stage.index,
    index: position + 1,
    startMs: position === 0 ? startMs : ends[position - 1],
    endMs: end,
    sigmaFrom: sigmas ? sigmas[position] ?? null : null,
    sigmaTo: sigmas ? sigmas[position + 1] ?? null : null,
    includesLoad: spanTimed && position === 0,
  }));
  return { steps, recorded: usable };
}

export interface DevelopScriptOptions {
  /** The receipt's accepted-to-terminal ComfyUI window: with no timeline, the schematic beats are fitted to it. */
  readonly receiptWindowMs?: number | null;
}

/** The script for a Run: from its flight projection when it has spans, schematic otherwise. */
export function developScript(model: BenchModel, flight: FlightProjectionLike | null, options: DevelopScriptOptions = {}): DevelopScript {
  const stageIds = new Set(model.stages.map((stage) => stage.samplerNodeId));
  const closed = (flight?.spans ?? []).filter((span) => span.endMs !== null);
  const spans: DevelopSpan[] = closed.map((span) => ({
    nodeId: span.nodeId,
    classType: span.classType ?? null,
    title: span.title ?? null,
    startMs: span.startMs,
    endMs: span.endMs as number,
    cached: span.cached,
    category: developCategory(span.classType ?? null, stageIds.has(span.nodeId)),
  }));
  const stageSpan = (stage: BenchStage) => closed.find((span) => span.nodeId === stage.samplerNodeId && !span.cached) ?? null;
  const haveTimeline = spans.length > 0 && model.stages.every((stage) => stageSpan(stage) !== null);

  const beats: DevelopBeat[] = [];
  const steps: DevelopStep[] = [];
  let totalMs: number;
  let allStepsRecorded = true;
  let schematic: "receipt window" | "fixed" = "fixed";

  if (haveTimeline) {
    const lastEnd = Math.max(...spans.map((span) => span.endMs));
    totalMs = Math.max(flight?.endMs ?? 0, lastEnd);
    const stageTimes = model.stages.map((stage) => {
      const span = stageSpan(stage)!;
      return { stage, span, startMs: span.startMs, endMs: span.endMs as number };
    });
    const firstStart = stageTimes.length > 0 ? stageTimes[0].startMs : totalMs;
    beats.push({ id: "setup", stage: null, label: "Setup: weights, the prompt, the image", startMs: 0, endMs: firstStart });
    stageTimes.forEach((entry, position) => {
      if (position > 0) {
        const previous = stageTimes[position - 1];
        beats.push({ id: "upsample", stage: entry.stage.index, label: entry.stage.upsampler ? "Latent upsampler" : "Between stages", startMs: previous.endMs, endMs: entry.startMs });
      }
      beats.push({ id: "stage", stage: entry.stage.index, label: `Stage ${entry.stage.index}`, startMs: entry.startMs, endMs: entry.endMs });
      const made = stepsFor(entry.stage, entry.startMs, entry.endMs, entry.span.steps, true);
      allStepsRecorded &&= made.recorded;
      steps.push(...made.steps);
    });
    const lastStageEnd = stageTimes.length > 0 ? stageTimes[stageTimes.length - 1].endMs : 0;
    const saveSpan = spans.find((span) => span.category === "save" && !span.cached && span.startMs >= lastStageEnd);
    const saveStart = saveSpan ? saveSpan.startMs : totalMs;
    if (stageTimes.length > 0) beats.push({ id: "decode", stage: null, label: "Decode", startMs: lastStageEnd, endMs: saveStart });
    beats.push({ id: "save", stage: null, label: "Save", startMs: saveStart, endMs: totalMs });
  } else {
    let clock = SCHEMATIC.setupMs;
    beats.push({ id: "setup", stage: null, label: "Setup", startMs: 0, endMs: clock });
    model.stages.forEach((stage, position) => {
      if (position > 0) {
        beats.push({ id: "upsample", stage: stage.index, label: stage.upsampler ? "Latent upsampler" : "Between stages", startMs: clock, endMs: clock + SCHEMATIC.upsampleMs });
        clock += SCHEMATIC.upsampleMs;
      }
      const length = Math.max(1, stage.steps ?? 1) * SCHEMATIC.stepMs;
      beats.push({ id: "stage", stage: stage.index, label: `Stage ${stage.index}`, startMs: clock, endMs: clock + length });
      steps.push(...stepsFor(stage, clock, clock + length, null, false).steps);
      clock += length;
    });
    if (model.stages.length > 0) {
      beats.push({ id: "decode", stage: null, label: "Decode", startMs: clock, endMs: clock + SCHEMATIC.decodeMs });
      clock += SCHEMATIC.decodeMs;
    }
    beats.push({ id: "save", stage: null, label: "Save", startMs: clock, endMs: clock + SCHEMATIC.saveMs });
    clock += SCHEMATIC.saveMs;
    totalMs = clock;
    allStepsRecorded = false;
    /* The receipt's window, where it has one, sizes the whole; the shares stay schematic. */
    const window = options.receiptWindowMs ?? null;
    if (window !== null && Number.isFinite(window) && window > 0) {
      const scale = window / totalMs;
      const at = (ms: number) => ms * scale;
      beats.splice(0, beats.length, ...beats.map((beat) => ({ ...beat, startMs: at(beat.startMs), endMs: at(beat.endMs) })));
      steps.splice(0, steps.length, ...steps.map((step) => ({ ...step, startMs: at(step.startMs), endMs: at(step.endMs) })));
      totalMs = window;
      schematic = "receipt window";
    }
  }

  return {
    totalMs,
    timing: haveTimeline ? "recorded" : "no timeline recorded",
    schematic: haveTimeline ? null : schematic,
    stepTiming: !haveTimeline ? "no timeline recorded" : allStepsRecorded && steps.length > 0 ? "recorded" : "illustrative timing",
    spans,
    beats,
    steps,
  };
}

/** How many compute milliseconds one shown millisecond covers when MAKE is fitted into `displayMs`. Never below 1. */
export function developCompression(totalMs: number, displayMs: number): number {
  if (!(totalMs > 0) || !(displayMs > 0)) return 1;
  return Math.max(1, totalMs / displayMs);
}

export interface DevelopState {
  readonly beatIndex: number;
  readonly beat: DevelopBeat | null;
  readonly stage: number | null;
  /** 1-based step within the stage. */
  readonly step: number | null;
  /** The step's own two ladder values (the σ it evaluates at, the σ it steps to); null outside a stage or for a computed ladder. Never interpolated. */
  readonly sigmaFrom: number | null;
  readonly sigmaTo: number | null;
  readonly sigmaKnown: boolean;
  /** 0..1 through the current step (by its timing, recorded or illustrative). */
  readonly stepProgress: number;
  /** The step's interval holds the model load (a stage's first step on a recorded timeline). */
  readonly stepIncludesLoad: boolean;
  /** The jitter a depiction draws, 0..1: gliding from σ_from to σ_to where the ladder is literal, the remaining step fraction otherwise. Drawn, not recorded. */
  readonly noise: number;
  /** Slab 0's noise mask during this stage (1 - keyframe strength); null when nothing locks it. */
  readonly slab0Mask: number | null;
  /** 0..1 through the latent upsampler's 2x2 split (1 after it). */
  readonly split: number;
  /** 0..1 through decode: the take's own colours arriving. */
  readonly settle: number;
  /** 0..1 through the save: the block folding into the film. */
  readonly fold: number;
  readonly activeSpan: DevelopSpan | null;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function progress(ms: number, startMs: number, endMs: number): number {
  return endMs > startMs ? clamp01((ms - startMs) / (endMs - startMs)) : ms >= endMs ? 1 : 0;
}

/** The hero's state at `computeMs` of MAKE. */
export function developStateAt(script: DevelopScript, model: BenchModel, computeMs: number): DevelopState {
  const ms = Math.max(0, Math.min(script.totalMs, computeMs));
  let beatIndex = script.beats.findIndex((beat) => ms >= beat.startMs && ms < beat.endMs);
  if (beatIndex < 0) beatIndex = ms >= script.totalMs ? script.beats.length - 1 : 0;
  const beat = script.beats[beatIndex] ?? null;
  const upsampleBeat = script.beats.find((entry) => entry.id === "upsample");
  const decodeBeat = script.beats.find((entry) => entry.id === "decode");
  const saveBeat = script.beats.find((entry) => entry.id === "save");
  const split = upsampleBeat ? progress(ms, upsampleBeat.startMs, upsampleBeat.endMs) : 0;
  const settle = decodeBeat ? progress(ms, decodeBeat.startMs, decodeBeat.endMs) : 0;
  const fold = saveBeat ? progress(ms, saveBeat.startMs, saveBeat.endMs) : 0;
  const activeSpan = script.spans.find((span) => !span.cached && ms >= span.startMs && ms < span.endMs) ?? null;

  let stage: number | null = null;
  let step: number | null = null;
  let sigmaFrom: number | null = null;
  let sigmaTo: number | null = null;
  let sigmaKnown = false;
  let stepProgress = 0;
  let stepIncludesLoad = false;
  let noise = 0;
  let slab0Mask: number | null = null;
  if (beat?.id === "stage" && beat.stage !== null) {
    stage = beat.stage;
    const modelStage = model.stages.find((entry) => entry.index === stage) ?? null;
    slab0Mask = modelStage?.keyframe?.slab0Mask ?? null;
    const stageSteps = script.steps.filter((entry) => entry.stage === stage);
    const current = stageSteps.find((entry) => ms >= entry.startMs && ms < entry.endMs) ?? stageSteps[stageSteps.length - 1] ?? null;
    if (current) {
      step = current.index;
      stepIncludesLoad = current.includesLoad;
      stepProgress = progress(ms, current.startMs, current.endMs);
      if (current.sigmaFrom !== null && current.sigmaTo !== null) {
        sigmaKnown = true;
        sigmaFrom = current.sigmaFrom;
        sigmaTo = current.sigmaTo;
        noise = current.sigmaFrom + (current.sigmaTo - current.sigmaFrom) * stepProgress;
      } else {
        const total = stageSteps.length;
        noise = clamp01(1 - (current.index - 1 + stepProgress) / Math.max(1, total));
      }
    }
  }
  return { beatIndex, beat, stage, step, sigmaFrom, sigmaTo, sigmaKnown, stepProgress, stepIncludesLoad, noise, slab0Mask, split, settle, fold, activeSpan };
}

/** The least SHOWN time the develop's two quick moments get (see HOLDS above). */
export const DEVELOP_HOLD_MS = Object.freeze({ split: 1_500, fold: 2_000 });

export interface DevelopHold {
  readonly id: "split" | "fold";
  readonly startMs: number;
  readonly endMs: number;
  /** The least shown milliseconds the interval gets; the clock slows inside it only if it would otherwise pass faster. */
  readonly minDisplayMs: number;
}

/** The moments the clock holds: the upsampler's split (where there is one) and the save's fold. */
export function developHolds(script: DevelopScript, options: { readonly split: boolean }): DevelopHold[] {
  const holds: DevelopHold[] = [];
  const upsample = script.beats.find((beat) => beat.id === "upsample");
  if (options.split && upsample && upsample.endMs > upsample.startMs) holds.push({ id: "split", startMs: upsample.startMs, endMs: upsample.endMs, minDisplayMs: DEVELOP_HOLD_MS.split });
  const save = script.beats.find((beat) => beat.id === "save");
  if (save && save.endMs > save.startMs) holds.push({ id: "fold", startMs: save.startMs, endMs: save.endMs, minDisplayMs: DEVELOP_HOLD_MS.fold });
  return holds;
}
