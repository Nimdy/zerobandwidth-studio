import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  LAB_RETAKE_AUDIO_LATENTS_PER_SECOND,
  LAB_RETAKE_FRAME_STRIDE,
  LAB_RETAKE_MAX_LATENT_POSITIONS,
  LAB_RETAKE_MAX_PIXELS,
  LAB_RETAKE_SIZE_QUANTUM,
  LAB_RETAKE_STEPS,
  labRetakeAudioEncodeSeconds,
  labRetakeLatentFrames,
  labRetakeRoundHalfEven,
  labRetakeSecondsAt,
  labRetakeSecondsWords,
} from "@/lib/lab/lab-retake";

/**
 * EXTEND A CLIP, THE ARITHMETIC (2026-11-20). Client-safe and pure, so the
 * page's two choices, the plan route and the Lab's admission door are the
 * same function: what the page says will be read and made is what the door
 * admits and what the graph computes.
 *
 * The graph is `ltx25-lab-extend` (lib/comfy/ltx25-lab-extend-package.ts,
 * where the method and its sources are recorded): the clip's last C frames
 * (the context) and M new frames form one window of C + M frames, the context
 * is held and the new frames are generated in one pass, and the output is the
 * clip's own frames followed by the M new ones. The graph turns the two bound
 * seconds into frames exactly as `labExtendFrames` does here, Python's round
 * on seconds x fps (ComfyMathExpression `round(a * b)`), and its mask node
 * (`LTXVSetAudioVideoMaskByTime`, whose placement rule lib/lab/lab-retake.ts states)
 * starts the generated stretch at the context's end:
 *
 *   C = round(contextSeconds x fps)  must be 8n+1: the window's first latent
 *       frame is one picture, every later one eight, so the new frames start
 *       on a latent boundary exactly when the context is 1 + 8k frames;
 *   M = round(extendSeconds x fps)   must be a multiple of 8, so the window
 *       (C + M) is 8n+1 frames and the output (N + M) keeps the clip's grid;
 *   held sound: audio latents [0, round(contextSeconds x 25)); the rest of the
 *       window's sound is generated.
 *
 * THE RULES ARE THE VENDOR'S, refused in plain sentences:
 *  - Lightricks' hosted Extend API (docs.ltx.io api-reference
 *    async-video-generation/submit-extend, read 2026-11-20): add at least 2 s
 *    and at most 20 s; read at most 20 s of context; context plus extension at
 *    most 505 frames at the input's fps; an input of at least 73 frames;
 *  - the model's grid: the context 8n+1 frames, the extension a multiple of 8,
 *    both sides multiples of 32 (the window is encoded at the clip's own size);
 *  - Lightricks' long-video windowing (LTX-2 main, ltx_pipelines/chunks/
 *    layout.py): a carried context of at least 17 frames (three latent frames);
 *  - the model: one pass reads the context and the new seconds together, and
 *    20 s is where LTX 2.5's temporal position aliases (`LTX25_MAX_SECONDS`);
 *  - the Spark: the window is one full-size pass, held to the retake's
 *    measured ceiling, and the clip and the new seconds are held whole as
 *    pictures, held to the longest full-size take the Spark has held (below).
 */

/** The hosted API's bounds. */
export const LAB_EXTEND_MIN_SECONDS = 2;
export const LAB_EXTEND_MAX_SECONDS = 20;
export const LAB_EXTEND_MAX_CONTEXT_SECONDS = 20;
export const LAB_EXTEND_MAX_WINDOW_FRAMES = 505;
export const LAB_EXTEND_MIN_INPUT_FRAMES = 73;
/** Lightricks' chunk carry: at least three latent frames, (3 - 1) x 8 + 1 (ltx_pipelines/chunks/layout.py). */
export const LAB_EXTEND_MIN_CONTEXT_FRAMES = 17;
/** The model: one pass over the window. */
export const LAB_EXTEND_MAX_WINDOW_SECONDS = LTX25_MAX_SECONDS;
/** Seconds bound into the graph must name whole frames to within this much of a frame. */
export const LAB_EXTEND_WHOLE_FRAME_TOLERANCE = 0.01;
export const LAB_EXTEND_STEPS = LAB_RETAKE_STEPS;

