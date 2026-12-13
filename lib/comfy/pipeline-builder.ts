import {
  LTX25_I2V,
  LTX_COLOUR_STABILISER_STRENGTH,
  QWEN_EDIT,
  Z_IMAGE,
} from "./pipeline-controls";
import { type LtxPackageId } from "./ltx-package-selection";

/**
 * Patch the Z-Image / WAN templates per shot. Pure (no I/O) so it can be unit
 * tested; the render route loads the template JSON and passes it in.
 */
type ComfyNode = {
  inputs: Record<string, unknown>;
  class_type: string;
  _meta?: { title?: string };
};
export type ComfyGraph = Record<string, ComfyNode>;

function clone(wf: unknown): ComfyGraph {
  return JSON.parse(JSON.stringify(wf)) as ComfyGraph;
}

function set(
  g: ComfyGraph,
  ctrl: { id: string; input: string },
  value: unknown,
) {
  const node = g[ctrl.id];
  if (!node) throw new Error(`Template is missing expected node "${ctrl.id}".`);
  node.inputs[ctrl.input] = value;
}

/**
 * Rewire an LTX joint-AV graph to VIDEO-ONLY. LTX-2.3's generated soundtrack is
 * sometimes noisy, so the preserved legacy managed lane can explicitly trade its
 * generated audio for a cleaner, lower-memory preview. A project song replaces
 * clip audio at export; without a song, current exports preserve clip audio.
 * Dropping audio tokens also lowers the SamplerCustomAdvanced peak VRAM (the OOM
 * class).
 *
 * The graph builds audio in parallel: EmptyLatentAudio → ConcatAVLatent(video+
 * audio) → Sampler → SeparateAVLatent → {video → …decode, audio → AudioVAEDecode}
 * → CreateVideo(images+audio). This bypasses the audio side: the sampler runs on
 * the pure video latent, CreateVideo loses its audio input, and the now-orphaned
 * audio nodes (incl. the audio VAE loader) are deleted so nothing audio-related
 * even loads.
 *
 * The video half is rewired by REDIRECTING every consumer of SeparateAVLatent's
 * video output (index 0) to the sampler output directly — NOT by pointing the
 * decoder at the sampler. That distinction matters: in the IC-LoRA graphs
 * (Ingredients, Deblur, Water…) an LTXVCropGuides node sits on that video output
 * and crops the reference-sheet GUIDE frames back off after sampling. Hard-wiring
 * the decoder to the sampler skipped CropGuides, leaving the guide frames in the
 * decoded video — which ~doubled the clip length (a 5s bucket rendered ~10s with
 * the sheet baked in; the 2026-07-08 bug). With audio gone the sampler output is
 * already pure video, so feeding CropGuides (or the decoder, for plain i2v)
 * directly is exact. Discovers nodes by class_type — resilient to id renumbering.
 * No-op if the audio chain isn't present. Pure (mutates the passed clone).
 */
