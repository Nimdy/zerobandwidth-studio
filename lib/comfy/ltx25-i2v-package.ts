import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * LTX 2.5 image-to-video — an UNQUALIFIED fork.
 *
 * `templates/ltx25-i2v.json` was derived from Lightricks' official
 * `LTX-2.5_T2V_I2V_Single_Stage_Distilled.json` by
 * `scripts/convert-visual-to-api.mjs`: flatten the five subgraphs, constant-fold
 * the prompt-enhancer switch lattice, dead-code-eliminate from `SaveVideo`, and
 * substitute the installed int8 weights for the blueprint's bf16 defaults. 41
 * flattened nodes became 31 emitted ones. Because it is our derivation and not
 * upstream-exact bytes, its provenance class is `fork`, never `canonical`.
 *
 * NOTHING HERE IS QUALIFIED. There is no control Run, no submitted/executed graph
 * parity record, no Generation Receipt, and no Human Review for this package, and
 * no render has ever been produced through it. It is registered so the catalog can
 * see it and so `compileWorkflowPackage` can refuse it — which is the correct
 * behaviour for an unverified entry, not a bug to work around.
 *
 * What changed from the 2.3 lane, and why the model manifest looks different:
 * LTX 2.3 shipped ONE monolithic checkpoint that `ltx-i2v.json` loads three ways
 * (`CheckpointLoaderSimple`, `LTXVAudioVAELoader`, `LTXAVTextEncoderLoader`), so
 * its manifest is one artifact with three `uses`. LTX 2.5 has no `checkpoints/`
 * file at all — it decomposes into a transformer, a text encoder, and two VAEs, so
 * this manifest is four artifacts with one `use` each.
 *
 * All values below were produced by `scripts/hash-workflow-package.mjs generate`
 * and must never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v
 */

/** SHA-256 of the exact templates/ltx25-i2v.json source bytes (4655, no trailing newline). */
export const LTX25_I2V_SOURCE_SHA256 =
  "f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_I2V_SOURCE_GRAPH_SHA256 =
  "ea0819aaa5b643cdb150e49ba9c23c24cfac86ca1f57db71863ff638a854e2c0";

/**
 * Exact local model artifacts named by every registered loader in the graph.
 *
 * Locators are category-qualified because a ComfyUI loader names a model by BARE
 * filename resolved against that loader's own directory — the category is a
 * property of the loader class, not of the filename.
 *
 * Array order is load-bearing: `manifestSha256` is computed over
 * `{version, artifacts}` with array order preserved (object keys are sorted, arrays
 * are not). Re-ordering these entries changes the hash and fails verification.
 */
export const LTX25_I2V_MODEL_DEPENDENCIES:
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

export const LTX25_I2V_MODEL_MANIFEST_SHA256 =
  "e43866fb17a65f9e1b9bfe4d74a6157b5e5ba7f34d34c3edcb8bc827186c390d";

export const LTX25_I2V_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: LTX25_I2V_MODEL_DEPENDENCIES,
  manifestSha256: LTX25_I2V_MODEL_MANIFEST_SHA256,
});

/**
 * Node/input paths the render core may overwrite. Deliberately the same four the
 * 2.3 lane declares, so a future 2.5 admission is a like-for-like comparison
 * rather than a different contract wearing the same name.
 */
/**
 * Everything a producer may bind at run time.
 *
 * The 2.3 lane declares four slots because that was all its qualification covered.
 * This lane declares eleven on purpose: the cockpit exists to be a BETTER control
 * surface than ComfyUI, and a producer who cannot set duration or framing from the
 * app is being sent to the node graph — which defeats the product.
 *
 * WHAT IS DELIBERATELY *NOT* A SLOT, and why:
 *   cfg (1022) · sampler_name (1024) · sigmas (1027)
 * Those three ARE the distilled recipe. The 8-step ladder paired with cfg 1 is what
 * makes the distilled transformer converge at all; a producer who edits them is not
 * configuring a render, they are defining a different model recipe — which belongs
 * in a new package revision with its own hashes and its own evidence, not in a
 * run-time binding that silently invalidates whatever this package was qualified on.
 *
 * Every path below was verified to exist in templates/ltx25-i2v.json before being
 * declared. Re-verify after any regeneration: `compileGuardedTemplate` throws on a
 * missing node, but a slot pointing at the WRONG node of the right class binds
 * silently — that is how `prompt` nearly shipped bound to the negative encoder.
 */