/**
 * THE CEILING, ON THE WINDOW: one extend is one full-size pass over the
 * context and the new seconds, the same kind of pass a retake makes over its
 * whole clip, so it is held to the same measured bound (99,960 positions, a
 * 16 s 385-frame 1920x1088 window; lib/lab/lab-retake.ts records the Runs).
 */
export const LAB_EXTEND_MAX_LATENT_POSITIONS = LAB_RETAKE_MAX_LATENT_POSITIONS;
/**
 * THE PICTURES HELD: unlike a retake, the clip itself never enters the model,
 * so its length is not bounded by the pass; but ComfyUI decodes it whole into
 * memory, and the join holds it again beside the new frames. So the clip and
 * the new seconds together are held to the frames-at-size the Spark's longest
 * full-size Lab take decoded and saved: 385 frames at 1920x1088 (Lab Run
 * 09204b8b, the same Run the pass ceiling rests on).
 */
export const LAB_EXTEND_MAX_HELD_PIXEL_FRAMES = 385 * 1920 * 1088;
export const LAB_EXTEND_CEILING_NOTE =
  "One extend is one full-size pass over the context and the new seconds: 99,960 positions is a 16 s 1920x1088 window, the full-size stage-2 pass three finished distilled Lab Runs made on the Spark (09204b8b on these INT8 weights), measured at three steps; an extend runs eight there, and holds the whole clip and its output as pictures besides (bounded to the 385 frames at 1920x1088 that Run held), so watch its first Run near the top of the range.";

/** The two samplers the Lab offers here; House is the sampler of the Lightricks pipeline whose carry this is. */
export const LAB_EXTEND_SAMPLERS = Object.freeze([
  Object.freeze({ id: "euler_ancestral", label: "House · euler_ancestral (Lightricks' DistilledPipeline samples a 2.5 checkpoint so, and owns the long-video carry)" }),
  Object.freeze({ id: "euler", label: "euler (Lightricks' RetakePipeline: a plain Euler loop)" }),
]);

export interface LabExtendClip {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps: number;
  readonly hasAudio: boolean;
}

/** What the artist asks for: how much of the clip is read and how much is added. Unchecked until `planLabExtend` reads it. */
export interface LabExtendAsk {
  readonly contextSeconds: unknown;
  readonly extendSeconds: unknown;
}

/** One place a choice may sit: a whole number of frames on the model's grid, and its seconds as the page binds them. */
export interface LabExtendStop {
  readonly frames: number;
  readonly seconds: number;
}

export interface LabExtendPlan {
  readonly clip: LabExtendClip & { readonly seconds: number };
  /** The clip's last frames, read and held. */
  readonly context: { readonly frames: number; readonly seconds: number; readonly firstFrame: number; readonly lastFrame: number; readonly latentFrames: number };
  /** The new frames, generated after the clip's last. */
  readonly added: { readonly frames: number; readonly seconds: number; readonly latentFrames: number };
  /** The one pass: the context and the new frames together. */
  readonly window: { readonly frames: number; readonly seconds: number; readonly latentFrames: number; readonly positions: number };
  /** The file: the clip's own frames and sound, then the new ones. */
  readonly output: { readonly frames: number; readonly seconds: number };
  /**
   * The window's sound: the mask holds its first `heldLatents` audio latents (25 a second) and generates the rest,
   * through `encodeSeconds`, the window's seconds padded at the end to whole 4096-sample blocks at 44.1 kHz plus one.
   */
  readonly audio: { readonly heldLatents: number; readonly heldSeconds: number; readonly encodeSeconds: number };
}

const plural = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
const fpsWords = (fps: number) => `${Number(fps.toFixed(3))} fps`;
const latentsPerFrame = (clip: Pick<LabExtendClip, "width" | "height">) => (clip.width / LAB_RETAKE_SIZE_QUANTUM) * (clip.height / LAB_RETAKE_SIZE_QUANTUM);

