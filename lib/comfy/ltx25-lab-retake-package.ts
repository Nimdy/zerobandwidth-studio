import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * RETAKE A STRETCH (2026-11-20): regenerate ONE time range of an existing clip,
 * its pictures, its sound or both, and keep the rest of it.
 *
 * Owner, 2026-11-20: "we should be able to do anything LTX 2.5 says it can do
 * even if api or not... if its api and not a pipeline we need to build it as
 * feature for this studio... build it in the lab first... and then we can wire
 * it later". Lightricks' hosted API has Retake (`ltx-2-3-pro` only; a section of
 * at least 2 s, at least 2 s of clip after its start, at most 505 frames; an
 * input of at least 73 frames; modes replace_audio, replace_video and
 * replace_audio_and_video). The open-source 2.5 release ships no ComfyUI retake
 * example (ComfyUI-LTXVideo example_workflows/2.5 has none, read 2026-11-20), so
 * this graph is built from installed nodes. A LAB-ONLY package, DGX Spark only:
 * the Lab's mode registry (`retake`) offers it, and nothing in the shot
 * resolver, `CANDIDATE_RECIPES` or `ACCEPTED_LTX_PACKAGE_IDS` names it
 * (tests/lab-package-not-shot-selectable.test.mjs). The editor's Range Retake
 * is wired later, on the owner's word.
 *
 * ## The method, and where it was read
 *
 * Lightricks' own reference is `RetakePipeline`, read twice: the copy installed
 * on the Spark (ltx-pipelines 1.3.0, LTX-2 at a95ab85, the editable install in
 * ~/work/zb-studio/trainers/ltx-trainer's venv) and upstream main at daa6b16f
 * (2026-11-19), packages/ltx-pipelines/src/ltx_pipelines/retake.py and
 * docs/pipelines.md section 8. Both do the same thing: encode the WHOLE
 * source clip's pictures and sound to latents, mark the regenerated region
 * with a `TemporalRegionMask` (ltx_core/conditioning/types/noise_mask_cond.py:
 * denoise mask 1 on every token that overlaps [start, end), 0 elsewhere) on
 * each modality that is retaken and freeze the other, sample ONE pass at the
 * clip's own size on the distilled transformer with `DISTILLED_SIGMAS` (the
 * 8-step ladder, a plain Euler loop, no guidance; the CLI always builds it
 * distilled), and decode. The CLI refuses a clip whose frame count is not
 * 8n+1 or whose sides are not multiples of 32. There is no second stage, no
 * upscaler and no pixel blend: the Python pipeline decodes the whole latent.
 * The two copies differ only in plumbing (main adds watermark markers to the
 * encode and names the silent-source path `scratch_audio`): a source with NO
 * sound gets sound generated over its whole length in both, whatever the
 * mode. This graph does not: it encodes silence of the clip's length (below)
 * and holds it outside the stretch, so a silent clip stays silent there.
 * The Python encode tiles at 768 (`TileSizeConfig.default()`); this graph
 * tiles as Lightricks' ComfyUI 2.5 inpaint graph does (below).
 *
 * ComfyUI-LTXVideo (220e1d4, 2026-10-20) ships the same mask as a node,
 * `LTXVSetAudioVideoMaskByTime` (latents.py): it sets the AV latent's
 * `noise_mask` to 1 inside the range and `mask_init_value` (0 here) outside,
 * per modality (`mask_video`, `mask_audio`). ComfyUI v0.45.0 honours that mask
 * the way the Python pipeline does: `KSamplerX0Inpaint` puts the source latent
 * back wherever the mask is 0 before every step and after it, and LTXAV's
 * `process_timestep` gives those tokens timestep 0, so they are clean context,
 * not noise (comfy/samplers.py, comfy/model_base.py LTXAV). Two differences
 * from the Python mask, both recorded rather than papered over:
 *
 *  - the node marks only the latent frames that lie WHOLLY inside the range
 *    (it rounds the start up and the end down to latent boundaries), where
 *    `TemporalRegionMask` marks every latent frame that overlaps it. On a
 *    range whose ends sit on latent boundaries the two mark the same frames.
 *    The Lab plan shows the exact frames regenerated (lib/lab/lab-retake.ts
 *    ports the node's arithmetic) and the page snaps the range to those
 *    boundaries, so what is asked is what is regenerated. For the sound the
 *    node marks round(start x 25) to round(end x 25) + 1 audio latents, one
 *    latent (40 ms) past the end;
 *  - the node also returns `video_latent_blend_coefficients` and
 *    `video_pixel_blend_coefficients` (a 0..1 ramp over `slope_len` latent
 *    frames either side of the range, interpolated to pixel frames). Nothing
 *    installed consumes them: the only example graphs that use the node
 *    (example_workflows/2.0/LTX-2_ICLoRA_All_Distilled*.json) leave both
 *    unconnected, and the Python pipeline has no blend. They are left
 *    unconnected here too, so pictures outside the range come from the decode
 *    of their own (exact, restored) latents: a VAE round trip of the source,
 *    not its bytes. Whether that round trip shows, and whether the seams jump,
 *    is the first measurement.
 *
 * ## The graph, node by node
 *
 *   4001 LoadVideo                  the staged source clip (slot sourceVideo)
 *   4002 GetVideoComponents         its frames, sound and frame rate
 *   4003 GetImageSize, 4004 ComfyMathExpression `a / b`, 4005 EmptyAudio
 *        (44.1 kHz stereo), 4006 AudioMerge `add`
 *                                   the clip's own sound, or silence of its
 *                                   length when it has none: Lightricks' own
 *                                   "Source Video" subgraph in
 *                                   LTX-2.5_V2V_TiledFusion_Upscale.json and the
 *                                   2.5 inpaint graph, copied node for node
 *   4010 UNETLoader                 the distilled INT8 transformer every Lab
 *                                   LTX 2.5 package loads
 *   4012/4013 VAELoader             the video and audio VAEs
 *   4014 CLIPLoader (ltxv)          Gemma INT8
 *   4020 CLIPTextEncode             the artist's words (slot prompt)
 *   4021 CLIPTextEncode ""          the empty negative, not a slot: CFG is 1
 *   4022 LTXVConditioning           at the clip's own frame rate
 *   4030 VAEEncodeTiled 512/64/500/64
 *                                   the clip's pictures to latents, with the
 *                                   tile settings Lightricks' 2.5 inpaint graph
 *                                   encodes a full-size source video with
 *   4007 ComfyMathExpression, 4008 EmptyAudio (44.1 kHz), 4009 AudioMerge
 *                                   THE SOUND PADDED AT ITS END to whole
 *                                   4096-sample blocks at 44.1 kHz (below)
 *   4031 VAEEncodeAudio             the padded sound to latents
 *   4032 LTXVConcatAVLatent         one AV latent
 *   4033 PrimitiveString            the mode (slot retakeMode), the hosted API's
 *                                   own three names
 *   4034/4035 StringContains        "video" / "audio" in the mode: mask_video,
 *                                   mask_audio
 *   4036 LTXVSetAudioVideoMaskByTime
 *                                   start_time / end_time (slots startSeconds,
 *                                   endSeconds), video_fps from the clip, masks
 *                                   1 inside, 0 outside, slope_len 3 (only the
 *                                   unused coefficients read it)
 *   4040 RandomNoise                (slot seed)
 *   4041 CFGGuider cfg 1            the distilled lanes' guider; at CFG 1 the
 *                                   negative branch is skipped, which is the
 *                                   Python pipeline's SimpleDenoiser
 *   4042 KSamplerSelect             (slot sampler) House `euler`, the Python
 *                                   pipeline's Euler loop; `euler_ancestral` is
 *                                   what Lightricks' ComfyUI single-stage
 *                                   distilled graphs sample with
 *   4043 ManualSigmas               DISTILLED_SIGMA_VALUES, token for token
 *   4044 SamplerCustomAdvanced      one pass, the whole clip, its own size
 *   4045 LTXVSeparateAVLatent
 *   4050 VAEDecodeTiled 512/64/64/16
 *                                   production's decode, as every Lab fork's
 *   4051 LTXVAudioVAEDecode, 4055 TrimAudioDuration
 *                                   the decoded sound, cut back to the clip's
 *                                   length (the padding off its end)
 *   4052/4053 ComfySwitchNode       ONE DEPARTURE FROM THE PYTHON PIPELINE: a
 *                                   modality that is NOT retaken is taken from
 *                                   the source itself, not decoded. Its latent
 *                                   comes back from the sampler exactly as it
 *                                   went in (mask 0 everywhere), so decoding it
 *                                   can only add VAE and vocoder loss. Both
 *                                   inputs are lazy, so the unused decode never
 *                                   runs.
 *   4054 CreateVideo                at the clip's own frame rate (slot bitDepth)
 *   9    SaveVideo                  h264 re-encode at a CRF (slot saveCrf, House
 *                                   23), the Lab forks' save form (slot
 *                                   outputPrefix)
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-lab-retake
 */

