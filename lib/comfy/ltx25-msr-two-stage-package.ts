import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * THE TWO-STAGE MSR lane -- the one that can actually take this app's default
 * render budget.
 *
 * Its single-stage sibling (`ltx25-msr-i2v`) samples directly at whatever raster
 * it is handed, so `ltxSingleStageBudgetRefusal` correctly refuses it at
 * `upscaled-2x`: 4x the validated pixels straight into the sampler, on a card
 * that already peaks near 100% at the validated geometry. Rendering MSR at
 * `native` instead would give faces around 70px -- below the 82px judgeable
 * floor -- so the identity numbers would mean nothing. A matched comparison
 * against the shipped two-stage lane needs MSR in two-stage form.
 *
 * TWO GUIDES, one per stage, which is what the vendor's own sample does. Stage 2
 * RESAMPLES, so an identity held only through stage 1 is re-opened by the
 * refinement pass; conditioning both stages is what keeps it closed. Each stage
 * crops its reference slots before its latent moves on -- stage 1 before the
 * upsampler (there is no reason to upscale reference tokens) and stage 2 before
 * the decode.
 *
 * LTX 2.5 + the Licon MSR adapter — MULTI-SUBJECT identity carried through the
 * whole take, not just its first frame.
 *
 * WHY THIS EXISTS
 *
 * Identity reaches a 2.5 clip through one channel: the start image. Measured on
 * this rig, that channel does not survive a long take. Over 15 seconds on the
 * shipped lane, with good 1.98 MP anchors and no occlusion excuse, both
 * characters slide -- 0.3861 -> 0.2928 and 0.4030 -> 0.3587 -- because frame 0
 * is conditioned and nothing after it is.
 *
 * MSR conditions differently. Each reference image is VAE-encoded into the SAME
 * latent space as the target video, given a learned per-slot embedding, and
 * appended at a distinct NEGATIVE temporal position. Every target token, at every
 * frame, can then retrieve from it through the model's own self-attention. The
 * references are stripped by `LTXVCropGuides` before decode, so they never appear
 * as visible frames.
 *
 * WHAT IS MEASURED, AND WHAT IS NOT
 *
 * A 15s MSR take held a flat 0.33-0.42 band across 25 samples where the shipped
 * lane's median sat on the 0.343 stranger floor. **That comparison is
 * CONFOUNDED and must not be quoted as a win**: the two clips were different
 * shots. MSR's was two people drifting together in a dark field -- low motion,
 * no occlusion -- and ours was a beach set with waving arms and a moving camera.
 * A flat band is what an easy shot produces regardless of conditioning.
 *
 * This package exists so that comparison can be run PROPERLY: same shot, same
 * seed, same references, through the orchestrator, with a receipt. It is a
 * CANDIDATE by construction and nothing it produces is qualified.
 *
 * THE ADAPTER IS A PERMANENT QUALIFICATION SURFACE
 *
 * `LTX-2.5-Licon-MSR-V1.safetensors` is a third-party adapter (LiconStudio,
 * Apache-2.0, trained on LTX 2.5) and the graph names two node classes from the
 * `ComfyUI-LTX2.5-MSR` pack. That is the same class of dependency the shipped
 * `ltx25-i2v` already carries -- it binds `LTXFloatToInt` from ComfyUI-LTXVideo
 * -- but it is a second one, and every base-model bump must revalidate it.
 *
 * FOUR SUBJECTS PLUS ONE BACKGROUND is the adapter's real shape, not five
 * subjects: the guide node takes pic1..pic4 plus a `background` slot that is
 * center-cropped to the raster while subjects get aspect-aware fitting. This
 * package binds TWO subjects today, because two is what the cast policy permits
 * and an unbound slot is a slot nobody has measured.
 *
 * Values below come from `scripts/hash-workflow-package.mjs generate` and must
 * never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-msr-two-stage
 */

export const LTX25_MSR_TWO_STAGE_PACKAGE_ID = "ltx25-msr-two-stage" as const;

/** SHA-256 of the exact templates/ltx25-msr-two-stage.json source bytes (10042, trailing newline). */
export const LTX25_MSR_TWO_STAGE_SOURCE_SHA256 =
  "6753ff9578b6aac4c749088a459173d0d65b5aff91bae77cc45ee86af043f4e6";

/** stableJsonSha256 of the parsed graph — key-sorted, every literal significant. */
export const LTX25_MSR_TWO_STAGE_SOURCE_GRAPH_SHA256 =
  "d5086e050a66459ddbdc1e539732b6f0bfb640479d04f202f15cae4bdc9c8c65";