/**
 * THE WINDOW'S SOUND, PADDED (revised 2026-11-20 after Extend measurement 1). ComfyUI's VAEEncodeAudio resamples
 * the sound to 44.1 kHz and crops it to whole 4096-sample blocks, CENTRED, so up to 46 ms came off the window's
 * START (27 ms on the measured 3.04 s + 5 s window): every audio latent then sat that much later than the mask node
 * assumes, and the new sound, taken off the decoded window's end, led its pictures. The graph now pads the window's
 * sound (the context's, then silence) at its END to whole blocks plus one, Retake's node 4007 expression on the
 * window's seconds (node 5019, `labRetakeAudioEncodeSeconds`, lib/lab/lab-retake.ts), so nothing comes off the start,
 * generates the padding's sound with the new seconds' (the mask's end is this length), and takes the new sound from
 * the context's end for the new seconds' length. These are the seconds node 5019 computes.
 */
export function labExtendAudioEncodeSeconds(contextSeconds: number, extendSeconds: number): number {
  return labRetakeAudioEncodeSeconds(contextSeconds + extendSeconds);
}

/** Seconds as frames, as the graph counts them (Python's round), and whether the seconds name a whole frame. */
export function labExtendFrames(seconds: number, fps: number): { readonly frames: number; readonly whole: boolean } {
  const exact = seconds * fps;
  const frames = labRetakeRoundHalfEven(exact);
  return { frames, whole: Math.abs(exact - frames) <= LAB_EXTEND_WHOLE_FRAME_TOLERANCE };
}

/** The fewest frames an extension may add on this clip: a multiple of 8 that is at least 2 s. */
export function labExtendMinimumFrames(fps: number): number {
  return Math.max(1, Math.ceil((LAB_EXTEND_MIN_SECONDS * fps - 1e-9) / LAB_RETAKE_FRAME_STRIDE)) * LAB_RETAKE_FRAME_STRIDE;
}

const stop = (frames: number, fps: number): LabExtendStop => Object.freeze({ frames, seconds: labRetakeSecondsAt(frames, fps) });

/** Why this clip cannot be extended at all, or null. Independent of the two choices. */
export function labExtendClipRefusal(
  clip: LabExtendClip,
  heldBudget: number = LAB_EXTEND_MAX_HELD_PIXEL_FRAMES,
): string | null {
  if (!(Number.isFinite(clip.fps) && clip.fps > 0)) {
    return "This clip's frame rate could not be read, so no seconds can be added to it.";
  }
  if (!Number.isSafeInteger(clip.frames) || clip.frames < LAB_EXTEND_MIN_INPUT_FRAMES) {
    return `This clip has ${plural(clip.frames, "frame")}; Extend needs at least ${LAB_EXTEND_MIN_INPUT_FRAMES}, as Lightricks' own Extend does (about ${Number((LAB_EXTEND_MIN_INPUT_FRAMES / clip.fps).toFixed(1))} s at ${fpsWords(clip.fps)}).`;
  }
  if (clip.width % LAB_RETAKE_SIZE_QUANTUM !== 0 || clip.height % LAB_RETAKE_SIZE_QUANTUM !== 0) {
    const fit = (side: number) => Math.floor(side / LAB_RETAKE_SIZE_QUANTUM) * LAB_RETAKE_SIZE_QUANTUM;
    return `This clip is ${clip.width}x${clip.height}. LTX encodes pictures on a 32-pixel grid and the new seconds are made at the clip's own size, so both sides must be multiples of 32 (${fit(clip.width)}x${fit(clip.height)} would fit); crop it first. Every Lab take already has such a size.`;
  }
  if (clip.width * clip.height > LAB_RETAKE_MAX_PIXELS) {
    return `This clip is ${clip.width}x${clip.height}, more than the 1920x1088 the Spark renders at full size; Extend makes the new seconds at the clip's own size.`;
  }
  const least = labExtendMinimumFrames(clip.fps);
  if ((clip.frames + least) * clip.width * clip.height > heldBudget) {
    return `This clip is ${plural(clip.frames, "frame")} at ${clip.width}x${clip.height}. Extend holds the clip and the new seconds whole as pictures, and the Lab holds that to the 385 frames at 1920x1088 the Spark's longest full-size Lab take held; even the shortest extension (${plural(least, "frame")}) would pass it. Use a shorter clip.`;
  }
  return null;
}