export const LTX25_LAB_RETAKE_PACKAGE_ID = "ltx25-lab-retake" as const;

/*
 * THE SOUND'S ENCODE CROP (revised 2026-11-20 after retake measurement 1). The first revision
 * (sha256 3ad45ec4..., Lab Runs 62c4ce0c, 9540699b, bc13ba95, 5e323f39) fed the clip's sound straight to
 * VAEEncodeAudio. ComfyUI's VAEEncodeAudio resamples to the VAE's `audio_sample_rate`, which the LTX audio VAE
 * leaves at the 44.1 kHz default, and `VAE.encode` then crops the sound to whole 4096-sample blocks, CENTRED
 * (comfy/sd.py `vae_encode_crop_pixels`, v0.45.0), so half the remainder came off the START: 2,000 samples
 * (45.35 ms) on that 5.013 s take. Every audio latent then sat 45 ms later in the source than the mask node
 * assumes, the decoded sound came back 4.949 s long (exactly 124 latents decoded, 232 AAC frames), and both sound
 * arms were 68-69 ms early against the pictures, before and after the stretch alike (log-band spectrogram,
 * 1 ms steps). The two sound arms agreed with EACH OTHER outside the stretch (0.998 before, 0.980 after), so the
 * sampler held the latents; what moved was the waveform around them. Lightricks' Python encodes the whole
 * waveform and crops nothing. This revision pads the sound at its END to whole blocks, plus one block so the causal
 * decode (4L - 3 mel frames, up to 30 ms short) still covers the clip (node 4007 is `labRetakeAudioEncodeSeconds`,
 * lib/lab/lab-retake.ts), so the crop takes nothing off its start, and trims the decoded sound back to the clip's
 * length (4055). The rest of the measured 68 ms (about 23 ms) is not explained
 * by the crop and is left for the next measurement to read; do not compensate it before it is measured.
 */
