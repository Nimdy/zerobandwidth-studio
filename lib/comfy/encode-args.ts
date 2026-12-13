import type { EncodeProfile } from "@/lib/system/hardware/encode-profile";

/**
 * THE x264 ARGUMENTS EACH EXPORT STEP PASSES, per encode profile.
 *
 * Pure and dependency-free so the exact arrays can be held in a test: the
 * `codec-default` branches below reproduce, byte for byte, what stitch,
 * timeline-edit and the finishing pass have always passed, which is the RTX
 * 5090's whole guarantee. The `spark-master` branches are the audit's rank 6
 * (lib/system/hardware/encode-profile.ts has the measurements).
 */

/** The delivered master's video encoder arguments. Always 8-bit 4:2:0 H.264. */
export function stitchVideoEncodeArgs(profile: EncodeProfile, threads: number): string[] {
  return [
    "-c:v", "libx264", "-threads", String(threads),
    "-preset", profile.stitch.preset, "-crf", String(profile.stitch.crf), "-pix_fmt", "yuv420p",
  ];
}

const STITCH_TIMEOUT_MS = 60 * 60 * 1000;
/*
 * A CEILING, NOT A MEASUREMENT. `slower` spends several times veryfast's CPU per
 * frame (11.7 s against 1.5 s on one six-second clip, measured on the 5090's
 * CPU under load, never on the Spark), and a long enhanced film at 60 fps is
 * tens of thousands of frames. The hour stays the floor; the Spark allows a
 * quarter of a second per frame beyond it, so a slower preset never turns a
 * finished film into a timeout. Record the real wall time on the Spark and
 * replace this with it.
 *
 * Recorded 2026-11-19 for the Film master (`renderEditSequence`): 4320 frames
 * of 1920 × 1080 (take 2 of Four Seasons, 3:00) wrote in 159 s, about 37 ms a
 * frame, x264 `slower` the bound. It took 55 minutes before the lane graph,
 * close to this hour. The ceiling stays as it is: it is a guard, not a promise.
 */
const SPARK_STITCH_MS_PER_FRAME = 250;

export function stitchTimeoutMs(profile: EncodeProfile, frames: number): number {
  if (profile.stitch.preset === "veryfast" || !Number.isFinite(frames) || frames <= 0) return STITCH_TIMEOUT_MS;
  return Math.max(STITCH_TIMEOUT_MS, Math.ceil(frames) * SPARK_STITCH_MS_PER_FRAME);
}

/**
 * Lossless H.264 for a file only the stitch reads. `-qp 0` makes x264 write
 * High 4:4:4 Predictive — which no browser decodes, so this must never be used
 * for anything a person plays — and yuv420p keeps the source's own chroma, so
 * nothing is resampled. The preset trades size for speed only.
 */
const LOSSLESS_X264 = ["-preset", "veryfast", "-qp", "0", "-pix_fmt", "yuv420p"] as const;

/**
 * The timeline-edit intermediate: its decoder, filter and encoder thread counts
 * and its video encoder arguments. Today's two threads are kept exactly where
 * the profile is codec-default; the Spark takes the host thread budget.
 */
export function timelineEditEncode(profile: EncodeProfile, hostThreads: number): { readonly threads: number; readonly videoArgs: string[] } {
  if (profile.stitchIntermediates === "lossless") {
    return { threads: hostThreads, videoArgs: ["-c:v", "libx264", "-threads", String(hostThreads), ...LOSSLESS_X264] };
  }
  return {
    threads: 2,
    videoArgs: ["-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p"],
  };
}

/**
 * Why the finishing pass is being run. Motion Polish is a PREVIEW the artist
 * plays in the browser and a receipted recipe whose revision id names
 * `x264-crf17`, so it keeps CRF 17 on every machine; only the export's own
 * pass, which the stitch alone reads, becomes lossless on the opted-in Spark.
 */
export type EnhancePurpose = "motion-polish" | "stitch-intermediate";

/** The finishing pass's encoder arguments, from `-threads` to the audio copy. */
export function enhanceEncodeArgs(profile: EncodeProfile, purpose: EnhancePurpose, threads: number): string[] {
  if (purpose === "stitch-intermediate" && profile.stitchIntermediates === "lossless") {
    return ["-threads", String(threads), "-c:v", "libx264", ...LOSSLESS_X264, "-c:a", "copy"];
  }
  return ["-threads", String(threads), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-c:a", "copy"];
}
