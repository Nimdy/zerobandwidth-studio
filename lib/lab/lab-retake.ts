import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";

/**
 * RETAKE A STRETCH, THE ARITHMETIC (2026-11-20). Client-safe and pure, so the
 * page's range control, the plan route and the Lab's admission door are the
 * same function: what the page says will be regenerated is what the door
 * admits and what the graph's mask node will mark.
 *
 * The graph is `ltx25-lab-retake` (lib/comfy/ltx25-lab-retake-package.ts, where
 * the method and its sources are recorded). Its mask node, ComfyUI-LTXVideo's
 * `LTXVSetAudioVideoMaskByTime`, takes the stretch as a start and end time in
 * seconds and the clip's frame rate, and marks for regeneration only WHOLE
 * latent frames inside the stretch, plus the sound of the stretch. What this
 * file computes is that BEHAVIOUR, stated as a rule:
 *
 *   - LTX's video latent layout (published by Lightricks): an 8n+1-frame clip
 *     encodes to n+1 latent frames; latent frame 0 is picture frame 0 alone,
 *     latent frame k >= 1 holds picture frames 8(k-1)+1 .. 8k. So latent frame k
 *     STARTS at picture frame 0 (k = 0) or 8(k-1)+1, and the clip's last
 *     boundary is its end;
 *   - each end of the stretch becomes a picture frame, time x fps, rounded as
 *     Python rounds (half to even), since the node reads it in Python;
 *   - the start rounds INWARD to the first latent boundary at or after it, the
 *     end rounds INWARD to the last boundary at or before it, and the pictures
 *     regenerated are the latent frames between the two;
 *   - the sound is marked in audio latents, 25 a second, from round(start x 25)
 *     up to and including round(end x 25).
 *
 * LICENCE BOUNDARY (2026-12-06, decision packet B1). ComfyUI-LTXVideo is under
 * the LTX-2 Community License, not the Apache-2.0 that covers Lightricks/LTX-2's
 * code, so none of its source is translated here: the placement below is this
 * repository's own closed-form arithmetic for the rule above (the earlier port
 * of the node's search was replaced; tests/lab-retake.test.mjs pins the same
 * placements). The node itself runs, unmodified, in the user's own ComfyUI.
 *
 * A range whose ends sit ON latent boundaries is regenerated exactly as asked;
 * the page snaps its two handles to them (`labRetakeBoundaries`).
 *
 * THE RULES ARE THE VENDOR'S, refused in plain sentences:
 *  - Lightricks' hosted Retake API (docs.ltx.io api-reference submit-retake,
 *    read 2026-11-20): a section of at least 2 s, at least 2 s of clip after
 *    its start (which a 2 s section inside the clip already is), at most 505
 *    frames, an input of at least 73 frames;
 *  - Lightricks' RetakePipeline CLI (ltx_pipelines/retake.py): a clip of 8n+1
 *    frames whose sides are multiples of 32;
 *  - the model: 20 s is where LTX 2.5's temporal position aliases
 *    (`LTX25_MAX_SECONDS`, lib/comfy/ltx-timing.ts);
 *  - the Spark: one retake is ONE full-size pass over the WHOLE clip, held to
 *    the largest such pass the Spark has finished (below).
 */

/** The hosted API's three modes, by its own names; the mode slot binds the id. */
export const LAB_RETAKE_MODES = Object.freeze([
  Object.freeze({ id: "replace_audio_and_video", label: "Pictures and sound", words: "the pictures and the sound", video: true, audio: true }),
  Object.freeze({ id: "replace_video", label: "Pictures only", words: "the pictures; the sound stays the clip's own", video: true, audio: false }),
  Object.freeze({ id: "replace_audio", label: "Sound only", words: "the sound; the pictures stay the clip's own", video: false, audio: true }),
] as const);

export type LabRetakeModeId = (typeof LAB_RETAKE_MODES)[number]["id"];
export type LabRetakeModeEntry = (typeof LAB_RETAKE_MODES)[number];

/** The hosted API's default: both. */
export const LAB_RETAKE_DEFAULT_MODE: LabRetakeModeId = "replace_audio_and_video";

export function labRetakeMode(id: unknown): LabRetakeModeEntry | null {
  return LAB_RETAKE_MODES.find((entry) => entry.id === id) ?? null;
}