/**
 * Where the page's two handles may sit, each choice on its own bounds: the
 * context in 8n+1 frames from 17 up to the clip's length, 20 s and 505 frames
 * less the shortest extension; the extension in multiples of 8 frames from 2 s
 * to 20 s. Whether a PAIR fits together (505 frames, 20 s, the pass and the
 * pictures held) is the plan's to say.
 */
export function labExtendGrid(clip: LabExtendClip): { readonly contexts: readonly LabExtendStop[]; readonly extensions: readonly LabExtendStop[] } {
  if (labExtendClipRefusal(clip, Number.POSITIVE_INFINITY)) return { contexts: [], extensions: [] };
  const least = labExtendMinimumFrames(clip.fps);
  const contexts: LabExtendStop[] = [];
  for (let frames = LAB_EXTEND_MIN_CONTEXT_FRAMES; frames <= clip.frames; frames += LAB_RETAKE_FRAME_STRIDE) {
    if (frames / clip.fps > LAB_EXTEND_MAX_CONTEXT_SECONDS + 1e-9 || frames + least > LAB_EXTEND_MAX_WINDOW_FRAMES) break;
    contexts.push(stop(frames, clip.fps));
  }
  const extensions: LabExtendStop[] = [];
  for (let frames = least; frames / clip.fps <= LAB_EXTEND_MAX_SECONDS + 1e-9; frames += LAB_RETAKE_FRAME_STRIDE) {
    if (frames + LAB_EXTEND_MIN_CONTEXT_FRAMES > LAB_EXTEND_MAX_WINDOW_FRAMES) break;
    extensions.push(stop(frames, clip.fps));
  }
  return { contexts: Object.freeze(contexts), extensions: Object.freeze(extensions) };
}

/**
 * THE PLAN: the clip's own rules, then the two choices', then exactly which
 * frames are read, which are made and what the file will be. A refusal names
 * the rule in a plain sentence; nothing is clamped or moved for the artist.
 */
