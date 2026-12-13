/**
 * WHAT G0 MEASURED, AS THE ESTIMATES READ IT (Training Studio B21, issue
 * #181). Client-safe and pure: numbers only, each with where it came from.
 *
 * G0 is the smoke ladder run on the DGX Spark on 2026-09-28 (ai-toolkit
 * ecee894, the dev INT8 ConvRot transformer, rank 32 on the ten video
 * modules, 960x544, 30 steps per bucket, the studio DOWN): results.json and
 * the per-bucket train logs in
 * ~/work/zb-studio/trainers/smoke-ladder/results/ladder-20260928-073107/ on
 * the Spark, read 2026-09-28. Nothing here was measured with the studio up,
 * with previews on, or past 30 steps, and each estimate that reads this table
 * says so.
 *
 * The PREVIEW figures are ARITHMETIC, not measurements: nobody here has timed
 * ai-toolkit's sampler on this machine. They are the spec's sum (Training
 * Studio spec §7), with each input named, so the first measured preview point
 * can replace them.
 */

export type TrainingBucket = "x1" | "x49" | "x121";

export interface G0BucketRate {
  readonly bucket: TrainingBucket;
  readonly frames: 1 | 49 | 121;
  /** Trainer start to its first training bar (results.json loadS). */
  readonly loadS: number;
  /** The first step, which includes warm-up (results.json firstStepS). */
  readonly firstStepS: number;
  /** Median seconds per step over the 30 (results.json sPerStepMedian). */
  readonly sPerStep: number;
  /** The trainer's forward pass per step (ai-toolkit's own timer, predict_unet avg). */
  readonly predictUnetS: number;
  /** The last bar line to "Saved optimizer" at the end-of-run save (the train log's stamps). */
  readonly saveS: number;
  /** Pool: MemAvailable at the trainer's start, its least while it ran, the drop, peak RSS, nvidia-smi's peak for the trainer. */
  readonly memAvailableStartGiB: number;
  readonly memAvailableMinGiB: number;
  readonly poolDropGiB: number;
  readonly rssPeakGiB: number;
  readonly nvsmiTrainerPeakGiB: number;
  /** Seconds between ai-toolkit's own marker lines while loading and caching (the train log's markers). */
  readonly phases: {
    readonly transformerS: number;
    readonly textEncoderS: number;
    readonly vaesS: number;
    readonly loraS: number;
    /** Latent cache: the whole bar, and the items it cached. */
    readonly cacheLatentsS: number;
    readonly cacheLatentsItems: number;
  };
}

export const G0_SOURCE = Object.freeze({
  label: "G0",
  date: "2026-09-28",
  where: "~/work/zb-studio/trainers/smoke-ladder/results/ladder-20260928-073107 on the Spark (results.json, *.train.log)",
  trainer: "ai-toolkit ecee894",
  base: "LTX 2.5 dev INT8 ConvRot",
  conditions: "30 steps per bucket, the studio down, no previews, 960x544, rank 32",
});

export const G0_RATES: Readonly<Record<TrainingBucket, G0BucketRate>> = Object.freeze({
  x1: Object.freeze({
    bucket: "x1", frames: 1, loadS: 127.1, firstStepS: 13.6, sPerStep: 4.06, predictUnetS: 1.7882, saveS: 3.08,
    memAvailableStartGiB: 118.82, memAvailableMinGiB: 52.18, poolDropGiB: 66.64, rssPeakGiB: 99.52, nvsmiTrainerPeakGiB: 32.76,
    phases: Object.freeze({ transformerS: 19.5, textEncoderS: 80.9, vaesS: 0.5, loraS: 3.5, cacheLatentsS: 11.9, cacheLatentsItems: 9 }),
  }),
  x49: Object.freeze({
    bucket: "x49", frames: 49, loadS: 129.4, firstStepS: 26.4, sPerStep: 18.2, predictUnetS: 5.5344, saveS: 3.24,
    memAvailableStartGiB: 118.75, memAvailableMinGiB: 49.88, poolDropGiB: 68.86, rssPeakGiB: 100.94, nvsmiTrainerPeakGiB: 35.79,
    phases: Object.freeze({ transformerS: 12.8, textEncoderS: 90.8, vaesS: 0.4, loraS: 3.6, cacheLatentsS: 14.5, cacheLatentsItems: 2 }),
  }),
  x121: Object.freeze({
    bucket: "x121", frames: 121, loadS: 129.5, firstStepS: 49.8, sPerStep: 39.77, predictUnetS: 11.1548, saveS: 3.3,
    memAvailableStartGiB: 118.19, memAvailableMinGiB: 44.27, poolDropGiB: 73.92, rssPeakGiB: 103.4, nvsmiTrainerPeakGiB: 40.54,
    phases: Object.freeze({ transformerS: 12.9, textEncoderS: 87.1, vaesS: 0.4, loraS: 2.6, cacheLatentsS: 18.4, cacheLatentsItems: 2 }),
  }),
});

export function bucketForFrames(frames: number): TrainingBucket {
  return frames >= 121 ? "x121" : frames >= 49 ? "x49" : "x1";
}

/**
 * One preview, from two measurements (2026-09-29, MEASURED_REFERENCE §8cj).
 * The smoke run 209a154c drew its 1-frame previews in 58.1-59.2 s each INSIDE
 * the run (the sampler bar's stamps; the spec's old arithmetic said 125-149 s).
 * A probe outside any run, on the same model and settings, drew 1 frame in
 * 37.5 s and 9 frames in 68.5 s. A preview is 9 frames since (PREVIEW_HOUSE),
 * so one in a run is taken as 58.6 s x 68.5 / 37.5, +-10%: scaled, not itself
 * timed in a run yet. The first preview point a run records replaces it.
 */
export const PREVIEW_STILL_ARITHMETIC = Object.freeze({
  inRunOneFrameS: 58.6,
  probeOneFrameS: 37.5,
  probeNineFrameS: 68.5,
  spread: 0.1,
  basis: "scaled: a 1-frame preview took 58.6 s in run 209a154c, and 9 frames take 68.5/37.5 as long (probe, same model); not yet timed in a run",
});

export function previewStillSeconds(): { readonly low: number; readonly high: number } {
  const { inRunOneFrameS, probeOneFrameS, probeNineFrameS, spread } = PREVIEW_STILL_ARITHMETIC;
  const point = (inRunOneFrameS * probeNineFrameS) / probeOneFrameS;
  return Object.freeze({ low: point * (1 - spread), high: point * (1 + spread) });
}

/** The memory watchdog's floor (the supervisor's default, supervisor-spec watchdogGiB). */
export const TRAINING_WATCHDOG_GIB = 8;

/**
 * LIGHTRICKS' TRAINER AS RUN 93b8d96b MEASURED IT (2026-11-13, the Spark, ltx-trainer 1.6.2, dev BF16, rank 32, 30
 * stills at 640x864 and 608x832, 1,000 steps): the run's series.jsonl, read 2026-11-15. The first step was logged
 * 375.7 s after launch (model and caption preparation), the median step took 1.99 s, and each preview round (four
 * 9-frame clips at 960x544, 20 steps, CFG 3) about 250 s. An estimate for another length or set is arithmetic on these.
 */
export const OFFICIAL_RUN_RATE = Object.freeze({
  source: "run 93b8d96b (2026-11-13): 1,000 steps on 30 stills",
  loadS: 375,
  sPerStep: 1.99,
  previewRoundS: 250,
});
