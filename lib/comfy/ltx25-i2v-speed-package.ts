import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * LTX 2.5 image-to-video, TWO-STAGE — the vendor's own topology, unqualified.
 *
 * Every official 2.5 blueprint shipped in this ComfyUI build is two-stage:
 * sample at HALF resolution on both axes with the 8-step distilled ladder, run
 * the latent through `ltx-2.5-latent-spatial-upscaler-x2`, then refine at full
 * resolution with a 3-step ladder. `ltx25-i2v` carries that stage-one ladder
 * character for character but runs it at FULL resolution and stops — so it
 * samples ~4x the area the ladder was written for and never runs the pass that
 * produces final detail.
 *
 * This package exists to MEASURE that difference through the orchestrator with a
 * receipt, against `ltx25-i2v` at the same geometry and seed, rather than to
 * assert it. Nothing here is qualified: no control Run, no parity record, no
 * Human Review.
 *
 * WHY A NEW PACKAGE INSTEAD OF EDITING `ltx25-i2v`. Template bytes feed the raw
 * SHA, which feeds `recipeIdentity.workflowPackageRevisionId`, which
 * `parseDurableLtxReferenceQueueIntentEvidence` PINS when re-reading stored
 * receipts. Editing the shipped template would make every historical run on that
 * package unparseable — evidence destruction, not an upgrade. Improved graphs
 * ship beside the old pins, never over them. See `docs/LTX25_OVERHAUL_PLAN.md` §4.
 *
 * DERIVED, THEN VERIFIED. The graph is derived from the pinned `ltx25-i2v` bytes
 * so every slot path this lane already knows still resolves, and was then diffed
 * against `scripts/convert-visual-to-api.mjs` run on the official blueprint. It
 * matches on every structural point, including two that inference gets wrong:
 * stage 2 re-uses stage 1's SEPARATED AUDIO latent rather than a fresh empty one,
 * and stage 2 conditions on the same preprocessed start frame at strength 1 where
 * stage 1 uses 0.7.
 *
 * ONE DELIBERATE DIVERGENCE from the official blueprint: `CFGGuider cfg 1` is kept
 * rather than `LTXVDualCFGGuider [1, 1]`. `Guider_LTXAVDualCFG.predict_noise`
 * falls back to standard single-CFG whenever the two scales are equal, so they are
 * behaviourally identical here — and keeping ours leaves topology as the only
 * variable against `ltx25-i2v`.
 *
 * All hashes below were produced by `scripts/hash-workflow-package.mjs generate`
 * and must never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-speed
 */

/** Catalog id. Mirrors `LTX_TWO_STAGE_PACKAGE_ID`; the catalog reads it from here. */
export const LTX25_I2V_SPEED_PACKAGE_ID = "ltx25-i2v-speed" as const;

/** SHA-256 of the exact templates/ltx25-i2v-speed.json source bytes. */
export const LTX25_I2V_SPEED_SOURCE_SHA256 =
  "536f7efa06364c4d3b371a5f67347f8c2075311920d43ca5778da869bdd4dbb2";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_I2V_SPEED_SOURCE_GRAPH_SHA256 =
  "e0c360e8c3e528879db17a0b981c9ce6d42af537da472641142398c9b1fda8d0";

/**
 * Five artifacts, not four: the spatial upscaler is a REAL model dependency of
 * this topology. Array order is load-bearing — `manifestSha256` is computed over
 * `{version, artifacts}` with array order preserved.
 */
export const LTX25_I2V_SPEED_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    Object.freeze({
      role: "ltx-transformer" as const,
      locator:
        "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
      byteLength: 21_504_034_224,
      sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1002", classType: "UNETLoader", input: "unet_name" }),
      ]),
    }),
    Object.freeze({
      role: "latent-spatial-upscaler" as const,
      locator:
        "latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
      byteLength: 995_778_752,
      sha256: "eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8",
      uses: Object.freeze([
        Object.freeze({
          nodeId: "1104",
          classType: "LatentUpscaleModelLoader",
          input: "model_name",
        }),
      ]),
    }),
    Object.freeze({
      role: "lora" as const,
      locator: "loras/ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors",
      byteLength: 654_474_448,
      sha256: "59d2b02bec69cdaf7d06ae297b9408c6a210919de0020938fa455e8df49cfad3",
      uses: Object.freeze([
        Object.freeze({ nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name" }),
      ]),
    }),
    Object.freeze({
      role: "text-encoder" as const,
      locator:
        "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
      byteLength: 15_372_969_374,
      sha256: "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1005", classType: "CLIPLoader", input: "clip_name" }),
      ]),
    }),
    Object.freeze({
      role: "audio-vae" as const,
      locator: "vae/ltx-2.5-audio-vae-bf16.safetensors",
      byteLength: 364_866_540,
      sha256: "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1003", classType: "VAELoader", input: "vae_name" }),
      ]),
    }),
    Object.freeze({
      role: "video-vae" as const,
      locator: "vae/ltx-2.5-video-vae-bf16.safetensors",
      byteLength: 1_472_223_346,
      sha256: "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1004", classType: "VAELoader", input: "vae_name" }),
      ]),
    }),
  ]);