export function planLabExtend(
  clip: LabExtendClip,
  ask: LabExtendAsk,
  ceiling: number = LAB_EXTEND_MAX_LATENT_POSITIONS,
  heldBudget: number = LAB_EXTEND_MAX_HELD_PIXEL_FRAMES,
): { readonly plan: LabExtendPlan } | { readonly refusal: string } {
  const clipRefusal = labExtendClipRefusal(clip, heldBudget);
  if (clipRefusal) return { refusal: clipRefusal };
  const { contextSeconds, extendSeconds } = ask;
  if (typeof contextSeconds !== "number" || !Number.isFinite(contextSeconds) || typeof extendSeconds !== "number" || !Number.isFinite(extendSeconds)) {
    return { refusal: "Choose how many seconds to add and how much of the clip to read, in seconds." };
  }
  const fps = clip.fps;
  const stride = LAB_RETAKE_FRAME_STRIDE;
  const notWhole = (what: string, seconds: number) =>
    `${what} of ${seconds} s is ${Number((seconds * fps).toFixed(3))} frames at ${fpsWords(fps)}, not a whole number of frames; send the seconds of whole frames, as the page does.`;

  const added = labExtendFrames(extendSeconds, fps);
  if (!added.whole) return { refusal: notWhole("An extension", extendSeconds) };
  const M = added.frames;
  if (M % stride !== 0) {
    const lower = Math.floor(M / stride) * stride;
    const upper = lower + stride;
    return { refusal: `LTX adds pictures eight frames at a time: ${plural(M, "frame")} (${labRetakeSecondsWords(M / fps)}) is not a multiple of 8; ${lower} or ${upper} frames (${labRetakeSecondsWords(lower / fps)} or ${labRetakeSecondsWords(upper / fps)}) would be.` };
  }
  if (M / fps < LAB_EXTEND_MIN_SECONDS - 1e-9) {
    return { refusal: `Extend adds at least ${LAB_EXTEND_MIN_SECONDS} s, as Lightricks' own Extend does; ${plural(M, "frame")} is ${labRetakeSecondsWords(M / fps)}. The shortest on this clip is ${labExtendMinimumFrames(fps)} frames (${labRetakeSecondsWords(labExtendMinimumFrames(fps) / fps)}).` };
  }
  if (M / fps > LAB_EXTEND_MAX_SECONDS + 1e-9) {
    return { refusal: `Extend adds at most ${LAB_EXTEND_MAX_SECONDS} s, as Lightricks' own Extend does; ${labRetakeSecondsWords(M / fps)} was asked.` };
  }

  const read = labExtendFrames(contextSeconds, fps);
  if (!read.whole) return { refusal: notWhole("A context", contextSeconds) };
  const C = read.frames;
  if (C < LAB_EXTEND_MIN_CONTEXT_FRAMES) {
    return { refusal: `The context must be at least ${LAB_EXTEND_MIN_CONTEXT_FRAMES} frames (three latent frames), the least Lightricks' own long-video windowing carries into its next window; ${plural(C, "frame")} was asked.` };
  }
  if ((C - 1) % stride !== 0) {
    const lower = Math.floor((C - 1) / stride) * stride + 1;
    const upper = lower + stride;
    return { refusal: `LTX reads a clip in 8n+1 frames, so the context is one frame plus a multiple of 8: ${plural(C, "frame")} is not; ${lower} or ${upper} frames (${labRetakeSecondsWords(lower / fps)} or ${labRetakeSecondsWords(upper / fps)}) would be.` };
  }
  if (C > clip.frames) {
    return { refusal: `The context is ${plural(C, "frame")} (${labRetakeSecondsWords(C / fps)}), longer than the clip's ${plural(clip.frames, "frame")} (${labRetakeSecondsWords(clip.frames / fps)}); it is read from inside the clip.` };
  }
  if (C / fps > LAB_EXTEND_MAX_CONTEXT_SECONDS + 1e-9) {
    return { refusal: `Extend reads at most ${LAB_EXTEND_MAX_CONTEXT_SECONDS} s of context, as Lightricks' own Extend does; ${labRetakeSecondsWords(C / fps)} was asked.` };
  }

  const W = C + M;
  if (W > LAB_EXTEND_MAX_WINDOW_FRAMES) {
    return { refusal: `The context and the new seconds together are ${plural(W, "frame")}; Lightricks' own Extend holds them to ${LAB_EXTEND_MAX_WINDOW_FRAMES} (${labRetakeSecondsWords(LAB_EXTEND_MAX_WINDOW_FRAMES / fps)} at ${fpsWords(fps)}). Read less of the clip or add less.` };
  }
  if (W / fps > LAB_EXTEND_MAX_WINDOW_SECONDS + 1e-9) {
    return { refusal: `One pass reads the context and the new seconds together, ${labRetakeSecondsWords(W / fps)} here, and LTX 2.5 tells frames apart only up to ${LAB_EXTEND_MAX_WINDOW_SECONDS} s (past it the model's time position repeats). Read less of the clip or add less.` };
  }
  const latentFrames = labRetakeLatentFrames(W);
  const positions = latentsPerFrame(clip) * latentFrames;
  if (positions > ceiling) {
    return { refusal: `One pass reads the context and the new seconds at the clip's own size: ${positions.toLocaleString("en-US")} latent positions (${clip.width}x${clip.height}, ${plural(W, "frame")}), past the ${ceiling.toLocaleString("en-US")} the Spark has finished at full size. Read less of the clip or add less.` };
  }
  if ((clip.frames + M) * clip.width * clip.height > heldBudget) {
    return { refusal: `Extend holds the clip and the new seconds whole as pictures, ${plural(clip.frames + M, "frame")} at ${clip.width}x${clip.height} here, and the Lab holds that to the 385 frames at 1920x1088 the Spark's longest full-size Lab take held. Add less, or use a shorter clip.` };
  }

  const heldLatents = labRetakeRoundHalfEven(contextSeconds * LAB_RETAKE_AUDIO_LATENTS_PER_SECOND);
  return {
    plan: Object.freeze({
      clip: Object.freeze({ ...clip, seconds: clip.frames / fps }),
      context: Object.freeze({ frames: C, seconds: C / fps, firstFrame: clip.frames - C, lastFrame: clip.frames - 1, latentFrames: labRetakeLatentFrames(C) }),
      added: Object.freeze({ frames: M, seconds: M / fps, latentFrames: M / stride }),
      window: Object.freeze({ frames: W, seconds: W / fps, latentFrames, positions }),
      output: Object.freeze({ frames: clip.frames + M, seconds: (clip.frames + M) / fps }),
      audio: Object.freeze({ heldLatents, heldSeconds: heldLatents / LAB_RETAKE_AUDIO_LATENTS_PER_SECOND, encodeSeconds: labExtendAudioEncodeSeconds(contextSeconds, extendSeconds) }),
    }),
  };
}