/** The two samplers the Lab offers here; House is the Python reference's. */
export const LAB_RETAKE_SAMPLERS = Object.freeze([
  Object.freeze({ id: "euler", label: "House · euler (Lightricks' RetakePipeline: a plain Euler loop)" }),
  Object.freeze({ id: "euler_ancestral", label: "euler_ancestral (Lightricks' ComfyUI single-stage distilled graphs)" }),
]);

export const LAB_RETAKE_MIN_SECTION_SECONDS = 2;
export const LAB_RETAKE_MIN_INPUT_FRAMES = 73;
export const LAB_RETAKE_MAX_SECTION_FRAMES = 505;
/** LTX's temporal stride: a clip of 8n+1 frames encodes to n+1 latent frames. */
export const LAB_RETAKE_FRAME_STRIDE = 8;
/** LTX's spatial stride: both sides multiples of 32. */
export const LAB_RETAKE_SIZE_QUANTUM = 32;
/** The production output budget; nothing larger has run at full size on the Spark. */
export const LAB_RETAKE_MAX_PIXELS = 1920 * 1088;
export const LAB_RETAKE_MAX_SECONDS = LTX25_MAX_SECONDS;
/** The installed audio VAE: 16 kHz, mel hop 160, latents downsampled x4 (its config metadata, read 2026-11-20). */
export const LAB_RETAKE_AUDIO_LATENTS_PER_SECOND = 25;

/*
 * THE SOUND ENCODER'S CROP (found by retake measurement 1, 2026-11-20). ComfyUI's VAEEncodeAudio resamples the
 * sound to the VAE's `audio_sample_rate`, which the LTX audio VAE leaves at the 44.1 kHz default
 * (comfy/sd.py, v0.45.0), and `VAE.encode` then CROPS it to whole 4096-sample blocks (`downscale_ratio`),
 * CENTRED (`vae_encode_crop_pixels`): half of the remainder comes off the START. On the measured take (240,640
 * samples at 48 kHz, 221,088 at 44.1 kHz) that is 2,000 samples, 45.35 ms: every latent then sits 45 ms later in
 * the source than the mask node assumes, and the decoded sound came back 4.949 s long (124 latents, 232 AAC
 * frames) and 68 ms early against the pictures. Lightricks' Python encodes the whole waveform and crops nothing.
 * The graph therefore pads the sound at its END to whole blocks, plus one, before encoding (node 4007's expression,
 * `labRetakeAudioEncodeSeconds`), so the crop removes nothing from the start, and trims the decoded sound back to
 * the clip's length. The functions below are that arithmetic, held by tests/lab-retake.test.mjs against the graph.
 */
export const LAB_RETAKE_AUDIO_ENCODE_RATE = 44100;
export const LAB_RETAKE_AUDIO_ENCODE_BLOCK = 4096;

/**
 * Node 4007: the clip's seconds rounded up to whole 4096-sample blocks at 44.1 kHz, PLUS ONE BLOCK (93 ms). The
 * causal audio VAE decodes 4L - 3 mel frames from L latents, up to 3 frames (30 ms) fewer than it encoded, so a
 * sound padded only to the next block could decode up to 20 ms shorter than the clip; one more block keeps the
 * decoded sound longer than the clip, and TrimAudioDuration (4055) cuts it back exactly.
 */
export function labRetakeAudioEncodeSeconds(clipSeconds: number): number {
  return ((Math.ceil((clipSeconds * LAB_RETAKE_AUDIO_ENCODE_RATE) / LAB_RETAKE_AUDIO_ENCODE_BLOCK) + 1) * LAB_RETAKE_AUDIO_ENCODE_BLOCK) / LAB_RETAKE_AUDIO_ENCODE_RATE;
}

/** The seconds the causal audio VAE decodes from a sound of `seconds` (mel at 100 a second, two causal x2 steps, 4L - 3 frames back). */
export function labRetakeAudioDecodedSeconds(seconds: number): number {
  const mel = 1 + Math.floor(Math.ceil(seconds * 16_000) / 160);
  const half = Math.floor((mel - 1) / 2) + 1;
  const latents = Math.floor((half - 1) / 2) + 1;
  return (4 * latents - 3) / 100;
}

/** comfy.audio.resample's output length: ceil of the float32 product, as ComfyUI writes it. */
function resampledLength(samples: number, from: number, to: number): number {
  return from === to ? samples : Math.ceil(Math.fround((to * samples) / from));
}

/**
 * What ComfyUI's VAEEncodeAudio takes off the START of a sound of `samples` at `sampleRate`: the resample to
 * 44.1 kHz, then the centred crop to whole 4096-sample blocks. Samples at 44.1 kHz and seconds.
 */
