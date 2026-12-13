import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * EXTEND A CLIP (2026-11-20): carry an existing clip on past its last frame,
 * new seconds of pictures and sound that continue it.
 *
 * Owner, 2026-11-20: "we should be able to do anything LTX 2.5 says it can do
 * even if api or not... if its api and not a pipeline we need to build it as
 * feature for this studio... build it in the lab first... and then we can wire
 * it later". Lightricks' hosted API has Extend (docs.ltx.io api-reference
 * async-video-generation/submit-extend, re-read 2026-11-20: `ltx-2-3-pro`
 * only; `duration` 2 to 20 s; `mode` start or end, end by default; `context`
 * at most 20 s, by default as much of the input as fits; context plus duration
 * at most 505 frames at the input's fps; an input of at least 73 frames;
 * output 1920x1080 or 1080x1920, other shapes center-cropped). The open-source
 * 2.5 release ships no Extend pipeline and no ComfyUI example for one. A
 * LAB-ONLY package, DGX Spark only: the Lab's mode registry (`extend`) offers
 * it, and nothing in the shot resolver, `CANDIDATE_RECIPES` or
 * `ACCEPTED_LTX_PACKAGE_IDS` names it (tests/lab-package-not-shot-selectable.
 * test.mjs). The editor's Extend is wired later, on the owner's word.
 *
 * ## The method, and where it was read
 *
 * Two candidates were read, and the one Lightricks uses on the 2.5
 * audio-video model was chosen.
 *
 * (a) CHOSEN: the Retake mechanism on a longer latent. Lightricks' own
 * long-video windowing does exactly this between windows: LTX-2 main at
 * daa6b16f (2026-11-19), packages/ltx-pipelines/src/ltx_pipelines/chunks/
 * operators.py `denoise_chunks`. After a window is denoised it slices the
 * TAIL of BOTH latents, video and audio (`_slice_latent_tail`), and the next
 * window starts from zero latents with that tail pinned at its start by
 * `VideoConditionByLatentIndex` and `AudioConditionByLatentIndex` at
 * `strength=1.0, latent_idx=0` (`_append_carry`), which (ltx_core/
 * conditioning/types/latent_cond.py) writes the clean tokens in and sets their
 * denoise mask to 1 - strength = 0: held context, the rest generated in one
 * pass. Decode then drops the carried frames (`_drop_video_overlap`) and keeps
 * the vocoded sound's TAIL to the kept frames (`_keep_vocoded_audio_tail`:
 * "Causal VAE decoding and chunk overlap live at the front of each decode; the
 * tail is what aligns stitched audio duration with stitched video"). The
 * carry defaults to 25 frames and may not be under three latent frames
 * (17 frames; chunks/layout.py). It is the windowing behind `--chunk-pixel-
 * frames` / `--chunk-carry-frames` on the Distilled, TI2Vid, A2Vid, Dub-It
 * and IC-LoRA CLIs (docs/pipelines.md), and it is upstream-only: ltx-pipelines
 * 1.3.0 on the Spark (LTX-2 a95ab85, ~/work/zb-studio/trainers/ltx-trainer/
 * src/LTX-2) has no `chunks` package, no `--chunk-carry-frames` and no
 * `AudioConditionByLatentIndex`.
 *
 * (b) NOT CHOSEN: ComfyUI-LTXVideo's `LTXVExtendSampler` (easy_samplers.py at
 * 220e1d4). It is video-only: it unpacks a five-dimensional video latent,
 * builds the new frames with `EmptyLTXVLatentVideo` (no audio latent at all),
 * pins the overlap as an APPENDED guide (`add_latent_guide`, core
 * LTXVAddLatentGuide) at strength 0.5 rather than holding it, drops its first
 * output latent ("a reinterpreted 8-frame latent understood as a 1-frame
 * latent") and blends latents linearly (`LinearOverlapLatentTransition`). It
 * has no path for sound, and `LTXVLoopingSampler`, built on it, refuses outright:
 * "LoopingSampler currently does not support Audio Visual latents". Core
 * ComfyUI's `LTXVContextWindows` (v0.45 comfy_extras/nodes_context_windows.py)
 * windows the model call over one long latent during sampling; it continues
 * nothing past a clip.
 *
 * So this graph builds (a) from installed nodes, Retake's pieces reused:
 *
 *  - THE WINDOW is Lightricks' window literally: the context's latents, then
 *    ZERO latents for the new frames. The clip's last C frames (8n+1) are
 *    encoded on their own, with Retake's encode settings, at the clip's own
 *    size, and `EmptyLTXVLatentVideo` latents for the M new frames (a
 *    multiple of 8) are concatenated after them in time (core `LatentConcat`
 *    "t"), as `generate_uniform_chunks` starts every window from zeros. Their
 *    content is never read: ComfyUI's flow sampling starts a masked token at
 *    sigma 1.0 from noise x 1 + latent x 0 (comfy/model_sampling.py CONST
 *    noise_scaling), and the distilled ladder starts at 1.0. The context's
 *    first frame encodes as the one-picture latent the window's first latent
 *    frame is (Lightricks' carry moves an eight-picture latent into that place;
 *    re-encoding the context from its pictures avoids that reinterpretation),
 *    and the new latents start on a latent boundary because C is 8n+1. The
 *    context is at most 457 frames (505 less the shortest extension), inside
 *    the 497 frames Retake's temporal_size 500 encodes in one temporal tile.
 *    The window's sound is the context's sound followed by silence, padded at
 *    its END to whole 4096-sample blocks at 44.1 kHz plus one (below), and
 *    encoded whole (sound latents are four-dimensional, which `LatentConcat`
 *    "t" would cut on the wrong axis); the silence is under the mask, never
 *    read.
 *  - THE MASK is Retake's node, `LTXVSetAudioVideoMaskByTime` from
 *    start_time = the context's seconds to end_time = the padded sound's
 *    seconds: denoise mask 0 on the context's latents (video and audio), 1 on
 *    the new ones and on the padding's sound (the video end clamps to the
 *    window's last latent frame), so no held silence follows the new seconds.
 *    ComfyUI holds a mask-0 token at its clean value with timestep 0 (Retake's
 *    reading: comfy/samplers.py KSamplerX0Inpaint, comfy/model_base.py LTXAV),
 *    which is Lightricks' denoise mask 0.
 *  - ONE PASS as Retake: the distilled INT8 transformer, CFG 1, the distilled
 *    ladder, at the clip's own size. House sampler `euler_ancestral`: the
 *    pipeline whose carry this is samples a 2.5 checkpoint with ancestral Euler
 *    (distilled.py `ANCESTRAL_SAMPLER_SINCE_VERSION = (2, 5)`, eta 1), where
 *    Retake's House `euler` follows RetakePipeline's plain Euler loop.
 *  - THE OUTPUT is the clip's OWN frames followed by the decoded new frames,
 *    and the clip's OWN sound (cut or padded to exactly its pictures' length)
 *    followed by the decoded window's sound from the CONTEXT'S END for the new
 *    seconds' length (Lightricks keeps a chunk's TAIL; here the decode is
 *    longer than the window by the padding, so the new sound is cut where its
 *    pictures start). The context is not duplicated: its decode is
 *    dropped, as `_drop_video_overlap` drops a carry. So nothing of the clip
 *    is a VAE round trip in the file; the context is a round trip only as the
 *    model sees it (encoded to latents and held). The join is a hard cut,
 *    which is Lightricks' `--chunk-blend-frames 0`; their default crossfades
 *    the decoded carry and always crossfades 40 ms of sound, and no installed
 *    node ramps between two batches of frames or two sounds, so this graph
 *    does not. Whether the cut shows is the first measurement.
 *
 * THE DIRECTION: end only. "Start" (new seconds before the first frame) is
 * left out because this method does not support it cleanly: the held context
 * would sit at the END of the window, where Lightricks' carry never goes (it
 * pins only at latent_idx 0), and the causal encoder makes either way of
 * putting it there wrong: the clip's first frames encoded alone give a
 * one-picture first latent that the window would read as eight pictures (the
 * reinterpretation `LTXVExtendSampler` drops its first output latent to
 * avoid), and encoded behind placeholder frames their latents would carry the
 * placeholders (a cut from them) into everything the model is told to hold.
 * There is no open-source start-extension to follow.
 *
 * ## The graph, node by node
 *
 *   5001 LoadVideo, 5002 GetVideoComponents, 5003 GetImageSize
 *                                   the staged clip (slot sourceVideo): its
 *                                   frames, sound, frame rate and frame count
 *   5004 ComfyMathExpression `a / b`, 5005 EmptyAudio (44.1 kHz stereo),
 *   5006 AudioMerge `add` (silence first)
 *                                   the clip's own sound at EXACTLY its
 *                                   pictures' length (silence when it has
 *                                   none), so the new sound starts on the new
 *                                   frames. Retake's subgraph with the two
 *                                   inputs swapped: AudioMerge keeps audio1's
 *                                   length. Like Retake's, it scales the sum
 *                                   down only if the clip's own sound peaks
 *                                   above 1.0
 *   5007 PrimitiveFloat             the context's seconds (slot contextSeconds)
 *   5008 PrimitiveFloat             the seconds added (slot extendSeconds)
 *   5009/5010 ComfyMathExpression `round(a * b)`
 *                                   C and M, in frames, at the clip's own fps
 *   5011 `-a`, 5012 ImageFromBatch  the context: the clip's last C frames
 *   5016 `-a`, 5017 TrimAudioDuration
 *                                   the context's sound (its last C/fps s)
 *   5018 ComfyMathExpression `a + b`
 *                                   the window's seconds
 *   5019 ComfyMathExpression `(ceil(a * 44100 / 4096) + 1) * 4096 / 44100`
 *                                   the sound's encode length: Retake's node
 *                                   4007 expression on the window's seconds
 *   5020 EmptyAudio (44.1 kHz), 5021 AudioMerge
 *                                   the window's sound: the context's, then
 *                                   silence to the encode length (the merge
 *                                   keeps audio1's length), so the encoder's
 *                                   crop removes nothing from its start
 *   5101 UNETLoader                 the distilled INT8 transformer every Lab
 *                                   LTX 2.5 package loads
 *   5102/5103 VAELoader             the video and audio VAEs
 *   5104 CLIPLoader (ltxv)          Gemma INT8
 *   5110 CLIPTextEncode             the artist's words (slot prompt)
 *   5111 CLIPTextEncode ""          the empty negative, not a slot: CFG is 1
 *   5112 LTXVConditioning           at the clip's own frame rate
 *   5201 VAEEncodeTiled 512/64/500/64
 *                                   the context's pictures, Retake's encode
 *   5202 ComfyMathExpression `a - 7`, 5203 EmptyLTXVLatentVideo
 *                                   M / 8 zero latent frames at the clip's
 *                                   size (length 8m - 7 gives m)
 *   5204 LatentConcat "t"           the window's pictures: the context's
 *                                   latents, then the zeros
 *   5205 VAEEncodeAudio             the window's padded sound
 *   5206 LTXVConcatAVLatent
 *   5207 LTXVSetAudioVideoMaskByTime
 *                                   start_time the context's seconds, end_time
 *                                   the padded sound's, video_fps from the clip,
 *                                   both modalities masked, 0 outside;
 *                                   slope_len 3 feeds only the unused blend
 *                                   coefficients, as in Retake
 *   5301 RandomNoise (slot seed), 5302 CFGGuider cfg 1, 5303 KSamplerSelect
 *   (slot sampler), 5304 ManualSigmas DISTILLED_SIGMA_VALUES,
 *   5305 SamplerCustomAdvanced      one pass over the window, its own size
 *   5401 LTXVSeparateAVLatent
 *   5402 VAEDecodeTiled 512/64/64/16
 *                                   production's decode, the whole window
 *   5403 ImageFromBatch C, M        the new frames (the context's decode is
 *                                   dropped)
 *   5404 ImageToCPU (ComfyUI-LTXVideo)
 *   5405 BatchImagesNode            the clip's own frames, then the new ones
 *   5406 InjectNoiseToLatent strength 0 (KJNodes)
 *                                   the window's sound latent, copied to the
 *                                   CPU exactly (latents + noise x 0)
 *   5407 LTXVAudioVAEDecode         the window's sound
 *   5409 TrimAudioDuration          from the context's end, the new seconds'
 *                                   length
 *   5410 AudioConcat                the clip's own sound, then the new
 *   5411 CreateVideo                at the clip's own frame rate (slot bitDepth)
 *   9    SaveVideo                  h264 re-encode at a CRF (slot saveCrf,
 *                                   House 23), the Lab forks' save form (slot
 *                                   outputPrefix)
 *
 * WHY 5404 AND 5406: the Spark's ComfyUI runs `--gpu-only`, where a decode
 * (and the sampler's latent) is left on the GPU while LoadVideo's frames and
 * sound are on the CPU, and BatchImagesNode and AudioConcat concatenate with
 * torch.cat, which refuses tensors on two devices. ImageToCPU is Lightricks'
 * own node for exactly this; no installed node moves a sound, so the sound
 * latent is copied to the CPU before its decode (LTXVAudioVAEDecode returns
 * its waveform on its latent's device). Under `--lowvram` both are no-ops.
 *
 * ## Measurement 1 (2026-11-20), and the revision it made
 *
 * Deploy 168, revision be1ec66a, source Lab take 4b9d0238 (121 frames at
 * 24 fps, sound 5.013 s), 5 s added, euler_ancestral, CRF 23: Lab Runs
 * 4ee64fee (context 3.0417 s, seed 77), fb04e146 (3.0417 s, seed 424242) and
 * aaaf9770 (the whole clip, seed 77). All three: 241 frames, 10.0417 s. Frames
 * 0-120 against the source: mean 2.11 of 255 (the re-encode). The join step
 * 120 -> 121: 9.05 / 8.92 / 9.03 against the clip's own median 9.67, the
 * frames continuous at full size, the pull-back continued, her face .82-.88
 * at frame 180 and .78-.83 at 240 against frame 120. The first 5.01 s of sound
 * correlate .990 with the source.
 *
 * TWO DEFECTS, fixed by this revision:
 *  - ComfyUI's VAEEncodeAudio resamples to 44.1 kHz (the LTX audio VAE never
 *    sets `audio_sample_rate`) and crops to whole 4096-sample blocks CENTRED
 *    (comfy/sd.py `vae_encode_crop_pixels`, v0.45.0; found by retake
 *    measurement 1, #222): 1,192 samples (27 ms) came off the 3.04 s + 5 s
 *    window's start, 235 (5 ms) off the whole-clip one. Every audio latent sat
 *    that much later than the mask assumed (the held sound ran 27 ms into the
 *    appended silence), and the new sound, taken as the decoded window's TAIL,
 *    led its pictures by the crop plus the decode's shortfall at its end
 *    (about 45 ms on the 3.04 s window). This revision pads the window's sound
 *    at its end to whole blocks plus one (nothing comes off the start) and cuts
 *    the new sound from the context's end. About 23 ms that retake measurement
 *    1 could not explain by the crop (the causal-STFT hypothesis in #222) is
 *    not compensated: the next measurement reads it.
 *  - Not a defect of the graph: the NEW sound is quieter than the clip's
 *    average (-48.6 / -49.0 / -52.7 dB against -45.9 dB) because the model
 *    continues the clip's ENDING level. Read from the files (ffmpeg, 48 kHz
 *    float): the source's own sound falls from -44.3 dB (2.25-2.5 s) to
 *    -48.8 dB (4.75-5 s), its last 100 ms -48.9 dB; the new sound's first
 *    100 ms is -49.0 / -49.3 / -49.9 dB, continuous at the join; the two 3.04 s
 *    contexts then hold about -50 dB, and the whole-clip context extrapolates
 *    the clip's own fade (-51.5, -52.8, -54.5, -56.7, -62.4 dB by second).
 *    AudioMerge's scaling never fired (the clip's peak is 0.026). The source's
 *    sound is also 28 ms shorter than its pictures (5.013 s against 5.042 s),
 *    so the context's last 28 ms are silence of the source's own.
 *
 * ## What the first watched Run must answer
 *
 *  1. Is the join seamless? Step through the frames either side of the clip's
 *     last frame at full size: a jump in sharpness, colour or motion at the
 *     cut (source pictures, then decoded ones) is the hard cut showing; listen
 *     across the same instant for a click.
 *  2. Does the original part stay as it was? The output's first N frames
 *     against the source's decoded frames (they should differ only by the
 *     save's re-encode), and its first N/fps seconds of sound against the
 *     source's.
 *  3. Does the sound continue in sync? The new seconds' sound against their
 *     pictures (a visible event and its sound), and its first 100 ms against
 *     the context's last: the held sound ends ~40 ms before the cut, and the
 *     new sound is cut from the context's end, so an offset there is the
 *     decode's own (retake measurement 1 left ~23 ms unexplained).
 *  4. Does she stay herself in the new seconds? Faces in the new frames
 *     against the context's, then read with lib/qa/face_census.py (removed with InsightFace on
 *     2026-12-06), and opened at full size; a back view needs its own check.
 *  And the cost: host MemAvailable at its lowest (the clip and its output are
 *  held whole), and the pass's time against the retake's at the same size.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-lab-extend
 */

