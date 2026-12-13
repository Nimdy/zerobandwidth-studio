import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * LTX 2.5 + the Ingredients IC-LoRA — reference-sheet character identity on the
 * production transformer.
 *
 * WHY THIS EXISTS
 *
 * Identity reaches a 2.5 clip through exactly one channel: the start image. That
 * makes a specific face impossible to hold across a film unless every keyframe
 * was itself conditioned on the character — and the only lane that does that
 * refuses more than one cast member, or any location, which is most real shots.
 *
 * Lightricks' Ingredients IC-LoRA solves this differently and without training:
 * it conditions generation on a composite REFERENCE SHEET — "one clean panel per
 * distinct visual element", characters as close-ups plus turnarounds. Its card
 * states plainly that "No per-character LoRA training is required." Multiple
 * characters in one sheet is the ordinary case, not an extension.
 *
 * WHICH ADAPTER (corrected 2026-11-13)
 *
 * This package was first built on the 2.3 Ingredients file, when no 2.5 one
 * existed. Since 2026-09-18 it binds Lightricks' 2.5-native
 * `ltx-2.5-22b-ic-lora-ingredients-0.9`, the only published version: the
 * byte length pinned below is the size the repository lists today (its
 * sha256 is gated there, so the pin below is the only digest held here).
 * That card trains and recommends a different shape from this graph:
 * 768x448, 121 frames at 24 fps,
 * the sheet looped into a static video of at least 121 frames, no start frame,
 * strength 1.0 ("the weights ship pre-scaled"). This graph keeps its own shape
 * (one guide frame plus a start frame, see the slot notes and
 * docs/LTX_2_5_REFERENCE.md §5b). The vendor's ComfyUI workflow
 * (`LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json`, read at
 * ComfyUI-LTXVideo `db476da`, 2026-10-13) still loads the 2.3 file at 1.3.
 *
 * So this package is a CANDIDATE by construction. It is registered so the
 * validation can run through the orchestrator like any other render, with a
 * receipt, rather than through a script reaching past it — which is how this
 * adapter was first tried, and how it pinned a card nothing could release.
 *
 * HOW IT DIFFERS FROM THE 2.3 INGREDIENTS PACKAGE
 *
 * `ltx-ingredients.json` chains CheckpointLoaderSimple -> distilled LoRA ->
 * IC-LoRA, because 2.3 ships a monolithic checkpoint and a separate distilled
 * LoRA. The 2.5 transformer already contains its distillation, so this chains
 * UNETLoader -> IC-LoRA directly with no distilled LoRA at all. That is also why
 * this manifest carries five artifacts where the 2.3 one carries three.
 *
 * NOTHING HERE IS QUALIFIED. No control Run, no parity record, no receipt, no
 * Human Review. Every take it produces is a Bounded Candidate.
 *
 * Values below come from `scripts/hash-workflow-package.mjs generate` and must
 * never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-ingredients
 */

export const LTX25_INGREDIENTS_PACKAGE_ID = "ltx25-ingredients" as const;

/** SHA-256 of the exact templates/ltx25-ingredients.json source bytes (6965, trailing newline). */
export const LTX25_INGREDIENTS_SOURCE_SHA256 =
  "4397d083cf24e7d999632e45ec98f49a6afab19eadfc0faeeeb1b290aad1ca23";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256 =
  "0ccceadee72b12fbeee75f5e1ff8bb28a4304007733a898ca46b5a0ec44fa6d5";

export const LTX25_INGREDIENTS_PACKAGE_REVISION =
  `${LTX25_INGREDIENTS_PACKAGE_ID}@sha256:${LTX25_INGREDIENTS_SOURCE_SHA256}` as const;

/**
 * Exact local model artifacts named by every registered loader in the graph.
 *
 * Array order is load-bearing: `manifestSha256` is computed over
 * `{version, artifacts}` with array order preserved. Re-ordering fails
 * verification.
 */
export const LTX25_INGREDIENTS_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    Object.freeze({
      role: "ltx-transformer" as const,
      locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
      byteLength: 21_504_034_224,
      sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1002", classType: "UNETLoader", input: "unet_name" }),
      ]),
    }),
    Object.freeze({
      role: "ic-lora" as const,
      locator: "loras/ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors",
      byteLength: 1_308_787_472,
      sha256: "ff873a5beada3c579a8137c7c53343916f78bcc9a529ba910143073fe8715e95",
      uses: Object.freeze([
        Object.freeze({ nodeId: "2001", classType: "LTXICLoRALoaderModelOnly", input: "lora_name" }),
      ]),
    }),
    Object.freeze({
      role: "text-encoder" as const,
      locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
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

export const LTX25_INGREDIENTS_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    manifestSha256: "e3d80b83540d41e0eaa08ab4853cb0705b28ef33dc1572c2e686062b7a2dd91d",
    artifacts: LTX25_INGREDIENTS_MODEL_DEPENDENCIES,
  });