export const LTX25_MSR_TWO_STAGE_PACKAGE_REVISION =
  `${LTX25_MSR_TWO_STAGE_PACKAGE_ID}@sha256:${LTX25_MSR_TWO_STAGE_SOURCE_SHA256}` as const;

export const LTX25_MSR_TWO_STAGE_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    Object.freeze({
      role: "diffusion-model" as const,
      locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
      byteLength: 21504034224,
      sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1002", classType: "UNETLoader", input: "unet_name" }),
      ]),
    }),
    Object.freeze({
      role: "latent-upscaler" as const,
      locator: "latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
      byteLength: 995778752,
      sha256: "eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1104", classType: "LatentUpscaleModelLoader", input: "model_name" }),
      ]),
    }),
    Object.freeze({
      role: "lora" as const,
      locator: "loras/LTX-2.5-Licon-MSR-V1.safetensors",
      byteLength: 1308840536,
      sha256: "d45cedd720e5819ccbe200a4b0ae01f7ae0e0d2966d700a24ebd4c7739515d4f",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1140", classType: "ComfyUILTX25MSRICLoRALoader", input: "lora_name" }),
      ]),
    }),
    Object.freeze({
      role: "text-encoder" as const,
      locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
      byteLength: 15372969374,
      sha256: "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1005", classType: "CLIPLoader", input: "clip_name" }),
      ]),
    }),
    Object.freeze({
      role: "audio-vae" as const,
      locator: "vae/ltx-2.5-audio-vae-bf16.safetensors",
      byteLength: 364866540,
      sha256: "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1003", classType: "VAELoader", input: "vae_name" }),
      ]),
    }),
    Object.freeze({
      role: "vae" as const,
      locator: "vae/ltx-2.5-video-vae-bf16.safetensors",
      byteLength: 1472223346,
      sha256: "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1004", classType: "VAELoader", input: "vae_name" }),
      ]),
    }),
  ]);

const LTX25_MSR_TWO_STAGE_MODEL_MANIFEST_CONTENT = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: LTX25_MSR_TWO_STAGE_MODEL_DEPENDENCIES,
});

export const LTX25_MSR_TWO_STAGE_MODEL_MANIFEST_SHA256 =
  "67a35a74f5fcac20daf9f4a1a29580a61cff4bd25d402296ba0916033aea34c4";

export const LTX25_MSR_TWO_STAGE_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  Object.freeze({
    ...LTX25_MSR_TWO_STAGE_MODEL_MANIFEST_CONTENT,
    manifestSha256: LTX25_MSR_TWO_STAGE_MODEL_MANIFEST_SHA256,
  });

/**
 * Every slot this package binds.
 *
 * `pic1`/`pic2` are the MSR reference images, and they are the reason this
 * package exists: they are conditioned for the WHOLE take, where
 * `referenceImage` conditions only frame 0. All three are bound on every Run --
 * an unbound LoadImage makes ComfyUI try to open the input directory itself.
 */