export const LTX25_I2V_SPEED_MODEL_MANIFEST_SHA256 =
  "6909fee98174d719bc90ba9898bddaaa88f239826f216b040198a223e287bca2";

export const LTX25_I2V_SPEED_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts: LTX25_I2V_SPEED_MODEL_DEPENDENCIES,
    manifestSha256: LTX25_I2V_SPEED_MODEL_MANIFEST_SHA256,
  });

/**
 * The same producer-facing contract as `ltx25-i2v`, with ONE path moved.
 *
 * `width`/`height` can no longer point at `EmptyLTXVLatentVideo`, because on this
 * lane that node holds the HALF-resolution stage-1 latent. They bind the primitives
 * that carry the FINAL output size, and the graph halves them itself. The slot
 * SEMANTICS are unchanged — the bound value is still the output geometry — so the
 * receipt reconstruction needs no new concept and `ltxClipDims` still owns the
 * canvas-to-budget scaling.
 */
export const LTX25_I2V_SPEED_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] =
  Object.freeze([
    Object.freeze({
      id: "prompt",
      label: "Prompt",
      path: Object.freeze(["1007", "inputs", "text"]),
      valueKind: "text" as const,
      description: "The producer's exact prompt. Node 1007 is the encoder LTXVConditioning#1006 consumes as `positive`, identified by that link and never by ordering.",
    }),
    Object.freeze({
      id: "speed",
      label: "Motion speed",
      path: Object.freeze(["2202", "inputs", "value"]),
      valueKind: "number" as const,
      description: "The slow-motion knob, and the ONLY reason this package exists. The graph derives the model's motion rate as `fps / speed` (ComfyMathExpression#2203) and feeds it to LTXVConditioning#1006 ALONE: CreateVideo, the audio latent and the frame-count expression all stay on the real fps, so the take keeps its length and plays at its normal rate. 1.0 is real time, 0.5 is 2x slow, 0.2 is 5x slow, 0.05 is 20x slow. Lightricks' card is explicit that there is NO trigger word and that speed wording must stay out of the prompt \u2014 the value alone drives it.",
    }),
    Object.freeze({
      id: "negativePrompt",
      label: "Negative prompt",
      path: Object.freeze(["1008", "inputs", "text"]),
      valueKind: "text" as const,
      description: "Node 1008, consumed as `negative`. Recorded for evidence; at cfg 1 classifier-free guidance is a no-op, so this text does not steer the sampler on either stage.",
    }),
    Object.freeze({
      id: "referenceImage",
      label: "I2V keyframe",
      path: Object.freeze(["1000", "inputs", "image"]),
      valueKind: "text" as const,
      description: "Exact ComfyUI input filename used as the start frame. Conditioned TWICE here: stage 1 at strength 0.7 and stage 2 at strength 1, both from the same preprocessed image.",
    }),
    Object.freeze({
      id: "seed",
      label: "Seed",
      path: Object.freeze(["1025", "inputs", "noise_seed"]),
      valueKind: "integer" as const,
      description: "Stage-1 RandomNoise seed. Stage 2 is fixed at 42 by the blueprint, so a rerun varies only where the vendor's own graph varies.",
    }),
    Object.freeze({
      id: "width",
      label: "Width",
      path: Object.freeze(["1100", "inputs", "value"]),
      valueKind: "integer" as const,
      description: "FINAL output width. Stage 1 renders at half this and the spatial upscaler doubles it, so this must be a multiple of 64; half of it still has to satisfy LTX's /32 rule.",
    }),
    Object.freeze({
      id: "height",
      label: "Height",
      path: Object.freeze(["1101", "inputs", "value"]),
      valueKind: "integer" as const,
      description: "FINAL output height. Same /64 requirement as width, for the same reason.",
    }),
    Object.freeze({
      id: "durationSeconds",
      label: "Take length (seconds)",
      path: Object.freeze(["1015", "inputs", "value"]),
      valueKind: "number" as const,
      description: "Clip length in seconds. The graph derives the frame count via ComfyMathExpression#1013 (`1 + floor(fps*seconds/8)*8`), so the 8n+1 rule is enforced in-graph; never send a frame count.",
    }),
    Object.freeze({
      id: "fps",
      label: "Frame rate",
      path: Object.freeze(["1014", "inputs", "value"]),
      valueKind: "number" as const,
      description: "Drives conditioning, CreateVideo, and the frame-count expression together.",
    }),
    Object.freeze({
      id: "keyframeStrength",
      label: "Keyframe hold",
      path: Object.freeze(["1017", "inputs", "strength"]),
      valueKind: "number" as const,
      description: "Stage-1 keyframe hold (blueprint default 0.7). Stage 2 is deliberately NOT exposed: the vendor pins it at 1, and a producer lowering it would be re-cutting the refinement recipe rather than configuring a render.",
    }),
    Object.freeze({
      id: "inputCompression",
      label: "Keyframe compression",
      path: Object.freeze(["1018", "inputs", "img_compression"]),
      valueKind: "integer" as const,
      description: "LTXVPreprocess compression applied to the keyframe before conditioning (blueprint default 18). Feeds both stages, because both condition on the same preprocessed image.",
    }),
    Object.freeze({
      id: "referenceLongestSide",
      label: "Keyframe resize",
      path: Object.freeze(["1010", "inputs", "resize_type.longer_size"]),
      valueKind: "integer" as const,
      description: "Longest-side resize of the keyframe before preprocessing (blueprint default 1536). Note the dotted key: ResizeImageMaskNode uses a v3 dynamic combo and this child exists only under the `scale longer dimension` branch.",
    }),
    Object.freeze({
      id: "outputPrefix",
      label: "Output prefix",
      path: Object.freeze(["1001", "inputs", "filename_prefix"]),
      valueKind: "text" as const,
      description: "SaveVideo prefix; scopes the artifact to its project and shot.",
    }),
  ]);

