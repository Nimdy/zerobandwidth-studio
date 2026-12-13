/**
 * Node-control maps for the 2-stage local pipeline (verified against the
 * templates in templates/). Stage 1 = Z-Image keyframe, Stage 2 = WAN 2.2 S2V
 * clip animated from that keyframe + an audio slice.
 *
 * Used by the render core to patch each template before queueing. If you edit
 * a template's graph, re-verify these ids.
 */

/** Z-Image Turbo — text → keyframe image. */
export const Z_IMAGE = {
  template: "z-image-turbo",
  prompt: { id: "57:27", input: "text" }, // CLIPTextEncode
  seed: { id: "57:3", input: "seed" }, // KSampler
  steps: { id: "57:3", input: "steps" },
  width: { id: "57:13", input: "width" }, // EmptySD3LatentImage
  height: { id: "57:13", input: "height" },
  outputPrefix: { id: "9", input: "filename_prefix" }, // SaveImage
} as const;

/**
 * Qwen-Image-Edit 2511 — reference-identity keyframe (PROVEN 2026-07-06: 0.578
 * identity in a NEW scene from ONE reference, no training, beating both the
 * trained LoRA and z-image edit-copy). Feed the character's reference image (and
 * optionally location + prop) into image1/2/3; the empty latent composes a new
 * scene rather than editing the ref. This is the training-free identity lock.
 */
export const QWEN_EDIT = {
  template: "qwen-image-edit",
  // Two-stage quality chain in ONE graph: Qwen (identity+scene) → z-image refine
  // (photoreal). ComfyUI unloads Qwen to load z-image (VRAM peak ~29GB, safe on
  // 32GB). Controls patch the QWEN stage; the z-image refine is fixed.
  prompt: { id: "q_pos", input: "prompt" }, // TextEncodeQwenImageEditPlus (positive)
  negativePrompt: { id: "q_neg", input: "prompt" },
  referenceImage: { id: "ref", input: "image" }, // LoadImage — character ref
  seed: { id: "q_ks", input: "seed" }, // Qwen KSampler
  width: { id: "q_lat", input: "width" }, // EmptySD3LatentImage
  height: { id: "q_lat", input: "height" },
  outputPrefix: { id: "save", input: "filename_prefix" }, // final SaveImage (after refine)
} as const;

/** WAN 2.2 S2V — keyframe + audio → video clip. */

/**
 * S2V color anchoring: ONE constant ColorTransfer (uniform stats) aligning the
 * whole take's palette to the reference keyframe. Constant-per-take means it
 * provably cannot create temporal artifacts. NOTE: per_frame stats were tried
 * and NET-HARMFUL — global per-frame matching couples background tone to
 * subject motion (measured: a stable background [shift 0.84] picked up a 3.81
 * shift when the subject leaned in; the user saw it as "mis-color on the
 * building"). Residual chunk-tone breathing (~2.3 spread) is a model-level
 * floor at this resolution — do NOT try to fix it with global color math.
 */
/**
 * Colour-stabiliser strength for the LTX take.
 *
 * Named for WAN S2V, where it was first measured, but the constant outlived that
 * engine: `buildLtxClip` splices a ColorTransfer against the take's own start
 * frame, and receipts (2026-07-05) put unanchored LTX takes at colour_spread
 * 12.74 / jump 9.85 against a 2-3 floor. Renamed with WAN's deletion so the one
 * lane that reads it is the one it is named for.
 */
export const LTX_COLOUR_STABILISER_STRENGTH = 0.6;