export const LTX25_LAB_RETAKE_SOURCE_SHA256 =
  "76d30e5b07644b7bb41a14163394753c311e5ed2333724de8a6f31708249b06b";

/** The Python reference this graph follows: Lightricks/LTX-2 at the commit it was read at. */
export const LTX25_LAB_RETAKE_REFERENCE_URL =
  "https://github.com/Lightricks/LTX-2/blob/daa6b16fc7f0f1628f2c9e36a303e3312b333cc6/packages/ltx-pipelines/src/ltx_pipelines/retake.py";

/*
 * The four files every distilled Lab LTX 2.5 package loads (the bytes the
 * Creative Lab IC-LoRA manifests pin, measured on the Spark), here with this
 * graph's node ids, in locator-ascending order (array order is part of the
 * hash).
 */
const MODEL_DEPENDENCIES: readonly WorkflowModelDependencyArtifact[] = Object.freeze([
  Object.freeze({
    role: "ltx-transformer" as const,
    locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
    byteLength: 21_504_034_224,
    sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
    uses: Object.freeze([Object.freeze({ nodeId: "4010", classType: "UNETLoader", input: "unet_name" })]),
  }),
  Object.freeze({
    role: "text-encoder" as const,
    locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
    byteLength: 15_372_969_374,
    sha256: "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f",
    uses: Object.freeze([Object.freeze({ nodeId: "4014", classType: "CLIPLoader", input: "clip_name" })]),
  }),
  Object.freeze({
    role: "audio-vae" as const,
    locator: "vae/ltx-2.5-audio-vae-bf16.safetensors",
    byteLength: 364_866_540,
    sha256: "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5",
    uses: Object.freeze([Object.freeze({ nodeId: "4013", classType: "VAELoader", input: "vae_name" })]),
  }),
  Object.freeze({
    role: "video-vae" as const,
    locator: "vae/ltx-2.5-video-vae-bf16.safetensors",
    byteLength: 1_472_223_346,
    sha256: "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3",
    uses: Object.freeze([Object.freeze({ nodeId: "4012", classType: "VAELoader", input: "vae_name" })]),
  }),
]);

export const LTX25_LAB_RETAKE_MODEL_MANIFEST_SHA256 =
  "f943d3b2079465aaefebe23820fb30c58cbc9c6bd011dc82c03fdf5d16906022";

export const LTX25_LAB_RETAKE_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: MODEL_DEPENDENCIES,
  manifestSha256: LTX25_LAB_RETAKE_MODEL_MANIFEST_SHA256,
});