export const LTX25_I2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({
    id: "prompt",
    label: "Prompt",
    path: Object.freeze(["1007", "inputs", "text"]),
    valueKind: "text" as const,
    description: "The producer's exact prompt. This lane does not rewrite it. The blueprint's Gemma-4 enhancer branch was folded out at conversion, so what is typed is what conditions the render.",
  }),
  Object.freeze({
    id: "negativePrompt",
    label: "Negative prompt",
    path: Object.freeze(["1008", "inputs", "text"]),
    valueKind: "text" as const,
    description: "Node 1008, the encoder LTXVConditioning#1006 consumes as `negative`. Identified by that link, never by ordering.",
  }),
  Object.freeze({
    id: "referenceImage",
    label: "I2V keyframe",
    path: Object.freeze(["1000", "inputs", "image"]),
    valueKind: "text" as const,
    description: "Exact ComfyUI input filename used as the image-to-video start frame.",
  }),
  Object.freeze({
    id: "seed",
    label: "Seed",
    path: Object.freeze(["1025", "inputs", "noise_seed"]),
    valueKind: "integer" as const,
    description: "RandomNoise seed. Fixed per Run so a repeat is a rerun, not a re-roll.",
  }),
  Object.freeze({
    id: "width",
    label: "Width",
    path: Object.freeze(["1016", "inputs", "width"]),
    valueKind: "integer" as const,
    description: "Latent width, decoded 1:1. This lane is single-stage, so this is the output width. Must be a multiple of 32.",
  }),
  Object.freeze({
    id: "height",
    label: "Height",
    path: Object.freeze(["1016", "inputs", "height"]),
    valueKind: "integer" as const,
    description: "Latent height, decoded 1:1. Must be a multiple of 32.",
  }),
  Object.freeze({
    id: "durationSeconds",
    label: "Take length (seconds)",
    path: Object.freeze(["1015", "inputs", "value"]),
    valueKind: "number" as const,
    description: "Clip length in seconds. The graph derives the frame count itself via ComfyMathExpression#1013 (`1 + floor(fps*seconds/8)*8`), so the 8n+1 rule is enforced in-graph; never send a frame count.",
  }),
  Object.freeze({
    id: "fps",
    label: "Frame rate",
    path: Object.freeze(["1014", "inputs", "value"]),
    valueKind: "number" as const,
    description: "Drives conditioning, CreateVideo, and the frame-count expression together, so one value keeps all three consistent.",
  }),
  Object.freeze({
    id: "keyframeStrength",
    label: "Keyframe hold",
    path: Object.freeze(["1017", "inputs", "strength"]),
    valueKind: "number" as const,
    description: "How firmly the start frame governs the take (blueprint default 0.7). Higher holds the keyframe's composition and identity; lower frees the model to move away from it.",
  }),
  Object.freeze({
    id: "inputCompression",
    label: "Keyframe compression",
    path: Object.freeze(["1018", "inputs", "img_compression"]),
    valueKind: "integer" as const,
    description: "LTXVPreprocess compression applied to the keyframe before conditioning (blueprint default 18). Softens a too-crisp still so the model does not fight it.",
  }),
  Object.freeze({
    id: "referenceLongestSide",
    label: "Keyframe resize",
    path: Object.freeze(["1010", "inputs", "resize_type.longer_size"]),
    valueKind: "integer" as const,
    description: "Longest-side resize of the keyframe before preprocessing (blueprint default 1536). Note the dotted key: ResizeImageMaskNode uses a v3 dynamic combo, and this child only exists under the `scale longer dimension` branch.",
  }),
  Object.freeze({
    id: "outputPrefix",
    label: "Output prefix",
    path: Object.freeze(["1001", "inputs", "filename_prefix"]),
    valueKind: "text" as const,
    description: "SaveVideo prefix; scopes the artifact to its project and shot.",
  }),
]);