export function labRetakeAudioEncodeStartCrop(samples: number, sampleRate: number): { readonly samples44: number; readonly cropped: number; readonly seconds: number } {
  const samples44 = resampledLength(samples, sampleRate, LAB_RETAKE_AUDIO_ENCODE_RATE);
  const cropped = Math.floor((samples44 % LAB_RETAKE_AUDIO_ENCODE_BLOCK) / 2);
  return { samples44, cropped, seconds: cropped / LAB_RETAKE_AUDIO_ENCODE_RATE };
}

/**
 * The sound node 4009 hands the encoder: AudioMerge of silence of `encodeSeconds` at 44.1 kHz (audio1, whose
 * length wins) with the clip's sound at `sampleRate` (audio2, padded with zeros). The lower rate is resampled up,
 * so the merge comes out at the higher of the two rates.
 */
export function labRetakeAudioMergeLength(encodeSeconds: number, sampleRate: number): { readonly samples: number; readonly sampleRate: number } {
  const silence = Math.round(encodeSeconds * LAB_RETAKE_AUDIO_ENCODE_RATE);
  if (sampleRate > LAB_RETAKE_AUDIO_ENCODE_RATE) return { samples: resampledLength(silence, LAB_RETAKE_AUDIO_ENCODE_RATE, sampleRate), sampleRate };
  return { samples: silence, sampleRate: LAB_RETAKE_AUDIO_ENCODE_RATE };
}
/** The distilled ladder's steps (DISTILLED_SIGMA_VALUES has nine sigmas). */
export const LAB_RETAKE_STEPS = 8;

/**
 * THE CEILING: one retake is one full-size pass over the whole clip, so the
 * clip's own latent positions are what the transformer holds. 99,960 is a
 * 16 s, 385-frame 1920x1088 clip (60 x 34 x 49), the size of the full-size
 * stage-2 pass three finished distilled Lab Runs made on the Spark, one of
 * them on these INT8 weights (Lab Run 09204b8b, ltx25-lab-t2v-two-stage;
 * 250d21c0 BF16 and 40667aa0 with an adapter; read from the Spark's ledger
 * 2026-11-20). Larger full-size passes have finished too (124,440 and 308,040
 * positions, one Run each); this holds to the size that has finished more
 * than once. What was measured is the transformer pass and the decode at that
 * size, three steps of it; a retake runs eight steps there and adds a tiled
 * encode of the source and one more frame tensor in host memory (the
 * source's), so its first Run near the top of this range is the one to watch.
 */
export const LAB_RETAKE_MAX_LATENT_POSITIONS = 99_960;
export const LAB_RETAKE_CEILING_NOTE =
  "One retake is one full-size pass over the whole clip. 99,960 positions is a 16 s 1920x1088 clip, the full-size stage-2 pass three finished distilled Lab Runs made on the Spark (09204b8b on these INT8 weights). That pass and its decode were measured at three steps; a retake runs eight there, plus a tiled encode of the source and its frames held in memory, so watch its first Run near the top of the range.";

export interface LabRetakeClip {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps: number;
  readonly hasAudio: boolean;
}

/** What the artist asks for: the stretch and what in it is retaken. Unchecked until `planLabRetake` reads it. */
export interface LabRetakeAsk {
  readonly startSeconds: unknown;
  readonly endSeconds: unknown;
  readonly mode: unknown;
}

export interface LabRetakePlan {
  readonly clip: LabRetakeClip & {
    readonly seconds: number;
    readonly latentFrames: number;
    readonly positions: number;
  };
  readonly mode: LabRetakeModeId;
  /** The stretch as asked. */
  readonly asked: { readonly startSeconds: number; readonly endSeconds: number; readonly seconds: number; readonly frames: number };
  /** The pictures the mask node regenerates; null when only the sound is retaken. */
  readonly video: null | {
    readonly firstLatent: number;
    /** Exclusive. */
    readonly endLatent: number;
    readonly firstFrame: number;
    readonly lastFrame: number;
    readonly frames: number;
    readonly startSeconds: number;
    readonly endSeconds: number;
  };
  /** The sound the mask node regenerates, in audio latents (25 a second); null when only the pictures are retaken. */
  readonly audio: null | {
    readonly firstLatent: number;
    /** Exclusive. */
    readonly endLatent: number;
    readonly startSeconds: number;
    readonly endSeconds: number;
  };
  /** The asked stretch sits exactly on the latent grid: what is asked is what the pictures regenerate. */
  readonly onGrid: boolean;
}