function stripLtxAudio(g: ComfyGraph): void {
  const find = (ct: string) => Object.keys(g).find((k) => g[k]?.class_type === ct);
  const concat = find("LTXVConcatAVLatent");
  const sampler = find("SamplerCustomAdvanced");
  // LTX 2.3 templates use the LTXVideo pack's LTXVTiledVAEDecode; LTX 2.5 graphs
  // use core VAEDecodeTiled. Matching only the former made this silently no-op on
  // every 2.5 graph — the render succeeded, the audio branch stayed, and every
  // "video-only" path quietly produced joint AV at a higher sampler peak.
  const decode = find("LTXVTiledVAEDecode") ?? find("VAEDecodeTiled");
  if (!concat && !sampler && !decode) return; // not an AV graph at all — nothing to strip
  if (!concat || !sampler || !decode) {
    // A PARTIAL audio chain means the graph changed shape in a way this rewrite
    // does not understand. Failing loudly beats returning a graph that looks
    // stripped and is not: the caller asked for video-only and would ship audio.
    throw new Error(
      "stripLtxAudio: partial LTX audio chain "
      + `(concat=${concat ?? "none"}, sampler=${sampler ?? "none"}, decode=${decode ?? "none"}). `
      + "Refusing to return a graph that looks video-only but is not.",
    );
  }
  const videoLatent = g[concat].inputs.video_latent; // e.g. ['5012', 2] (guide) or ['3159', 0]
  g[sampler].inputs.latent_image = videoLatent; // sample the video latent alone
  // Redirect the separator's VIDEO output (0) consumers to the sampler — preserves
  // LTXVCropGuides where present (see doc comment). Every AV template puts video on
  // SeparateAVLatent output 0, audio on 1.
  const separate = find("LTXVSeparateAVLatent");
  if (separate) {
    for (const id of Object.keys(g)) {
      const inputs = g[id]?.inputs;
      if (!inputs) continue;
      for (const key of Object.keys(inputs)) {
        const v = inputs[key];
        if (Array.isArray(v) && v[0] === separate && v[1] === 0) inputs[key] = [sampler, 0];
      }
    }
  } else {
    g[decode].inputs.latents = [sampler, 0]; // no separator (shouldn't happen) — decode direct
  }
  const createVideo = find("CreateVideo");
  if (createVideo) delete g[createVideo].inputs.audio; // silent CreateVideo
  // Delete the orphaned audio subgraph so the audio VAE never loads.
  for (const ct of [
    "LTXVEmptyLatentAudio",
    "LTXVConcatAVLatent",
    "LTXVSeparateAVLatent",
    "LTXVAudioVAEDecode",
    "LTXVAudioVAELoader",
  ]) {
    const id = find(ct);
    if (id) delete g[id];
  }
}

export interface KeyframeParams {
  prompt: string;
  seed: number;
  width: number;
  height: number;
  outputPrefix: string;
}

/** Stage 1: Z-Image Turbo — text → keyframe image. */
export function buildKeyframe(template: unknown, p: KeyframeParams): ComfyGraph {
  const g = clone(template);
  set(g, Z_IMAGE.prompt, p.prompt);
  set(g, Z_IMAGE.seed, p.seed);
  set(g, Z_IMAGE.width, p.width);
  set(g, Z_IMAGE.height, p.height);
  set(g, Z_IMAGE.outputPrefix, p.outputPrefix);
  return g;
}

export interface QwenKeyframeParams {
  prompt: string;
  seed: number;
  width: number;
  height: number;
  outputPrefix: string;
  /** Bare ComfyUI input filename of the character reference image (identity). */
  referenceImageName: string;
  negativePrompt?: string;
}

/**
 * Reference-identity keyframe via Qwen-Image-Edit 2511 — the training-free
 * identity lock. The character's reference image drives image1 on the
 * TextEncodeQwenImageEditPlus node so the SAME face composes into the new scene
 * described by `prompt`. Pure (patches a clone of the qwen-image-edit template).
 *
 * NB: pose control here is TEXT-driven (describe the pose in `prompt`) — feeding a
 * pose FIGURE as image2 was tested and does NOT transfer the pose (Qwen keeps
 * identity but ignores the figure's pose). Body-MOTION control is LTX's job (union-pose).
 */
export function buildQwenKeyframe(template: unknown, p: QwenKeyframeParams): ComfyGraph {
  const g = clone(template);
  set(g, QWEN_EDIT.prompt, p.prompt);
  set(g, QWEN_EDIT.seed, p.seed);
  set(g, QWEN_EDIT.width, p.width);
  set(g, QWEN_EDIT.height, p.height);
  set(g, QWEN_EDIT.outputPrefix, p.outputPrefix);
  set(g, QWEN_EDIT.referenceImage, p.referenceImageName);
  if (p.negativePrompt !== undefined) set(g, QWEN_EDIT.negativePrompt, p.negativePrompt);
  return g;
}

/** Where to splice the LoRA: the model source node and the node that consumes it. */

/** Regional edit: inpaint the masked region of an image with the Z-Image model. */

/** Regional edit with SAM3 auto-masking: segment `segText` by text, then inpaint. */

/** Stage 2: WAN 2.2 S2V — keyframe + audio → animated clip. */