/**
 * Declared slots.
 *
 * The 2.5 slots are inherited unchanged — the graft adds conditioning, it does
 * not change how duration, geometry or the prompt are bound — plus ONE new slot:
 * the reference sheet. `referenceImage` remains the I2V start frame and is a
 * separate thing from `referenceSheet`; conflating them was the first mistake in
 * the hand-built experiment, where an empty start frame made ComfyUI try to open
 * the input directory itself.
 */
export const LTX25_INGREDIENTS_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({
    id: "prompt",
    label: "Prompt",
    path: Object.freeze(["1007", "inputs", "text"]),
    valueKind: "text" as const,
    description:
      "The two-part Ingredients prompt the model card specifies: \"Reference sheet: <panels>\" then \"Generated video: <action>\". The sheet half describes what each panel IS; the video half describes what happens. Collapsing them into one paragraph is the documented way to get conditioning wrong.",
  }),
  Object.freeze({
    id: "negativePrompt",
    label: "Negative prompt",
    path: Object.freeze(["1008", "inputs", "text"]),
    valueKind: "text" as const,
    description:
      "Exclusions. Worth naming grid/split-screen/contact-sheet terms here: the guide IS a panelled sheet, so the failure mode is the render reproducing the sheet's layout instead of its subjects.",
  }),
  Object.freeze({
    id: "referenceSheet",
    label: "Reference sheet",
    path: Object.freeze(["2000", "inputs", "image"]),
    valueKind: "text" as const,
    description:
      "The composite identity sheet: one clean panel per distinct visual element, characters as close-ups plus turnarounds. It is VAE-encoded and inserted as a single guide frame at frame 0; this graph does not repeat it across the take. The guide node resizes it to exactly the output latent geometry, so sheet pixels beyond that size are discarded before the model sees them.",
  }),
  Object.freeze({
    id: "referenceImage",
    label: "Start frame",
    path: Object.freeze(["1000", "inputs", "image"]),
    valueKind: "text" as const,
    description:
      "The image-to-video start frame. Distinct from the reference sheet: this sets the opening composition, the sheet sets identity.",
  }),
  Object.freeze({
    id: "seed",
    label: "Seed",
    path: Object.freeze(["1025", "inputs", "noise_seed"]),
    valueKind: "integer" as const,
    description: "Sampler noise seed.",
  }),
  Object.freeze({
    id: "width",
    label: "Width",
    path: Object.freeze(["1016", "inputs", "width"]),
    valueKind: "integer" as const,
    description: "Render width. Must be divisible by 32 per the LTX 2.5 card.",
  }),
  Object.freeze({
    id: "height",
    label: "Height",
    path: Object.freeze(["1016", "inputs", "height"]),
    valueKind: "integer" as const,
    description: "Render height. Must be divisible by 32 per the LTX 2.5 card.",
  }),
  Object.freeze({
    id: "fps",
    label: "Frame rate",
    path: Object.freeze(["1014", "inputs", "value"]),
    valueKind: "number" as const,
    description: "Frames per second. Frame COUNT is computed in-graph as 1 + floor(fps*seconds/8)*8.",
  }),
  Object.freeze({
    id: "durationSeconds",
    label: "Take length",
    path: Object.freeze(["1015", "inputs", "value"]),
    valueKind: "number" as const,
    description: "Requested seconds, bounded by the model's 20s RoPE horizon.",
  }),
  Object.freeze({
    id: "icLoraStrength",
    label: "Reference sheet strength",
    path: Object.freeze(["2001", "inputs", "strength_model"]),
    valueKind: "number" as const,
    description:
      "IC-LoRA strength. The 2.5 Ingredients card recommends 1.0 (its weights ship pre-scaled); the ~1.4 figure was the 2.3 card's. This is the loader's strength, which is uncapped, NOT the guide strength.",
  }),
  /*
   * The two craft dials, declared 2026-08-18.
   *
   * They were absent because `ltx-reference-lane.ts` stated — in four separate
   * comments — that this graph "has no LTXVImgToVideoInplace strength or
   * preprocess compression at all". That is false, and was false when written.
   * The pinned template carries `"1017": LTXVImgToVideoInplace {"strength": 0.7}`
   * and `"1018": LTXVPreprocess {"img_compression": 18}`, at the SAME node ids
   * and the same values as `ltx25-i2v`, and neither is orphaned: 1018 feeds
   * 1017.image, 1017 feeds 2002 LTXAddVideoICLoRAGuide.latent, and 1017 is not
   * bypassed. The lane's `if (slot.group === "craft" && !path) continue;` is
   * correct code — a package that truly lacked the node must drop the dial —
   * but the path was null only because THIS list did not declare it, one file
   * away from where the comment placed the blame.
   *
   * Until now the panel offered both dials on an ingredients shot (it renders
   * the i2v package's slot list, a separate defect), froze the producer's value
   * into the admitted snapshot, and then dropped it with no throw, no log and no
   * receipt entry. A shot set to 0.95 rendered at 0.7 and nothing said so.
   */
  Object.freeze({
    id: "keyframeStrength",
    label: "Keyframe hold",
    path: Object.freeze(["1017", "inputs", "strength"]),
    valueKind: "number" as const,
    description:
      "How firmly the start frame governs the take. The template's own value is 0.7; raising it holds composition and identity harder. It cannot rescue a mis-shaped start frame; geometry first, dial second.",
  }),
  Object.freeze({
    id: "inputCompression",
    label: "Keyframe softening",
    path: Object.freeze(["1018", "inputs", "img_compression"]),
    valueKind: "integer" as const,
    description:
      "Compression applied to the start frame before conditioning. The template's own value is 18; higher softens the frame's grip on fine detail.",
  }),
  Object.freeze({
    id: "referenceLongestSide",
    label: "Keyframe resize",
    path: Object.freeze(["1010", "inputs", "resize_type.longer_size"]),
    valueKind: "integer" as const,
    description:
      "Longest-side resize of the start frame before conditioning. DERIVED from the render "
      + "geometry, not frozen: the vendor's I2V guide says the image is resized to the "
      + "configured resolution, and a fixed value downscales the keyframe below what the "
      + "render asks for and then upscales it back. Note the dotted key: ResizeImageMaskNode "
      + "uses a v3 dynamic combo and this child exists only under `scale longer dimension`.",
  }),
  Object.freeze({
    id: "outputPrefix",
    label: "Output prefix",
    path: Object.freeze(["1001", "inputs", "filename_prefix"]),
    valueKind: "text" as const,
    description: "Where the rendered file lands.",
  }),
]);