/** Python's round() on a float: half to even. */
export function labRetakeRoundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const rest = value - floor;
  if (rest > 0.5) return floor + 1;
  if (rest < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** The latent frames an 8n+1-frame clip encodes to. */
export function labRetakeLatentFrames(frames: number): number {
  return Math.floor((Math.max(1, frames) - 1) / LAB_RETAKE_FRAME_STRIDE) + 1;
}

/** Where latent frame k starts, in picture frames: 0 for k = 0, then 8(k-1)+1. k = the latent count is the clip's end. */
function latentBoundary(latent: number): number {
  return latent === 0 ? 0 : (latent - 1) * LAB_RETAKE_FRAME_STRIDE + 1;
}

/** The stretch's start, rounded inward: the first latent frame starting at or after picture frame `frame` (latents + 1 when none does). */
function firstLatentAtOrAfter(frame: number, latents: number): number {
  if (frame <= 0) return 0;
  return Math.min(Math.ceil((frame - 1) / LAB_RETAKE_FRAME_STRIDE) + 1, latents + 1);
}

/** The stretch's end, rounded inward: the last latent boundary at or before picture frame `frame` (-1 when none is). */
function lastBoundaryAtOrBefore(frame: number, latents: number): number {
  if (frame < 0) return -1;
  if (frame === 0) return 0;
  return Math.min(Math.floor((frame - 1) / LAB_RETAKE_FRAME_STRIDE) + 1, latents);
}

/** Every latent boundary of the clip: the first picture frame of each latent frame, then the clip's end. */
export function labRetakeLatentStarts(frames: number): readonly number[] {
  const latents = labRetakeLatentFrames(frames);
  return Array.from({ length: latents + 1 }, (_, latent) => latentBoundary(latent));
}

/** Seconds as the page binds them: four decimals, which the node's round(t x fps) returns to the exact frame. */
export function labRetakeSecondsAt(frame: number, fps: number): number {
  return Math.round((frame / fps) * 10_000) / 10_000;
}

/** Where the range control's two handles may sit: each latent frame's first frame, and the clip's end, in seconds. */
export function labRetakeBoundaries(clip: Pick<LabRetakeClip, "frames" | "fps">): readonly number[] {
  return labRetakeLatentStarts(clip.frames).map((frame) => labRetakeSecondsAt(frame, clip.fps));
}

/** Seconds as the page says them. */
export function labRetakeSecondsWords(seconds: number): string {
  return `${Number(seconds.toFixed(2))} s`;
}

const plural = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/** Why this clip cannot be retaken at all, or null. Independent of the stretch. */
export function labRetakeClipRefusal(clip: LabRetakeClip, ceiling: number = LAB_RETAKE_MAX_LATENT_POSITIONS): string | null {
  if (!(Number.isFinite(clip.fps) && clip.fps > 0)) {
    return "This clip's frame rate could not be read, so no stretch of it can be placed in time.";
  }
  if (!Number.isSafeInteger(clip.frames) || clip.frames < LAB_RETAKE_MIN_INPUT_FRAMES) {
    return `This clip has ${plural(clip.frames, "frame")}; a retake needs at least ${LAB_RETAKE_MIN_INPUT_FRAMES}, as Lightricks' own Retake does (about ${Number((LAB_RETAKE_MIN_INPUT_FRAMES / clip.fps).toFixed(1))} s at ${Number(clip.fps.toFixed(3))} fps).`;
  }
  if ((clip.frames - 1) % LAB_RETAKE_FRAME_STRIDE !== 0) {
    const shorter = Math.floor((clip.frames - 1) / LAB_RETAKE_FRAME_STRIDE) * LAB_RETAKE_FRAME_STRIDE + 1;
    return `This clip has ${plural(clip.frames, "frame")}. LTX encodes a clip of 8n+1 frames, so a retake takes ${shorter} or ${shorter + LAB_RETAKE_FRAME_STRIDE}; cut it to ${shorter} frames first. Every Lab take already has such a length.`;
  }
  if (clip.width % LAB_RETAKE_SIZE_QUANTUM !== 0 || clip.height % LAB_RETAKE_SIZE_QUANTUM !== 0) {
    const fit = (side: number) => Math.floor(side / LAB_RETAKE_SIZE_QUANTUM) * LAB_RETAKE_SIZE_QUANTUM;
    return `This clip is ${clip.width}x${clip.height}. LTX encodes pictures on a 32-pixel grid, so both sides must be multiples of 32 (${fit(clip.width)}x${fit(clip.height)} would fit); crop it first. Every Lab take already has such a size.`;
  }
  if (clip.width * clip.height > LAB_RETAKE_MAX_PIXELS) {
    return `This clip is ${clip.width}x${clip.height}, more than the 1920x1088 the Spark renders at full size; a retake runs at the clip's own size.`;
  }
  const seconds = clip.frames / clip.fps;
  if (seconds > LAB_RETAKE_MAX_SECONDS + 1e-9) {
    return `This clip is ${labRetakeSecondsWords(seconds)} long. LTX 2.5 tells frames apart only up to ${LAB_RETAKE_MAX_SECONDS} s (past it the model's time position repeats), and a retake reads the whole clip.`;
  }
  const positions = (clip.width / LAB_RETAKE_SIZE_QUANTUM) * (clip.height / LAB_RETAKE_SIZE_QUANTUM) * labRetakeLatentFrames(clip.frames);
  if (positions > ceiling) {
    return `A retake is one full-size pass over the whole clip: this one is ${positions.toLocaleString("en-US")} latent positions (${clip.width}x${clip.height}, ${plural(clip.frames, "frame")}), past the ${ceiling.toLocaleString("en-US")} the Spark has finished at full size. Use a shorter clip.`;
  }
  return null;
}

/**
 * THE PLAN: the clip's own rules, then the stretch's, then exactly which
 * frames and which sound the mask node will regenerate. A refusal names the
 * rule in a plain sentence; nothing is clamped or moved for the artist.
 */
export function planLabRetake(
  clip: LabRetakeClip,
  ask: LabRetakeAsk,
  ceiling: number = LAB_RETAKE_MAX_LATENT_POSITIONS,
): { readonly plan: LabRetakePlan } | { readonly refusal: string } {
  const clipRefusal = labRetakeClipRefusal(clip, ceiling);
  if (clipRefusal) return { refusal: clipRefusal };
  const mode = labRetakeMode(ask.mode);
  if (!mode) return { refusal: `What is retaken must be one of ${LAB_RETAKE_MODES.map((entry) => entry.id).join(", ")}.` };
  const { startSeconds: start, endSeconds: end } = ask;
  if (typeof start !== "number" || !Number.isFinite(start) || typeof end !== "number" || !Number.isFinite(end)) {
    return { refusal: "Choose where the stretch starts and ends, in seconds of the clip." };
  }
  const seconds = clip.frames / clip.fps;
  if (start < 0) return { refusal: "The stretch cannot start before the clip does." };
  if (!(end > start)) return { refusal: "The stretch must end after it starts." };
  /*
   * THE CLIP'S END AS THE PAGE BINDS IT (2026-11-20, Extend measurement 1's plan read): the page's handles sit on
   * `labRetakeBoundaries`, seconds rounded to four decimals, and the clip's end (121 frames at 24 fps, 5.041666... s)
   * rounds UP to 5.0417, past the exact end. The mask node reads round(5.0417 x 24) = frame 121, the clip's end, so a
   * value that rounds to the clip's end names the clip's end; anything past it is refused.
   */
  if (end > Math.max(seconds, labRetakeSecondsAt(clip.frames, clip.fps)) + 1e-9) {
    return { refusal: `The stretch ends at ${labRetakeSecondsWords(end)}, past the end of the clip at ${labRetakeSecondsWords(seconds)}.` };
  }
  if (end - start < LAB_RETAKE_MIN_SECTION_SECONDS - 1e-6) {
    return { refusal: `A retake regenerates at least ${LAB_RETAKE_MIN_SECTION_SECONDS} s, as Lightricks' own Retake does; this stretch is ${labRetakeSecondsWords(end - start)}.` };
  }
  const askedFrames = Math.round((end - start) * clip.fps);
  if (askedFrames > LAB_RETAKE_MAX_SECTION_FRAMES) {
    return { refusal: `A retake regenerates at most ${LAB_RETAKE_MAX_SECTION_FRAMES} frames, as Lightricks' own Retake does; this stretch is ${askedFrames}.` };
  }

  const latentFrames = labRetakeLatentFrames(clip.frames);
  const startFrame = labRetakeRoundHalfEven(start * clip.fps);
  const endFrame = labRetakeRoundHalfEven(end * clip.fps);
  const firstLatent = firstLatentAtOrAfter(startFrame, latentFrames);
  const endLatent = lastBoundaryAtOrBefore(endFrame, latentFrames);
  let video: LabRetakePlan["video"] = null;
  if (mode.video) {
    if (!(endLatent > firstLatent)) {
      return { refusal: "This stretch holds no whole latent frame of the clip (LTX regenerates pictures eight frames at a time), so no picture would change. Widen it." };
    }
    const firstFrame = latentBoundary(firstLatent);
    const lastFrame = latentBoundary(endLatent) - 1;
    video = Object.freeze({
      firstLatent,
      endLatent,
      firstFrame,
      lastFrame,
      frames: lastFrame - firstFrame + 1,
      startSeconds: labRetakeSecondsAt(firstFrame, clip.fps),
      endSeconds: labRetakeSecondsAt(lastFrame + 1, clip.fps),
    });
  }
  let audio: LabRetakePlan["audio"] = null;
  if (mode.audio) {
    const firstAudio = Math.max(0, labRetakeRoundHalfEven(start * LAB_RETAKE_AUDIO_LATENTS_PER_SECOND));
    const endAudio = labRetakeRoundHalfEven(end * LAB_RETAKE_AUDIO_LATENTS_PER_SECOND) + 1;
    audio = Object.freeze({
      firstLatent: firstAudio,
      endLatent: endAudio,
      startSeconds: firstAudio / LAB_RETAKE_AUDIO_LATENTS_PER_SECOND,
      endSeconds: endAudio / LAB_RETAKE_AUDIO_LATENTS_PER_SECOND,
    });
  }
  const onGrid = firstLatent <= latentFrames && latentBoundary(firstLatent) === startFrame
    && endLatent >= 0 && latentBoundary(endLatent) === endFrame;
  return {
    plan: Object.freeze({
      clip: Object.freeze({
        ...clip,
        seconds,
        latentFrames,
        positions: (clip.width / LAB_RETAKE_SIZE_QUANTUM) * (clip.height / LAB_RETAKE_SIZE_QUANTUM) * latentFrames,
      }),
      mode: mode.id,
      asked: Object.freeze({ startSeconds: start, endSeconds: end, seconds: end - start, frames: askedFrames }),
      video,
      audio,
      onGrid,
    }),
  };
}

/** The plan in one sentence, as the page and the plan route say it. */
export function labRetakePlanWords(plan: LabRetakePlan): string {
  const pictures = plan.video
    ? `frames ${plan.video.firstFrame}-${plan.video.lastFrame} (${labRetakeSecondsWords(plan.video.startSeconds)} to ${labRetakeSecondsWords(plan.video.endSeconds)}, ${plural(plan.video.frames, "frame")})`
    : null;
  const sound = plan.audio ? `the sound from ${labRetakeSecondsWords(plan.audio.startSeconds)} to ${labRetakeSecondsWords(plan.audio.endSeconds)}` : null;
  const what = [pictures ? `the pictures of ${pictures}` : null, sound].filter(Boolean).join(" and ");
  return `Regenerates ${what} in one ${LAB_RETAKE_STEPS}-step pass over the whole ${plan.clip.width}x${plan.clip.height} clip (${plan.clip.positions.toLocaleString("en-US")} latent positions); everything else is held as it was.`;
}

/**
 * THE EXACT REQUEST Render sends (POST /api/lab/runs): the closed Lab intent
 * and nothing else. The words are bound as typed; the stretch, the mode and
 * the levers are slot values the receipt records.
 */
export function labRetakeRunRequest(input: {
  readonly packageId: string;
  readonly revisionId: string;
  readonly prompt: string;
  readonly inputSha256: string;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly mode: LabRetakeModeId;
  readonly sampler: string;
  readonly saveCrf: number;
  readonly bitDepth: number;
  readonly seed: number;
}) {
  return {
    mode: "retake" as const,
    packageId: input.packageId,
    expectedRevision: input.revisionId,
    prompt: input.prompt,
    negativePrompt: null,
    inputs: [input.inputSha256],
    slotValues: {
      startSeconds: input.startSeconds,
      endSeconds: input.endSeconds,
      retakeMode: input.mode,
      sampler: input.sampler,
      saveCrf: input.saveCrf,
      bitDepth: input.bitDepth,
    },
    seeds: [input.seed],
  };
}