export interface LtxClipParams {
  prompt: string;
  negativePrompt?: string;
  seed: number;
  /**
   * 8n+1 frame count, for packages that take one (LTX 2.3).
   * IGNORED by LTX 2.5, whose graph derives its own frame count from
   * `durationSeconds` × `fps` — see `ltxLengthKind`.
   */
  frames: number;
  /** Take length in seconds. Required by LTX 2.5; unused by 2.3's fixed take. */
  durationSeconds?: number;
  /** Frames per second. LTX 2.5 uses it for conditioning AND its frame math. */
  fps?: number;
  width: number; // /32
  height: number; // /32
  referenceImageName: string;
  outputPrefix: string;
  /** Render VIDEO-ONLY (rewire the joint-audio branch out). Default false keeps
   *  the template's joint AV so pre-feature callers are byte-identical. */
  videoOnly?: boolean;
  /**
   * Which package's node-id map to patch. Defaults to LTX 2.3 so existing callers
   * are unchanged. Passing the wrong id is caught by `set()`, which throws on a
   * missing node — the two id spaces are disjoint precisely so a mismatch is loud.
   */
  packageId?: LtxPackageId;
  /** LTX 2.5 only: how firmly the keyframe governs the take. Template default when absent. */
  keyframeStrength?: number | null;
  /** LTX 2.5 only: keyframe pre-conditioning compression. Template default when absent. */
  inputCompression?: number | null;
}

/** "Cinematic" clip: LTX-2.3 22B distilled — keyframe → hero take (joint AV). */
export function buildLtxClip(template: unknown, p: LtxClipParams): ComfyGraph {
  const packageId = p.packageId ?? "ltx25-i2v";
  const C = LTX25_I2V;
  const g = clone(template);
  // The fp8↔nvfp4 swap is a 2.3-only axis: LTX 2.5 publishes no fp8 build at all,
  // and its nvfp4 is distilled-only, so there is nothing to swap between. Running
  // the swap on a 2.5 graph would look for a checkpoint node that does not exist.
  if (p.videoOnly) stripLtxAudio(g);
  set(g, C.prompt, p.prompt);
  if (p.negativePrompt != null) set(g, C.negativePrompt, p.negativePrompt);
  set(g, C.seed, p.seed);
  // The graph owns its own frame math (ComfyMathExpression: 1 + floor(fps*s/8)*8),
  // so the app supplies intent — seconds and fps — and never a frame count.
  // Writing frames here would be impossible (no such slot) and would duplicate
  // logic the graph already enforces, which is exactly how the two drift apart.
  if (p.durationSeconds != null) set(g, LTX25_I2V.durationSeconds, p.durationSeconds);
  if (p.fps != null) set(g, LTX25_I2V.fps, p.fps);
  // Craft dials. Absent means "leave the blueprint's own value" rather than
  // "write a default" — the template is the source of truth for its defaults,
  // and re-declaring them here would create a second place to keep in sync.
  if (p.keyframeStrength != null) set(g, LTX25_I2V.keyframeStrength, p.keyframeStrength);
  if (p.inputCompression != null) set(g, LTX25_I2V.inputCompression, p.inputCompression);
  set(g, C.width, p.width);
  set(g, C.height, p.height);
  set(g, C.referenceImage, p.referenceImageName);
  set(g, C.outputPrefix, p.outputPrefix);
  // Color anchoring — same constant transform that killed WAN S2V's tone
  // breathing: align the take's palette to its OWN reference keyframe
  // (uniform stats; per_frame couples background tone to subject motion).
  // Receipts (2026-07-05): unanchored balanced LTX takes drifted to
  // color_spread 12.74 / jump 9.85 vs the ~2-3 acceptable floor.
  g["ltx_cstab"] = {
    class_type: "ColorTransfer",
    inputs: {
      image_target: [C.imagesOut, 0],
      image_ref: [C.referenceImage.id, 0],
      method: "mkl_lab",
      source_stats: "uniform",
      strength: LTX_COLOUR_STABILISER_STRENGTH,
    },
  };
  set(g, C.createVideoImages, ["ltx_cstab", 0]);
  return g;
}

/** "Motion" clip: WAN 2.2 TI2V-5B — keyframe → video (no audio, light/fast). */