export const LTX25_MSR_TWO_STAGE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({
    id: "prompt",
    label: "Prompt",
    path: Object.freeze(["1007", "inputs", "text"]),
    valueKind: "text" as const,
    description:
      "The clip text. Do NOT name the cast here: LTX 2.5 generates joint audio, and a character name in the motion prompt is SUNG (measured 2026-08-26). Identity comes from the reference slots, not from the words.",
  }),
  Object.freeze({
    id: "negativePrompt",
    label: "Negative prompt",
    path: Object.freeze(["1008", "inputs", "text"]),
    valueKind: "text" as const,
    description:
      "Exclusions. Inert at this graph's cfg 1 -- the classifier-free-guidance delta is zero, so a negative is not evaluated rather than merely weak. Bound anyway so the receipt records what the producer chose.",
  }),
  Object.freeze({
    id: "referenceImage",
    label: "Start frame",
    path: Object.freeze(["1000", "inputs", "image"]),
    valueKind: "text" as const,
    description:
      "The image-to-video start frame, which sets the opening composition. Distinct from the MSR references: this conditions frame 0, they condition every frame.",
  }),
  Object.freeze({
    id: "msrReference1",
    label: "Subject reference 1",
    path: Object.freeze(["1142", "inputs", "image"]),
    valueKind: "text" as const,
    description:
      "First cast character's frozen Source Artifact. VAE-encoded into the video latent at negative temporal position with a learned slot embedding, retrievable by every frame through self-attention, and cropped out before decode.",
  }),
  Object.freeze({
    id: "msrReference2",
    label: "Subject reference 2",
    path: Object.freeze(["1143", "inputs", "image"]),
    valueKind: "text" as const,
    description:
      "Second cast character's frozen Source Artifact, in the adapter's second learned slot. The adapter exposes four subject slots plus a background; this package binds two, because two is what the cast policy permits.",
  }),
  Object.freeze({
    id: "seed",
    label: "Seed",
    path: Object.freeze(["1025", "inputs", "noise_seed"]),
    valueKind: "integer" as const,
    description: "Noise seed. The sampler ladder itself is package-owned.",
  }),
  Object.freeze({
    id: "width",
    label: "Width",
    path: Object.freeze(["1100", "inputs", "value"]),
    valueKind: "integer" as const,
    description: "Render width, on the /32 grid.",
  }),
  Object.freeze({
    id: "height",
    label: "Height",
    path: Object.freeze(["1101", "inputs", "value"]),
    valueKind: "integer" as const,
    description: "Render height, on the /32 grid.",
  }),
  Object.freeze({
    id: "durationSeconds",
    label: "Take length",
    path: Object.freeze(["1015", "inputs", "value"]),
    valueKind: "number" as const,
    description: "Producer-set take length. The graph derives its own frame count from length x fps.",
  }),
  Object.freeze({
    id: "fps",
    label: "Frame rate",
    path: Object.freeze(["1014", "inputs", "value"]),
    valueKind: "number" as const,
    description: "Producer-set frame rate.",
  }),
  Object.freeze({
    id: "keyframeStrength",
    label: "Start-frame adherence",
    path: Object.freeze(["1017", "inputs", "strength"]),
    valueKind: "number" as const,
    description: "How hard the start frame holds. Craft dial; unset means the package default.",
  }),
  Object.freeze({
    id: "inputCompression",
    label: "Start-frame compression",
    path: Object.freeze(["1018", "inputs", "img_compression"]),
    valueKind: "number" as const,
    description: "LTXVPreprocess compression on the start frame. Craft dial.",
  }),
  Object.freeze({
    id: "referenceLongestSide",
    label: "Start-frame resize",
    path: Object.freeze(["1010", "inputs", "resize_type.longer_size"]),
    valueKind: "number" as const,
    description: "Longest-side resize applied to the start frame before encoding. Craft dial.",
  }),
  Object.freeze({
    id: "outputPrefix",
    label: "Output prefix",
    path: Object.freeze(["1001", "inputs", "filename_prefix"]),
    valueKind: "text" as const,
    description: "Run-owned ComfyUI output prefix.",
  }),
]);

export type Ltx25MsrSlotId = (typeof LTX25_MSR_TWO_STAGE_DECLARED_SLOTS)[number]["id"];

export const LTX25_MSR_TWO_STAGE_SLOT_PATHS = Object.freeze(
  Object.fromEntries(LTX25_MSR_TWO_STAGE_DECLARED_SLOTS.map((slot) => [slot.id, slot.path])),
) as Readonly<Record<string, readonly (string | number)[]>>;

/**
 * The literal values the pinned template carries at each bound slot.
 *
 * Run the substitution BACKWARDS -- replace every bound slot in a submitted
 * graph with these -- and the result must hash to `LTX25_MSR_TWO_STAGE_SOURCE_GRAPH_SHA256`.
 * That proves a submission is the pinned template with exactly the declared
 * substitutions and nothing else, without reading the template file, so mutable
 * filesystem state cannot launder a tampered graph.
 */
export const LTX25_MSR_TWO_STAGE_SOURCE_SLOT_VALUES = Object.freeze({
  prompt: "",
  negativePrompt: "",
  referenceImage: "",
  msrReference1: "",
  msrReference2: "",
  seed: 42,
  width: 960,
  height: 512,
  durationSeconds: 5,
  fps: 24,
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1536,
  outputPrefix: "output",
});

export const LTX25_MSR_TWO_STAGE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "start-frame",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "referenceImage",
    description: "The image-to-video start frame.",
  }),
  Object.freeze({
    id: "subject-reference-1",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "msrReference1",
    description: "First cast character's hash-bound Source Artifact.",
  }),
  Object.freeze({
    id: "subject-reference-2",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "msrReference2",
    description: "Second cast character's hash-bound Source Artifact.",
  }),
  Object.freeze({
    id: "generated-video",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "One generated take with joint audio.",
  }),
]);