export const LTX25_LAB_EXTEND_PACKAGE_ID = "ltx25-lab-extend" as const;

/*
 * Revised 2026-11-20 after Extend measurement 1 (above): the first revision (sha256 be1ec66a..., Lab Runs 4ee64fee,
 * fb04e146, aaaf9770) encoded the window's sound unpadded and cut the new sound off the decoded window's end; Reproduce
 * of those Runs is refused by name, since their revision is no longer the catalog's.
 */
export const LTX25_LAB_EXTEND_SOURCE_SHA256 =
  "3c1e22333eea1822988c1c6d9eb917d9868bf13a254de1d82de9010ad4baa1bc";

/** The Python reference this graph follows: Lightricks/LTX-2's long-video carry at the commit it was read at. */
export const LTX25_LAB_EXTEND_REFERENCE_URL =
  "https://github.com/Lightricks/LTX-2/blob/daa6b16fc7f0f1628f2c9e36a303e3312b333cc6/packages/ltx-pipelines/src/ltx_pipelines/chunks/operators.py";

/*
 * The four files every distilled Lab LTX 2.5 package loads (Retake's, the
 * bytes the Creative Lab IC-LoRA manifests pin), here with this graph's node
 * ids, in locator-ascending order (array order is part of the hash).
 */
const MODEL_DEPENDENCIES: readonly WorkflowModelDependencyArtifact[] = Object.freeze([
  Object.freeze({
    role: "ltx-transformer" as const,
    locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
    byteLength: 21_504_034_224,
    sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
    uses: Object.freeze([Object.freeze({ nodeId: "5101", classType: "UNETLoader", input: "unet_name" })]),
  }),
  Object.freeze({
    role: "text-encoder" as const,
    locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
    byteLength: 15_372_969_374,
    sha256: "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f",
    uses: Object.freeze([Object.freeze({ nodeId: "5104", classType: "CLIPLoader", input: "clip_name" })]),
  }),
  Object.freeze({
    role: "audio-vae" as const,
    locator: "vae/ltx-2.5-audio-vae-bf16.safetensors",
    byteLength: 364_866_540,
    sha256: "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5",
    uses: Object.freeze([Object.freeze({ nodeId: "5103", classType: "VAELoader", input: "vae_name" })]),
  }),
  Object.freeze({
    role: "video-vae" as const,
    locator: "vae/ltx-2.5-video-vae-bf16.safetensors",
    byteLength: 1_472_223_346,
    sha256: "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3",
    uses: Object.freeze([Object.freeze({ nodeId: "5102", classType: "VAELoader", input: "vae_name" })]),
  }),
]);