const slot = (input: WorkflowDeclaredSlot): WorkflowDeclaredSlot => Object.freeze({ ...input, path: Object.freeze([...input.path]) });

export const LTX25_LAB_RETAKE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  slot({
    id: "sourceVideo",
    label: "Source clip",
    path: ["4001", "inputs", "file"],
    valueKind: "text",
    description: "Exact ComfyUI input selector for the hash-bound clip the retake regenerates a stretch of; its pictures and sound are encoded whole.",
  }),
  slot({
    id: "prompt",
    label: "Instruction",
    path: ["4020", "inputs", "text"],
    valueKind: "text",
    description: "The artist's words for the regenerated stretch, bound as typed (Lightricks' RetakePipeline: \"Text prompt describing the regenerated section\").",
  }),
  slot({
    id: "seed",
    label: "Seed",
    path: ["4040", "inputs", "noise_seed"],
    valueKind: "integer",
    description: "RandomNoise#4040, the one pass's noise.",
  }),
  slot({
    id: "startSeconds",
    label: "Stretch starts",
    path: ["4036", "inputs", "start_time"],
    valueKind: "number",
    description: "LTXVSetAudioVideoMaskByTime#4036 start_time, in seconds of the source clip. The node rounds it UP to the next latent-frame boundary for the pictures (round(start x fps), then the first latent frame that starts at or after it).",
  }),
  slot({
    id: "endSeconds",
    label: "Stretch ends",
    path: ["4036", "inputs", "end_time"],
    valueKind: "number",
    description: "LTXVSetAudioVideoMaskByTime#4036 end_time, in seconds of the source clip, exclusive. The node rounds it DOWN to a latent-frame boundary for the pictures; the sound's mask runs to round(end x 25) + 1 audio latents.",
  }),
  slot({
    id: "retakeMode",
    label: "What is retaken",
    path: ["4033", "inputs", "value"],
    valueKind: "text",
    description: "PrimitiveString#4033: replace_audio_and_video, replace_video or replace_audio (the hosted Retake API's names). StringContains#4034/#4035 read \"video\" and \"audio\" in it into the mask's mask_video and mask_audio, and the two switches #4052/#4053 take a modality that is not retaken from the source.",
  }),
  slot({
    id: "sampler",
    label: "Sampler",
    path: ["4042", "inputs", "sampler_name"],
    valueKind: "text",
    description: "KSamplerSelect#4042. House euler: Lightricks' RetakePipeline steps the distilled ladder with a plain Euler loop. euler_ancestral is what Lightricks' ComfyUI single-stage distilled graphs sample with. Unmeasured.",
  }),
  slot({
    id: "saveCrf",
    label: "Save quality (x264 CRF)",
    path: ["9", "inputs", "codec.encoding.crf"],
    valueKind: "number",
    description: "SaveVideo's H.264 re-encode CRF, the Lab forks' save form. 23 is x264's own default (what production's codec auto leaves it at); 12 is the Phase 1 master. 0 is refused: x264 lossless is High 4:4:4 Predictive, which browsers do not play.",
  }),
  slot({
    id: "bitDepth",
    label: "Bit depth",
    path: ["4054", "inputs", "bit_depth"],
    valueKind: "integer",
    description: "CreateVideo bit_depth. 10 writes yuv420p10le, H.264 High 10, which most browsers will not play inline.",
  }),
  slot({
    id: "outputPrefix",
    label: "Output prefix",
    path: ["9", "inputs", "filename_prefix"],
    valueKind: "text",
    description: "SaveVideo prefix; a Lab Run saves under video/lab/<runId>.",
  }),
]);

export const LTX25_LAB_RETAKE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "source-video",
    direction: "input" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    slotId: "sourceVideo",
    description: "Hash-bound source clip: its pictures and sound are encoded whole, and everything outside the stretch is held as it was.",
  }),
  Object.freeze({
    id: "generated-clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "The source clip at its own size, length and frame rate, with one stretch of its pictures, its sound or both regenerated from the words.",
  }),
]);

export const LTX25_LAB_RETAKE_PROVENANCE_LABEL =
  "Repository-built API graph for the R&D Lab, from installed nodes: Lightricks' RetakePipeline (LTX-2 ltx_pipelines/retake.py at daa6b16f) on ComfyUI-LTXVideo's LTXVSetAudioVideoMaskByTime, one distilled pass at the clip's own size, the untouched modality taken from the source. Start, end, mode, sampler, save CRF and bit depth are Declared Slots";