/**
 * THE CONTEXT THE HOSTED API READS WHEN NONE IS GIVEN: "as much of the input
 * video as fits". The longest context on the grid that the plan admits beside
 * this extension, or null when none does. The page offers it as the starting
 * place; it is sent as an explicit value, never filled in at the door.
 */
export function labExtendLargestContext(
  clip: LabExtendClip,
  extendFrames: number,
  ceiling: number = LAB_EXTEND_MAX_LATENT_POSITIONS,
  heldBudget: number = LAB_EXTEND_MAX_HELD_PIXEL_FRAMES,
): LabExtendStop | null {
  const extendSeconds = labRetakeSecondsAt(extendFrames, clip.fps);
  const contexts = labExtendGrid(clip).contexts;
  for (let index = contexts.length - 1; index >= 0; index -= 1) {
    if ("plan" in planLabExtend(clip, { contextSeconds: contexts[index].seconds, extendSeconds }, ceiling, heldBudget)) return contexts[index];
  }
  return null;
}

/** The plan in one sentence, as the page and the plan route say it. */
export function labExtendPlanWords(plan: LabExtendPlan): string {
  return `Reads the clip's last ${labRetakeSecondsWords(plan.context.seconds)} (frames ${plan.context.firstFrame}-${plan.context.lastFrame}, ${plural(plan.context.frames, "frame")}) and adds ${labRetakeSecondsWords(plan.added.seconds)} (${plural(plan.added.frames, "new frame")}), pictures and sound, in one ${LAB_EXTEND_STEPS}-step pass over ${plural(plan.window.frames, "frame")} at ${plan.clip.width}x${plan.clip.height} (${plan.window.positions.toLocaleString("en-US")} latent positions). The file is the clip's own frames and sound, then the new ones: ${plural(plan.output.frames, "frame")}, ${labRetakeSecondsWords(plan.output.seconds)}.`;
}

/**
 * THE EXACT REQUEST Render sends (POST /api/lab/runs): the closed Lab intent
 * and nothing else. The words are bound as typed; the two choices and the
 * levers are slot values the receipt records.
 */
export function labExtendRunRequest(input: {
  readonly packageId: string;
  readonly revisionId: string;
  readonly prompt: string;
  readonly inputSha256: string;
  readonly contextSeconds: number;
  readonly extendSeconds: number;
  readonly sampler: string;
  readonly saveCrf: number;
  readonly bitDepth: number;
  readonly seed: number;
}) {
  return {
    mode: "extend" as const,
    packageId: input.packageId,
    expectedRevision: input.revisionId,
    prompt: input.prompt,
    negativePrompt: null,
    inputs: [input.inputSha256],
    slotValues: {
      contextSeconds: input.contextSeconds,
      extendSeconds: input.extendSeconds,
      sampler: input.sampler,
      saveCrf: input.saveCrf,
      bitDepth: input.bitDepth,
    },
    seeds: [input.seed],
  };
}