export const LTX25_LAB_EXTEND_MODEL_MANIFEST_SHA256 =
  "d6e22b56174632035170fdd6cff4ff716ab7ff3fc621287bec2cba8f0bcedfb0";

export const LTX25_LAB_EXTEND_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: MODEL_DEPENDENCIES,
  manifestSha256: LTX25_LAB_EXTEND_MODEL_MANIFEST_SHA256,
});

const slot = (input: WorkflowDeclaredSlot): WorkflowDeclaredSlot => Object.freeze({ ...input, path: Object.freeze([...input.path]) });

export const LTX25_LAB_EXTEND_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  slot({
    id: "sourceVideo",
    label: "Source clip",
    path: ["5001", "inputs", "file"],
    valueKind: "text",
    description: "Exact ComfyUI input selector for the hash-bound clip that is extended; its own frames and sound open the output, and its last frames are the context the new seconds continue.",
  }),
  slot({
    id: "prompt",
    label: "Instruction",
    path: ["5110", "inputs", "text"],
    valueKind: "text",
    description: "The artist's words for the new seconds, bound as typed (the hosted Extend API's prompt: \"Description of what should happen in the extended portion of the video\").",
  }),
  slot({
    id: "seed",
    label: "Seed",
    path: ["5301", "inputs", "noise_seed"],
    valueKind: "integer",
    description: "RandomNoise#5301, the one pass's noise.",
  }),
  slot({
    id: "contextSeconds",
    label: "Context read",
    path: ["5007", "inputs", "value"],
    valueKind: "number",
    description: "PrimitiveFloat#5007: how many seconds at the clip's end are read and held. The graph counts round(seconds x fps) frames (ComfyMathExpression#5009), which must be 8n+1, takes them from the clip's end (ImageFromBatch#5012), reads the same span of its sound (TrimAudioDuration#5017), starts the mask there (LTXVSetAudioVideoMaskByTime#5207 start_time), and keeps the decoded frames and sound after it (ImageFromBatch#5403, TrimAudioDuration#5409 start_index).",
  }),
  slot({
    id: "extendSeconds",
    label: "Seconds added",
    path: ["5008", "inputs", "value"],
    valueKind: "number",
    description: "PrimitiveFloat#5008: how many seconds are added after the clip's last frame. The graph counts round(seconds x fps) new frames (ComfyMathExpression#5010), a multiple of 8, as zero latents (EmptyLTXVLatentVideo#5203) and silence the sampler never reads, pads the window's sound to whole 4096-sample blocks at 44.1 kHz plus one (ComfyMathExpression#5019, EmptyAudio#5020, AudioMerge#5021) and ends the mask there (end_time), and keeps that many decoded frames (ImageFromBatch#5403) and that much decoded sound from the context's end (TrimAudioDuration#5409).",
  }),
  slot({
    id: "sampler",
    label: "Sampler",
    path: ["5303", "inputs", "sampler_name"],
    valueKind: "text",
    description: "KSamplerSelect#5303. House euler_ancestral: Lightricks' DistilledPipeline, whose long-video carry this graph follows, samples a 2.5 checkpoint with ancestral Euler (eta 1). euler is RetakePipeline's plain loop. Unmeasured.",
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
    path: ["5411", "inputs", "bit_depth"],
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

export const LTX25_LAB_EXTEND_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "source-video",
    direction: "input" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    slotId: "sourceVideo",
    description: "Hash-bound clip to extend: its own frames and sound open the output, and its last frames are the context the new seconds continue.",
  }),
  Object.freeze({
    id: "generated-clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "The clip's own frames and sound followed by the new seconds of pictures and sound, at the clip's own size and frame rate.",
  }),
]);

export const LTX25_LAB_EXTEND_PROVENANCE_LABEL =
  "Repository-built API graph for the R&D Lab, from installed nodes: Lightricks' long-video carry (LTX-2 ltx_pipelines/chunks/operators.py at daa6b16f) on ComfyUI-LTXVideo's LTXVSetAudioVideoMaskByTime, the clip's last frames and sound held and the new seconds generated in one distilled pass at the clip's own size, then joined after the clip's own frames and sound. Context, seconds added, sampler, save CRF and bit depth are Declared Slots";