export const LTX25_I2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "start-image",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "referenceImage",
    description: "Exact image used as the image-to-video start frame.",
  }),
  // No slotId: an OUTPUT artifact names what the workflow emits, and the catalog
  // rejects one that points at an input slot. `outputPrefix` is where the file
  // lands, not the artifact itself.
  Object.freeze({
    id: "generated-clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "The joint audio/video take: single-stage, 8-step distilled, decoded at the latent's own 960x544.",
  }),
]);

/**
 * The blueprint's own values for the craft slots the Cockpit leaves alone unless
 * a producer sets them.
 *
 * `buildLtxClip` only patches these when the shot carries an override, so an
 * unset control renders at the template's value. The UI has to show that
 * effective value or a producer reads a blank field as "off". Stated as
 * constants and pinned to the template bytes by test, so an edit to the
 * blueprint cannot silently make this panel wrong.
 */
/**
 * The literal values the pinned 2.5 template carries at each BOUND slot.
 *
 * Used to run the substitution backwards: replace every bound slot in a
 * submitted graph with these, and the result must hash to
 * LTX25_I2V_SOURCE_GRAPH_SHA256. That proves the submission is the pinned
 * template with exactly the declared substitutions and nothing else — without
 * reading the template file, so mutable filesystem state cannot launder a
 * tampered graph.
 *
 * Covers every slot the lane can bind. negativePrompt / keyframeStrength /
 * inputCompression were previously declared-but-unbound — the panel showed them
 * as live and the graph never received them — so their template literals now
 * live here too. referenceLongestSide remains template-owned by choice and is
 * verified by the hash rather than restored.
 */
export const LTX25_I2V_SOURCE_SLOT_VALUES = Object.freeze({
  prompt: "",
  negativePrompt: "",
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceImage: "",
  seed: 42,
  outputPrefix: "output",
  width: 960,
  height: 544,
  fps: 24,
  durationSeconds: 5,
  // The template's own literal. Bound from render geometry since 2026-08-25, so
  // this is what a backward substitution must restore, not what a render sends.
  referenceLongestSide: 1536,
});

export const LTX25_I2V_BLUEPRINT_DEFAULTS = Object.freeze({
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1536,
});

export const LTX25_I2V_SLOT_PATHS = Object.freeze({
  // 1007, NOT 1008. Both are CLIPTextEncode fed by the same CLIPLoader and are
  // indistinguishable by class or inputs; the only thing that identifies them is
  // which LTXVConditioning port consumes them — node 1006 takes 1007 as `positive`
  // and 1008 as `negative`. Binding the wrong one swaps the prompt with the
  // negative and still renders, so this must be re-derived from node 1006's inputs
  // if the template is ever regenerated, never assumed from ordering.
  prompt: Object.freeze(["1007", "inputs", "text"]),
  negativePrompt: Object.freeze(["1008", "inputs", "text"]),
  referenceImage: Object.freeze(["1000", "inputs", "image"]),
  seed: Object.freeze(["1025", "inputs", "noise_seed"]),
  outputPrefix: Object.freeze(["1001", "inputs", "filename_prefix"]),
  // Geometry and timing are REAL slots on this lane, not workflow-owned facts as
  // they are on 2.3. The guarded lane binds them, so a producer's take length and
  // canvas actually reach the graph.
  width: Object.freeze(["1016", "inputs", "width"]),
  height: Object.freeze(["1016", "inputs", "height"]),
  fps: Object.freeze(["1014", "inputs", "value"]),
  durationSeconds: Object.freeze(["1015", "inputs", "value"]),
  // Keyframe conditioning dials. Bound only when the producer sets one, so an
  // untouched shot still renders at the blueprint's own 0.7 / 18.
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
});