export const LTX25_I2V_SPEED_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  Object.freeze([
    Object.freeze({
      id: "start-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description: "Exact image used as the image-to-video start frame, conditioned on both stages.",
    }),
    Object.freeze({
      id: "generated-clip",
      direction: "output" as const,
      mediaKind: "video",
      cardinality: "one" as const,
      description: "The joint audio/video take: 8-step distilled pass at half resolution, latent 2x spatial upscale, then a 3-step refinement at full resolution.",
    }),
  ]);

/**
 * The literal values the pinned template carries at each BOUND slot, used to run
 * the substitution backwards: replace every bound slot in a submitted graph with
 * these and the result must hash to LTX25_I2V_SPEED_SOURCE_GRAPH_SHA256.
 */
export const LTX25_I2V_SPEED_SOURCE_SLOT_VALUES = Object.freeze({
  prompt: "",
  negativePrompt: "",
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceImage: "",
  seed: 42,
  outputPrefix: "output",
  width: 960,
  height: 512,
  fps: 24,
  durationSeconds: 5,
  // The template's own literal. Bound from render geometry since 2026-08-25, so
  // this is what a backward substitution must restore, not what a render sends.
  referenceLongestSide: 1536,
  // 0.2 = five times slow, the card's own strongest example. Held at the
  // template's literal until a render proves the value moves anything here.
  speed: 0.2,
});

export const LTX25_I2V_SPEED_BLUEPRINT_DEFAULTS = Object.freeze({
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1536,
});

export const LTX25_I2V_SPEED_SLOT_PATHS = Object.freeze({
  prompt: Object.freeze(["1007", "inputs", "text"]),
  negativePrompt: Object.freeze(["1008", "inputs", "text"]),
  referenceImage: Object.freeze(["1000", "inputs", "image"]),
  seed: Object.freeze(["1025", "inputs", "noise_seed"]),
  outputPrefix: Object.freeze(["1001", "inputs", "filename_prefix"]),
  // NOT 1016. On this lane 1016 is the HALF-resolution stage-1 latent, whose
  // width and height are derived in-graph by ComfyMathExpression "a/2". Binding
  // the producer's geometry there would render a half-size take and then upscale
  // it to half the requested size.
  width: Object.freeze(["1100", "inputs", "value"]),
  height: Object.freeze(["1101", "inputs", "value"]),
  fps: Object.freeze(["1014", "inputs", "value"]),
  durationSeconds: Object.freeze(["1015", "inputs", "value"]),
  keyframeStrength: Object.freeze(["1017", "inputs", "strength"]),
  /*
   * DERIVED, not template-owned. This lane bound nothing here until 2026-08-25,
   * so the resize stayed at the blueprint's 1536 while the render geometry moved
   * -- which downscaled a 1920x1088 keyframe to 1536 and then upscaled it back.
   * The vendor's I2V guide says the image is resized to the configured
   * resolution; `LTX_KEYFRAME_RESIZE_FLOOR` keeps 1536 as a floor so this lane's
   * qualified 960x544 behaviour is unchanged.
   */
  referenceLongestSide: Object.freeze(["1010", "inputs", "resize_type.longer_size"]),
  inputCompression: Object.freeze(["1018", "inputs", "img_compression"]),
  /*
   * THE SPEED KNOB, and the only slot path unique to this lane.
   *
   * It was declared as a Declared Slot from the start but absent HERE until
   * 2026-09-22, which meant the lane could never bind a per-shot value: the
   * package advertised the control and `laneSlotPath` returned null for it, so
   * every render used the template's own 0.2 whatever the producer asked for.
   * A declared slot with no lane path is the quietest kind of dead control.
   */
  speed: Object.freeze(["2202", "inputs", "value"]),
});