/**
 * LTX-2.5 22B int8-convrot — image→video, the 2.5-first successor to LTX_I2V.
 *
 * Derived from Lightricks' official `LTX-2.5_T2V_I2V_Single_Stage_Distilled`
 * blueprint by `scripts/convert-visual-to-api.mjs`. SINGLE-STAGE: one
 * `SamplerCustomAdvanced` over an 8-step `ManualSigmas` ladder, decoded straight
 * out at the latent's own 960×544. There is no `LTXVLatentUpsampler` and no
 * `LatentUpscaleModelLoader` in this graph — verify with a class-type count
 * before believing otherwise.
 *
 * Do NOT confuse this with the Comfy-Org built-in `video_ltx2_5_i2v` template,
 * which IS two-stage (spatial ×2 upscale, 1280×704 output) and is a different
 * graph entirely. Any VRAM figure measured by hand-running that template in the
 * ComfyUI UI describes THAT graph, not this package — this lane has never been
 * rendered, so it has no measured peak at all.
 *
 * Three things differ from the 2.3 map and each removes work the app used to do:
 *
 *  1. NO `frames` SLOT. The graph computes the frame count itself —
 *     `ComfyMathExpression#1013` evaluates `1 + floor(a*b/8)*8` over fps and
 *     duration, so the 8n+1 rule is enforced in-graph. Set `fps` and
 *     `durationSeconds`; never write a frame count. This makes `ceil8n1`
 *     (lib/comfy/s2v-timing.ts) redundant for this lane.
 *  2. `prompt` is node 1007, NOT 1008. Both are CLIPTextEncode fed by the same
 *     CLIPLoader and are indistinguishable by class or inputs — only
 *     `LTXVConditioning#1006` tells them apart (positive ← 1007, negative ← 1008).
 *     Binding the wrong one swaps prompt and negative and STILL RENDERS.
 *  3. The model is split across four loaders (UNETLoader + CLIPLoader + 2×
 *     VAELoader) where 2.3 had one checkpoint serving three roles, so there is no
 *     single `ckpt_name` to swap and no fp8↔nvfp4 axis: 2.5 publishes no fp8, and
 *     its nvfp4 is distilled-only.
 *
 * Node ids are 1000-1030, allocated deterministically at conversion time. If the
 * template is ever regenerated, RE-DERIVE these from the graph rather than
 * assuming they held — `node scripts/hash-workflow-package.mjs verify ltx25-i2v`
 * will tell you the template changed, but not that a slot moved.
 *
 * ── One contract, not two ────────────────────────────────────────────────────
 *
 * Every entry below MUST correspond to a slot in `LTX25_I2V_DECLARED_SLOTS`
 * (lib/comfy/ltx25-i2v-package.ts), which is the sovereign contract the compiler
 * actually enforces. This map is the node-id view of that same set, used by the
 * legacy free-patch render path; the two are kept aligned by a test.
 *
 * Do not add a control here that is not a declared slot. A free patch that the
 * package never declared is exactly the drift the guarded lane exists to prevent
 * — it would change the executed graph without appearing in the receipt.
 * `cfg`, `sampler_name` and `sigmas` are absent from both on purpose: they define
 * the distilled recipe, so changing them means a new package revision.
 */
export const LTX25_I2V = {
  template: "ltx25-i2v",
  prompt: { id: "1007", input: "text" }, // positive — verified via LTXVConditioning#1006
  negativePrompt: { id: "1008", input: "text" },
  seed: { id: "1025", input: "noise_seed" }, // RandomNoise
  fps: { id: "1014", input: "value" }, // PrimitiveFloat → conditioning + CreateVideo + frame math
  durationSeconds: { id: "1015", input: "value" }, // PrimitiveFloat → frame math
  width: { id: "1016", input: "width" }, // EmptyLTXVLatentVideo, decoded 1:1 (single-stage)
  height: { id: "1016", input: "height" },
  keyframeStrength: { id: "1017", input: "strength" }, // LTXVImgToVideoInplace
  inputCompression: { id: "1018", input: "img_compression" }, // LTXVPreprocess
  referenceLongestSide: { id: "1010", input: "resize_type.longer_size" }, // v3 dynamic-combo child
  referenceImage: { id: "1000", input: "image" }, // LoadImage (keyframe)
  outputPrefix: { id: "1001", input: "filename_prefix" }, // SaveVideo
  /** Decoded frame stream feeding CreateVideo — the color-stab splice point. */
  imagesOut: "1030",
  createVideoImages: { id: "1029", input: "images" },
} as const;

/** Trained bucket for the Ingredients IC-LoRA — OOD elsewhere, so it's fixed. */

export const LTX_LEAN_DEFAULTS = {
  // 960×544 budget → 960×512 at 16:9, 121f. The real #4829-OOM fix was NOT
  // lowering this — it's ComfyUI `--lowvram` (in ~/ComfyUI/start.sh), which
  // streams the nvfp4 weights from host RAM during sampling so the GPU holds ≈
  // only the attention activations. With the model offloaded there's ample room
  // for the sampler peak, so the budget is back at the sharp bake-off size.
  // (Lowering resolution barely helped — the peak is activations, which nvfp4 and
  // pixel cuts don't shrink much; offloading the weights is what freed the card.)
  targetPixels: 960 * 544,
  fps: 24,
} as const;

/**
 * Per-quality budgets for the clip engines — the 5-tier speed↔quality ladder
 * (pixels + TI2V sampler steps + time estimates) lives in
 * lib/projects/quality-tiers.ts as the single source of truth.
 *
 * S2V-14B stays VRAM-capped at every tier: a FRESH load re-quantizes fp8 with
 * a memory spike, so anything above ~448×256 (with 3 extend segments) OOMs on
 * a cold start. Only TI2V-5B (lots of headroom) scales with quality.
 */