export type Ltx25IngredientsSlotId =
  (typeof LTX25_INGREDIENTS_DECLARED_SLOTS)[number]["id"];

/**
 * Slot paths, derived from the declared slots rather than restated.
 *
 * The 2.5 I2V package states its paths twice — once in its declared slots and
 * once in a `SLOT_PATHS` literal — and carries a standing warning that
 * `prompt` is node 1007 and `negativePrompt` is 1008, which are
 * indistinguishable by class or inputs and identifiable only by which
 * `LTXVConditioning` port consumes them. Binding them backwards still renders.
 * Deriving removes the chance for the two statements to disagree.
 *
 * Verified against node 1006's own wiring by test, not by reading order.
 */
export const LTX25_INGREDIENTS_SLOT_PATHS = Object.freeze(
  Object.fromEntries(
    LTX25_INGREDIENTS_DECLARED_SLOTS.map((slot) => [slot.id, slot.path]),
  ),
) as Readonly<Record<Ltx25IngredientsSlotId, readonly (string | number)[]>>;

/**
 * The literal values the pinned template carries at each bound slot.
 *
 * Used to run the substitution backwards: replace every bound slot in a
 * submitted graph with these and the result must hash to
 * `LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256`. That proves the submission is the
 * pinned template with exactly the declared substitutions and nothing else,
 * WITHOUT reading the template file — so mutable filesystem state cannot
 * launder a tampered graph.
 *
 * These are deliberately literals. Deriving them from the template would make
 * the check verify the template against itself.
 */
export const LTX25_INGREDIENTS_SOURCE_SLOT_VALUES = Object.freeze({
  prompt: "",
  negativePrompt: "",
  referenceSheet: "",
  referenceImage: "",
  seed: 42,
  width: 960,
  height: 544,
  fps: 24,
  durationSeconds: 5,
  icLoraStrength: 1,
  // MANDATORY and exact: these must be the template's own literals (node 1017
  // strength, node 1018 img_compression) or the backwards substitution stops
  // reproducing LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256 and every submission is
  // refused pre-POST by `assertPinnedLtxReferenceParity`. Do not "tidy" them to
  // match a UI default.
  keyframeStrength: 0.7,
  inputCompression: 18,
  // The template's own literal. Bound from render geometry since 2026-08-25, so
  // this is what a backward substitution must restore, not what a render sends.
  referenceLongestSide: 1536,
  outputPrefix: "video/ltx25-ingredients",
});

export const LTX25_INGREDIENTS_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "reference-sheet",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "referenceSheet",
    description: "Composite identity sheet conditioning the render.",
  }),
  Object.freeze({
    id: "start-image",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "referenceImage",
    description: "Exact image used as the image-to-video start frame.",
  }),
  Object.freeze({
    id: "clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "The rendered take with joint audio.",
  }),
]);
