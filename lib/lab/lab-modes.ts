import { LTX25_LAB_ATTENTION_PACKAGE_ID, LTX25_LAB_ATTENTION_V2_PACKAGE_ID, LTX25_LAB_ATTENTION_V3_PACKAGE_ID, LTX25_LAB_ATTENTION_V4_PACKAGE_ID, LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS, LAB_ATTENTION_SLOT_IDS, parseLabAttentionSelections } from "@/lib/lab/lab-attention-slots";
import { parseAttentionRows, parseAttentionSpans } from "@/lib/lab/prism-attention-selection";
import { LTX_KEYFRAME_RESIZE_FLOOR } from "@/lib/comfy/clip-dims";
import { RESEARCH_LAB_IMAGE_ENGINES, RESEARCH_LAB_VIEW_ENGINES } from "@/lib/research/lab-extensions";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  LTX25_LAB_BIT_DEPTHS,
  LTX25_LAB_DEV_I2V_PACKAGE_ID,
  LTX25_LAB_DEV_T2V_PACKAGE_ID,
  LTX25_LAB_DEV_VENDOR_NEGATIVE,
  LTX25_LAB_HOUSE_STAGE2_LADDER,
  LTX25_LAB_I2V_BF16_PACKAGE_ID,
  LTX25_LAB_I2V_PACKAGE_ID,
  LTX25_LAB_SAVE_CRF_HOUSE,
  LTX25_LAB_SAVE_CRF_MAX,
  LTX25_LAB_SAVE_CRF_MIN,
  LTX25_LAB_STAGE2_LADDERS,
  LTX25_LAB_STAGE2_SAMPLERS,
  LTX25_LAB_T2V_BF16_PACKAGE_ID,
  LTX25_LAB_T2V_PACKAGE_ID,
  LTX25_LAB_A2V_MODALITY_PACKAGE_ID,
  LTX25_LAB_A2V_MODALITY_REFERENCE_SCALE,
  LTX25_LAB_A2V_MODALITY_SCALE_SLOT_ID,
} from "@/lib/comfy/ltx25-lab-packages";
import {
  LTX25_LAB_ADAPTER_SLOT_ID,
  LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID,
  LTX25_LAB_I2V_ADAPTER_PACKAGE_ID,
  LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID,
  LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
  LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID,
  LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID,
  LTX25_LAB_A2V_ADAPTER_PACKAGE_ID,
} from "@/lib/comfy/ltx25-lab-adapter-packages";
import {
  LAB_PRISM_ARMS,
  LTX25_LAB_PRISM_T2V_PACKAGE_ID,
  LTX25_LAB_PRISM_T2V_BREAKTEST_PACKAGE_ID,
  LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID,
  LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_PACKAGE_ID,
  LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID,
  LTX25_LAB_PRISM_A2V_PACKAGE_ID,
  LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID,
  LTX25_LAB_PRISM_I2V_PACKAGE_ID,
} from "@/lib/comfy/ltx25-lab-prism-packages";
import { CLIP_EFFECTS, clipEffectMasterEncodePackageId, type ClipEffect } from "@/lib/projects/clip-effects";
import {
  LAB_PIXEL_UPSCALE_CEILING_STATUS,
  LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS,
  LAB_PIXEL_UPSCALE_MAX_WINDOW_FRAMES,
  LAB_UPSCALE_4K_SHORT_SIDE,
  LAB_UPSCALE_MAX_SHORT_SIDE,
  LAB_UPSCALE_MIN_SHORT_SIDE,
  LAB_V2V_CEILING_STATUS,
  LAB_V2V_MAX_LATENT_POSITIONS,
} from "@/lib/lab/lab-windows";
import { labPrismGateSentence } from "@/lib/lab/prism-parity-history";
import { LTX25_LAB_RETAKE_PACKAGE_ID } from "@/lib/comfy/ltx25-lab-retake-package";
import {
  LAB_RETAKE_CEILING_NOTE,
  LAB_RETAKE_DEFAULT_MODE,
  LAB_RETAKE_MAX_LATENT_POSITIONS,
  LAB_RETAKE_MAX_SECONDS,
  LAB_RETAKE_MODES,
  LAB_RETAKE_SAMPLERS,
} from "@/lib/lab/lab-retake";
import { LTX25_LAB_EXTEND_PACKAGE_ID } from "@/lib/comfy/ltx25-lab-extend-package";
import {
  LAB_EXTEND_CEILING_NOTE,
  LAB_EXTEND_MAX_CONTEXT_SECONDS,
  LAB_EXTEND_MAX_LATENT_POSITIONS,
  LAB_EXTEND_MAX_SECONDS,
  LAB_EXTEND_MIN_SECONDS,
  LAB_EXTEND_SAMPLERS,
} from "@/lib/lab/lab-extend";
import { LTX25_LAB_MULTISHOT_PACKAGE_IDS } from "@/lib/comfy/ltx25-lab-multishot-packages";
import {
  LAB_MULTISHOT_FRAME_GRID,
  LAB_MULTISHOT_LATER_SHOTS,
  labMultishotImageRole,
  labMultishotImageSlotId,
  labMultishotResizeSlotId,
  labMultishotStage2SlotId,
  labMultishotStartSlotId,
} from "@/lib/lab/lab-multishot";

/**
 * THE LAB'S MODE REGISTRY: which pinned packages a Lab tab can run, and which
 * of their Declared Slots the artist sets.
 *
 * This is the ONE place a new Lab mode is added (image, image to video,
 * text to video, video to video effects, upscale and, since 2026-11-20,
 * retake: one stretch of a clip regenerated, and extend: new seconds after a
 * clip's last frame). A mode is a
 * list of engines; an engine is a list of catalog package ids indexed by how
 * many ordered inputs it conditions on, plus which slot and run-input role
 * each input binds. Everything else about a package (its revision, its model
 * manifest, its slots, its House literals, its output) is read from the
 * workflow catalog on the server (`lib/lab/lab-package-bindings.ts`), so this
 * file never restates a hash or a template literal. The admission saga
 * (`lib/lab/lab-run-server.ts`) does not branch on mode: it binds the prompt,
 * the seed, the inputs, the artist's slots and the mode's derived slots into
 * whatever package this registry names, and nothing else.
 *
 * PURE MEANS PURE. There is no field here for a character, a location, an
 * item, a style contract, a negative preset or a Director. The prompt slot
 * receives the artist's bytes. What a package's own text encoder wraps around
 * those bytes is DISCLOSED on each engine (`encoderDisclosure`), read from
 * ComfyUI's tokenizer source, so the page never claims more purity than the
 * model gives.
 *
 * Lab-only graphs are NOT in the shot resolver or the shot-lane registries;
 * this registry is the only thing that offers them.
 *
 * Client-safe: plain data.
 */

export const LAB_MODE_IDS = ["image", "i2v", "t2v", "v2v", "upscale", "retake", "extend", "research"] as const;
export type LabModeId = (typeof LAB_MODE_IDS)[number];

export const LAB_MAX_SEED = 2_147_483_647;
export const LAB_MAX_SEEDS_PER_REQUEST = 8;
export const LAB_PROMPT_MAX_CHARS = 20_000;

/** A value the artist binds into a Declared Slot: a number, or the literal an enum option names. */
export type LabSlotValue = number | string;

/**
 * Where a slot sits on the page. `geometry` (size, length, frame rate) is
 * always the artist's; a `knob` is a quality lever a preset sets (House
 * leaves it at the package's own template literal); `subject` is who is in
 * the take (a registered adapter and its strength, 2026-09-28): the artist's
 * choice, set beside the words, never by a preset.
 */
export type LabSlotGroup = "geometry" | "knob" | "subject" | "selection";

export interface LabNumberSlotRule {
  readonly id: string;
  readonly label: string;
  readonly valueKind: "integer" | "number";
  readonly min: number;
  readonly max: number;
  /** For integers that must fall on a latent grid. */
  readonly multipleOf?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly default: number;
  readonly requiresExplicitValue?: true;
  readonly group: LabSlotGroup;
  readonly note?: string;
}

export interface LabEnumOption {
  readonly id: string;
  readonly label: string;
  /** The literal the slot binds (and the receipt records). */
  readonly value: LabSlotValue;
}

export interface LabEnumSlotRule {
  readonly id: string;
  readonly label: string;
  readonly valueKind: "enum";
  readonly options: readonly LabEnumOption[];
  readonly default: LabSlotValue;
  readonly group: LabSlotGroup;
  readonly note?: string;
}

/**
 * A REGISTERED ADAPTER (2026-09-28, #181 Phase 3): the value is the adapter's
 * content-addressed `lora_name`, `cockpit/<sha256>.safetensors`, exactly what
 * its Declared Slot binds. This rule checks only that shape; whether such an
 * adapter is registered, may render and whether the words carry its trigger
 * is the server's (lib/lab/lab-run-server.ts, `labAdapterAdmissionRefusal`).
 * There is no default: a package with an adapter slot renders only with one.
 */
export interface LabAdapterSlotRule {
  readonly id: string;
  readonly label: string;
  readonly valueKind: "adapter";
  readonly default: "";
  readonly group: LabSlotGroup;
  readonly note?: string;
}

export type LabAttentionJsonSlotRule = {
  readonly id: string; readonly label: string;
  readonly default: ""; readonly group: "selection"; readonly requiresExplicitValue: true; readonly note?: string;
} & ({readonly valueKind: "attention-spans"} | {readonly valueKind: "attention-rows"});
export type LabSlotRule = LabNumberSlotRule | LabEnumSlotRule | LabAdapterSlotRule | LabAttentionJsonSlotRule;

/** The only shape an adapter slot binds. */
export const LAB_ADAPTER_LORA_NAME = /^cockpit\/[a-f0-9]{64}\.safetensors$/;

/** What one ordered input of an engine is: a picture, a clip, or (the audio-to-video lanes) a song. */
export type LabInputMediaKind = "image" | "video" | "audio";

/** What an engine changes about a mode rule (a native lane's /32 grid and its native size). */
export interface LabSlotOverride {
  readonly multipleOf?: number;
  readonly default?: number;
}

export interface LabEngineDefinition {
  readonly id: string;
  readonly label: string;
  /** What distinguishes this engine, in a few words (steps, guidance). */
  readonly note: string;
  /** Catalog package id per ordered input count; null means no graph for that count. */
  readonly packagesByInputCount: readonly (string | null)[];
  /** The Declared Slot input i binds, by index. */
  readonly inputSlots: readonly string[];
  /** The run-input role (declared input artifact id) input i is staged as, by index. */
  readonly inputRoles: readonly string[];
  /** What every input is, unless `inputMediaKinds` names each one. */
  readonly inputMediaKind: "image" | "video";
  /**
   * Per ordered input, where they differ (2026-09-27): the audio-to-video
   * lanes take a start picture AND a song. Absent: every input is
   * `inputMediaKind`. Read it through `labEngineInputMediaKind`.
   */
  readonly inputMediaKinds?: readonly LabInputMediaKind[];
  /** What the package's own encoder adds around the prompt bytes. Never empty. */
  readonly encoderDisclosure: string;
  /** Per-engine changes to the mode's rules (a native lane samples on a /32 grid). */
  readonly slotOverrides?: Readonly<Record<string, LabSlotOverride>>;
  /**
   * Slots whose value must be one of a short list on THIS engine (a clip
   * effect's trained sizes). A missing value takes the list's first entry.
   */
  readonly slotChoices?: Readonly<Record<string, readonly number[]>>;
  /**
   * The x2 rearrange needs BOTH latent sides even; admission refuses an input
   * that would give it an odd one, instead of letting the model crash on it.
   */
  readonly evenLatent?: boolean;
  /**
   * A word the model card trained the adapter on, shown to the artist as a
   * hint to type. The Lab NEVER inserts it: the bound text is what was typed.
   */
  readonly triggerHint?: string | null;
  /** The model card's convention for the words, shown beside the box; never inserted either. */
  readonly convention?: string;
  /**
   * What the negative box does on this engine. Absent or "inert": every
   * guider runs CFG 1, where the negative branch cancels (§8ar). "stage-1-cfg":
   * the stage-1 guider runs real CFG, so the negative is LIVE there whenever a
   * stage-1 scale is above 1 (the page reads the scales it will send).
   */
  readonly negativeGuidance?: "inert" | "stage-1-cfg";
  /** Negatives the vendors use, shown beside the box as a hint; NEVER inserted. */
  readonly negativeHint?: string;
  /** Which preset family the video page offers on this engine (the dev lane's vendor presets). */
  readonly presetFamily?: "distilled" | "dev";
  /**
   * RETAKE A STRETCH (2026-11-20): the engine regenerates one stretch of its
   * one input clip AT THE CLIP'S OWN SIZE, in one pass over the whole clip. Its
   * admission door is `planLabRetake` (lib/lab/lab-retake.ts: the stretch, the
   * clip's frame and size grid, and the full-size ceiling), never the windowed
   * tools' generation-size arithmetic, which has no `shortSide` here.
   */
  readonly retake?: true;
  /**
   * EXTEND A CLIP (2026-11-20): the engine adds new seconds after its one
   * input clip's last frame, in one pass over the clip's last seconds and the
   * new ones at the clip's own size. Its admission door is `planLabExtend`
   * (lib/lab/lab-extend.ts: the two choices on the model's grid, the hosted
   * API's bounds, the pass ceiling and the pictures held), never the windowed
   * tools' generation-size arithmetic, which has no `shortSide` here.
   */
  readonly extend?: true;
  /**
   * NATIVE MULTI-SHOT (2026-12-09): the engine takes 2-4 stills, one per shot,
   * each written in place at its shot's start frame. Its admission door is
   * `planLabMultishot` (lib/lab/lab-multishot.ts: every start on the 8-frame
   * grid, after the one before it, inside the take).
   */
  readonly multishot?: true;
  /**
   * A RESEARCH VIEW GENERATOR (issue #18, 2026-12-11): offered only in the research mode, from the research seam; its
   * admission door is the generator's own (`researchLabAdmissionRefusal`), never the windowed tools'.
   */
  readonly research?: true;
}

/**
 * A slot the Lab computes from the artist's values rather than letting anyone
 * set it, with the SAME expression the production lane uses, so a House Lab
 * Run compiles the graph a shot would (tests/lab-house-parity.test.mjs).
 * Bound only where the package declares it.
 */
export interface LabDerivedSlot {
  readonly note: string;
  /**
   * The artist's slots it is computed from. A derived value that differs
   * while these are equal is not a consequence of a choice: the derivation
   * itself moved, and Compare counts it (lib/lab/lab-compare.ts).
   */
  readonly from: readonly string[];
  readonly derive: (values: Readonly<Record<string, LabSlotValue>>) => number;
}

/**
 * THE LATENT CEILING a video-input mode admits under: the latent positions one
 * pass may denoise beside its guide and, where only one window length was
 * watched, the longest window (`frames`). Admission probes every input clip and
 * refuses one past either bound by name; the Lab's tools cut longer clips into
 * windows that fit both (lib/lab/lab-windows.ts).
 */
export interface LabLatentCeiling {
  readonly positions: number;
  /** The longest window one pass may hold, in frames (8n+1); absent when the positions alone bound it. */
  readonly frames?: number;
  readonly status: "measured" | "unmeasured";
  readonly note: string;
}

export interface LabModeDefinition {
  readonly id: LabModeId;
  readonly label: string;
  readonly outputMediaKind: "image" | "video";
  readonly engines: readonly LabEngineDefinition[];
  /** Declared slots the artist sets in this mode, with their bounds and defaults (a package binds those it declares). */
  readonly artistSlots: readonly LabSlotRule[];
  readonly derivedSlots?: Readonly<Record<string, LabDerivedSlot>>;
  /** The largest width x height the mode admits. */
  readonly maxPixels?: number;
  /**
   * The prompt may be empty (it binds ""): the Upscale tool binds the source
   * Run's own words, or nothing. Every other mode refuses an empty prompt.
   */
  readonly promptOptional?: boolean;
  readonly latentCeiling?: LabLatentCeiling;
}

const KLEIN_INPUT_SLOTS = Object.freeze(["referenceImage", "secondReferenceImage", "thirdReferenceImage"]);
const KLEIN_INPUT_ROLES = Object.freeze(["source-image", "second-source-image", "third-source-image"]);
const LTX_INPUT_SLOTS = Object.freeze(["referenceImage", "endImage"]);
const LTX_INPUT_ROLES = Object.freeze(["start-image", "end-image"]);
/* ltx25-a2v's two declared inputs, in its own order (lib/comfy/ltx25-a2v-package.ts). */
const LTX_A2V_INPUT_SLOTS = Object.freeze(["referenceImage", "audioReference"]);
const LTX_A2V_INPUT_ROLES = Object.freeze(["start-image", "song-slice"]);
const LTX_A2V_INPUT_KINDS: readonly LabInputMediaKind[] = Object.freeze(["image", "audio"]);

/*
 * Read 2026-09-26 from ComfyUI's comfy/text_encoders (z_image.py ZImageTokenizer,
 * flux.py KleinTokenizer, lt.py + gemma4.py for LTX) on the 5090 checkout. The
 * Spark runs its own pinned build (v0.34.0); the templates have not been
 * re-read there.
 */
const Z_IMAGE_ENCODER =
  "Qwen3-4B reads your words inside its chat template: <|im_start|>user\\n{your words}<|im_end|>\\n<|im_start|>assistant\\n. Nothing else is added.";
const KLEIN_ENCODER =
  "Qwen3-4B reads your words inside its chat template: <|im_start|>user\\n{your words}<|im_end|>\\n<|im_start|>assistant\\n<think>\\n\\n</think>\\n\\n. Pictures enter as image latents (ReferenceLatent), in order, with no text about them.";
const LTX_ENCODER =
  "Gemma 4 12B (the LTX text encoder) reads your words with NO chat template: CLIPTextEncode leaves the tokenizer's skip_template on, so the text goes in as typed, padded to at least 1,024 tokens. The start picture enters as latents (LTXVImgToVideoInplace), never as words. The negative box is bound but inert: both guiders run CFG 1.";
/* The audio-to-video lane: the same words, and a song that enters as latents. */
const LTX_A2V_ENCODER = LTX_ENCODER.replace(
  " The negative box is bound but inert: both guiders run CFG 1.",
  " The song enters as latents too: the slice is encoded through the audio VAE and noise-masked to zero, so it is held fixed, never words. The negative box is bound but inert: both guiders run CFG 1.",
);
/* The dev (guided) packages: the same encoder, and a stage-1 guider that runs real CFG. */
const LTX_DEV_ENCODER = LTX_ENCODER.replace(
  " The negative box is bound but inert: both guiders run CFG 1.",
  " The negative box is LIVE in stage 1: LTXVDualCFGGuider runs CFG at the stage-1 scales (vendor 3); stage 2 runs CFG 1, where it cancels.",
);
const TEXT_ONLY = (disclosure: string): string =>
  disclosure.replace(" The start picture enters as latents (LTXVImgToVideoInplace), never as words.", " No picture: both image-conditioning nodes are bypassed.");

/* Native multi-shot (2026-12-09): one still per shot, shot 1's first. */
const LTX_MULTISHOT_INPUT_SLOTS = Object.freeze(["referenceImage", ...LAB_MULTISHOT_LATER_SHOTS.map(labMultishotImageSlotId)]);
const LTX_MULTISHOT_INPUT_ROLES = Object.freeze([1, ...LAB_MULTISHOT_LATER_SHOTS].map(labMultishotImageRole));
const LTX_MULTISHOT_ENCODER = LTX_ENCODER.replace(
  " The start picture enters as latents (LTXVImgToVideoInplace), never as words.",
  " Each shot's still enters as latents written in place at its shot's start frame (LTXVImgToVideoInplaceKJ, both stages), never as words; nothing is added to the paragraph about them.",
);

/**
 * The negatives the two vendor references use, SHOWN beside the dev lane's
 * negative box and never inserted: the Lab binds only what is typed.
 */
const DEV_NEGATIVE_HINT =
  `The vendor ComfyUI dev graph's negative is "${LTX25_LAB_DEV_VENDOR_NEGATIVE}"; the Python pipeline uses the long DEFAULT_NEGATIVE_PROMPT in ltx_pipelines/utils/constants.py (63 comma-separated terms). Neither is inserted: the box binds exactly what you type, and empty is valid.`;

const DEV_ENGINE_NOTE =
  "the vendor's dev two-stage graph: the dev transformer guided at CFG 3 for 20 steps, the distilled LoRA 0.5 in stage 2. The guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; unmeasured; nothing falls back to the distilled lane";

/** The two-stage lanes render at half size and upscale x2, so both axes are multiples of 64. */
const TWO_STAGE_QUANTUM = 64;
/** A native (single-stage) lane samples at full size on LTX's /32 grid, qualified at 960x544. */
const NATIVE_OVERRIDES = Object.freeze({
  width: Object.freeze({ multipleOf: 32, default: 960 }),
  height: Object.freeze({ multipleOf: 32, default: 544 }),
});

/** The production output budget (1920x1088); nothing larger has been measured on the Spark. */
const LTX_MAX_PIXELS = 1920 * 1088;

const knob = (rule: Omit<LabNumberSlotRule, "group">): LabNumberSlotRule => Object.freeze({ ...rule, group: "knob" as const });
const geometry = (rule: Omit<LabNumberSlotRule, "group">): LabNumberSlotRule => Object.freeze({ ...rule, group: "geometry" as const });

const LTX_GEOMETRY: readonly LabSlotRule[] = Object.freeze([
  geometry({ id: "width", label: "Width", valueKind: "integer", min: 256, max: 1920, multipleOf: TWO_STAGE_QUANTUM, default: 1920, unit: "px" }),
  geometry({ id: "height", label: "Height", valueKind: "integer", min: 256, max: 1920, multipleOf: TWO_STAGE_QUANTUM, default: 1088, unit: "px" }),
  geometry({
    id: "durationSeconds", label: "Length", valueKind: "number", min: 1, max: LTX25_MAX_SECONDS, step: 0.5, default: 5, unit: "s",
    note: "The graph derives the frame count itself (1 + floor(fps x seconds / 8) x 8). 16.04 s is the longest take measured; 20 s is the model's own ceiling.",
  }),
  geometry({ id: "fps", label: "Frame rate", valueKind: "integer", min: 8, max: 60, default: 24, unit: "fps" }),
]);

const STAGE2_LADDER_RULE: LabEnumSlotRule = Object.freeze({
  id: "stage2Ladder",
  label: "Stage-2 re-noise ladder",
  valueKind: "enum" as const,
  group: "knob" as const,
  options: Object.freeze(LTX25_LAB_STAGE2_LADDERS.map((ladder) => Object.freeze({ id: ladder.id, label: ladder.label, value: ladder.sigmas }))),
  default: LTX25_LAB_HOUSE_STAGE2_LADDER.sigmas,
  note: "How hard the full-size refinement repaints. Unmeasured (MEASURED_REFERENCE §8l names it the detail lever).",
});
const STAGE2_SAMPLER_RULE: LabEnumSlotRule = Object.freeze({
  id: "stage2Sampler",
  label: "Stage-2 sampler",
  valueKind: "enum" as const,
  group: "knob" as const,
  options: Object.freeze(LTX25_LAB_STAGE2_SAMPLERS.map((sampler) => Object.freeze({ id: sampler.id, label: sampler.label, value: sampler.id }))),
  default: LTX25_LAB_STAGE2_SAMPLERS[0].id,
  note: "Lightricks' own T2V/I2V blueprint samples stage 2 on euler; production samples both stages on euler_ancestral. Unmeasured.",
});
const BIT_DEPTH_RULE: LabEnumSlotRule = Object.freeze({
  id: "bitDepth",
  label: "Bit depth",
  valueKind: "enum" as const,
  group: "knob" as const,
  options: Object.freeze(LTX25_LAB_BIT_DEPTHS.map((depth) => Object.freeze({
    id: `${depth}-bit`,
    label: depth === 8 ? "8-bit (House; plays in the browser)" : "10-bit (High 10; most browsers will not play it inline)",
    value: depth,
  }))),
  default: 8,
  note: "Check the first 10-bit file's pix_fmt and SEI before calling it 10-bit.",
});

const SAVE_CRF_RULE: LabNumberSlotRule = knob({
  id: "saveCrf", label: "Save quality (x264 CRF)", valueKind: "integer", min: LTX25_LAB_SAVE_CRF_MIN, max: LTX25_LAB_SAVE_CRF_MAX, default: LTX25_LAB_SAVE_CRF_HOUSE,
  note: "23 is what production's codec auto gives; 12 is the Phase 1 master. 0 is refused: lossless x264 is High 4:4:4, which browsers do not play.",
});

const STAGE2_KNOBS: readonly LabSlotRule[] = Object.freeze([
  STAGE2_LADDER_RULE,
  knob({ id: "stage2Seed", label: "Stage-2 seed", valueKind: "integer", min: 0, max: LAB_MAX_SEED, default: 42, note: "Production fixes it at 42." }),
  STAGE2_SAMPLER_RULE,
  SAVE_CRF_RULE,
  BIT_DEPTH_RULE,
]);

/*
 * RETAKE A STRETCH (2026-11-20). The stretch's two ends are the artist's and
 * have no default: a retake without them would regenerate a range nobody
 * chose. Where they sit against the clip (inside it, 2 s or more, on LTX's
 * frame grid) is checked against the clip itself by `planLabRetake`, at the
 * page and at the Lab's door.
 */
const RETAKE_STRETCH_NOTE =
  "In seconds of the source clip. LTX regenerates pictures eight frames at a time: the mask node rounds the start up and the end down to those boundaries, which is where the page's handles sit.";
const RETAKE_RULES: readonly LabSlotRule[] = Object.freeze([
  geometry({ id: "startSeconds", label: "Stretch starts", valueKind: "number", min: 0, max: LAB_RETAKE_MAX_SECONDS, step: 0.0001, unit: "s", default: 0, requiresExplicitValue: true, note: RETAKE_STRETCH_NOTE }),
  geometry({ id: "endSeconds", label: "Stretch ends", valueKind: "number", min: 0, max: LAB_RETAKE_MAX_SECONDS, step: 0.0001, unit: "s", default: 2, requiresExplicitValue: true, note: `${RETAKE_STRETCH_NOTE} The end is exclusive.` }),
  Object.freeze({
    id: "retakeMode",
    label: "What is retaken",
    valueKind: "enum" as const,
    group: "geometry" as const,
    options: Object.freeze(LAB_RETAKE_MODES.map((mode) => Object.freeze({ id: mode.id, label: mode.label, value: mode.id }))),
    default: LAB_RETAKE_DEFAULT_MODE,
    note: "The hosted Retake API's three modes, by its own names; both is its default. What is not retaken is taken from the source itself.",
  }),
  Object.freeze({
    id: "sampler",
    label: "Sampler",
    valueKind: "enum" as const,
    group: "knob" as const,
    options: Object.freeze(LAB_RETAKE_SAMPLERS.map((sampler) => Object.freeze({ id: sampler.id, label: sampler.label, value: sampler.id }))),
    default: LAB_RETAKE_SAMPLERS[0].id,
    note: "House is Lightricks' RetakePipeline (a plain Euler loop over the distilled ladder). Unmeasured.",
  }),
  SAVE_CRF_RULE,
  BIT_DEPTH_RULE,
]);

/*
 * EXTEND A CLIP (2026-11-20). How much is read and how much is added are the
 * artist's and have no default: the hosted API's own default context ("as much
 * of the input as fits") is offered by the page as an explicit value, never
 * filled in at the door. Where they sit against the clip (on the model's
 * grid, inside the clip, within the hosted API's bounds, the model's 20 s and
 * the Spark's ceilings) is checked against the clip itself by `planLabExtend`,
 * at the page and at the Lab's door.
 */
const EXTEND_RULES: readonly LabSlotRule[] = Object.freeze([
  geometry({
    id: "contextSeconds", label: "Context read", valueKind: "number", min: 0, max: LAB_EXTEND_MAX_CONTEXT_SECONDS, step: 0.0001, unit: "s", default: 3.0417, requiresExplicitValue: true,
    note: "Seconds at the clip's end the model reads and holds, a whole number of frames that is 8n+1 (at least 17); the hosted Extend API reads at most 20 s.",
  }),
  geometry({
    id: "extendSeconds", label: "Seconds added", valueKind: "number", min: LAB_EXTEND_MIN_SECONDS, max: LAB_EXTEND_MAX_SECONDS, step: 0.0001, unit: "s", default: 5, requiresExplicitValue: true,
    note: "Seconds added after the clip's last frame, a whole number of frames that is a multiple of 8; the hosted Extend API adds 2 to 20 s, and the context plus the new seconds at most 505 frames.",
  }),
  Object.freeze({
    id: "sampler",
    label: "Sampler",
    valueKind: "enum" as const,
    group: "knob" as const,
    options: Object.freeze(LAB_EXTEND_SAMPLERS.map((sampler) => Object.freeze({ id: sampler.id, label: sampler.label, value: sampler.id }))),
    default: LAB_EXTEND_SAMPLERS[0].id,
    note: "House is Lightricks' DistilledPipeline, whose long-video carry this follows: ancestral Euler on a 2.5 checkpoint. Unmeasured.",
  }),
  SAVE_CRF_RULE,
  BIT_DEPTH_RULE,
]);

/*
 * THE DEV (GUIDED) LEVERS (2026-09-26). Only the dev packages declare these
 * slots, so no other package ever shows them (`labSlotRules` filters by the
 * package's Declared Slots). The defaults are the vendor ComfyUI dev graph's
 * own template literals; every value here is UNMEASURED on the Spark.
 */
const DEV_KNOBS: readonly LabSlotRule[] = Object.freeze([
  knob({
    id: "stage1Steps", label: "Stage-1 steps (dev)", valueKind: "integer", min: 8, max: 60, step: 1, default: 20,
    note: "Unmeasured. Vendor ComfyUI graph 20 (its note: at least 20 for the dev model), the Python pipeline 30. Each step is two passes at CFG > 1, three with STG.",
  }),
  knob({
    id: "stage1VideoCfg", label: "Stage-1 video CFG (dev)", valueKind: "number", min: 1, max: 10, step: 0.1, default: 3,
    note: "Unmeasured. Vendor ComfyUI graph and the Python pipeline both 3. Above 1 the negative is live.",
  }),
  knob({
    id: "stage1AudioCfg", label: "Stage-1 audio CFG (dev)", valueKind: "number", min: 1, max: 10, step: 0.1, default: 3,
    note: "Unmeasured. Vendor ComfyUI graph 3, the Python pipeline 7. Unequal video and audio scales take the guider's dual path.",
  }),
  knob({
    id: "stage2LoraStrength", label: "Stage-2 distilled LoRA (dev)", valueKind: "number", min: 0, max: 1.5, step: 0.05, default: 0.5,
    note: "Unmeasured. Vendor ComfyUI graph 0.5; the Python pipeline defaults to 1.0 (its CLI example 0.8). Stage 2 only.",
  }),
  knob({
    id: "stage1StgScale", label: "Stage-1 STG scale (dev)", valueKind: "number", min: 0, max: 3, step: 0.05, default: 0,
    note: "Unmeasured. 0 is an exact passthrough (the vendor ComfyUI graph has no STG); the Python pipeline runs 1.0 on block 28 with a 0.7 rescale this graph does not carry. Adds a third pass per step.",
  }),
]);

/*
 * THE PRISM'S ARM SWITCHES (2026-09-27). Only the prism packages declare these
 * slots (lib/comfy/ltx25-lab-prism-packages.ts), so no other package shows
 * them. Each is 0 or 1 on one PrimitiveInt that drives the same arm on both
 * stages' CockpitObservingGuider; House is every arm off, a pure observer.
 */
const ATTENTION_SELECTION_RULES: readonly LabSlotRule[] = Object.freeze([
 Object.freeze({id:"attentionSpans",label:"Exact prompt spans (JSON)",valueKind:"attention-spans",default:"",group:"selection",requiresExplicitValue:true,note:'One to six objects: {"text":"exact words","startUtf16":0,"endUtf16":11}. UTF-16 offsets, end excluded. No words are selected automatically.'} as const),
 ...([1,2] as const).flatMap((stage): LabSlotRule[] => [
  Object.freeze({id:`attentionStage${stage}Block`,label:`Stage ${stage} block index`,valueKind:"integer",min:0,max:47,default:-1,group:"selection",requiresExplicitValue:true,note:"Zero-based index in this revision’s 48 transformer blocks."}),
  Object.freeze({id:`attentionStage${stage}Callback`,label:`Stage ${stage} callback index`,valueKind:"integer",min:0,max:stage===1?7:2,default:-1,group:"selection",requiresExplicitValue:true,note:"Zero-based actual callback. Stage 2 must also fit the selected re-noise ladder."}),
  Object.freeze({id:`attentionStage${stage}Rows`,label:`Stage ${stage} sparse query rows (JSON)`,valueKind:"attention-rows",default:"",group:"selection",requiresExplicitValue:true,note:"One to eight distinct integer row indices. Actual query grid is witnessed during execution; no face region is inferred."}),
 ]),
]);

const PRISM_ARM_KNOBS: readonly LabSlotRule[] = Object.freeze(LAB_PRISM_ARMS.map((arm): LabEnumSlotRule => Object.freeze({
  id: arm.slotId,
  label: arm.label,
  valueKind: "enum" as const,
  group: "knob" as const,
  options: Object.freeze([
    Object.freeze({ id: "off", label: "Off", value: 0 }),
    Object.freeze({ id: "on", label: "On", value: 1 }),
  ]),
  default: 0,
  note: `One-step ${arm.kind === "intervention" ? "intervention" : "counterfactual input"} at every step of the real take: ${arm.meaning}. Recorded beside the real prediction; never fed back. Each arm on adds one forward pass per step.`,
})));

/*
 * Each lane's gate is its own (scripts/lab-prism-parity.py --lane): an i2v PASS never covers the a2v lane.
 * The gate clause is READ from that lane's recorded verdict (lib/lab/prism-parity-history.ts, the
 * harness's own file): a PASS names its scope, seeds and revision, and one scoped to video makes no audio
 * claim; a pending or failed gate calls the tensors an unverified observation.
 */
const prismEngineNote = (lane: "i2v" | "a2v" | "t2v" | "t2v-adapter"): string =>
  `the Lab fork with cockpit-taps' observers in place of its two guiders: the real prediction is computed alone and returned unchanged, and every step's guesses are recorded; arms are one-step counterfactuals on the real take. ${labPrismGateSentence(lane)}`;

/*
 * WHO'S IN IT (2026-09-28, #181 Phase 3). Only the adapter-capable forks
 * declare these slots (lib/comfy/ltx25-lab-adapter-packages.ts), so no other
 * package shows them. The adapter is chosen per Run, bound by its SHA-256, and
 * recorded in the receipt's model manifest; nothing adds its trigger.
 */
const ADAPTER_RULES: readonly LabSlotRule[] = Object.freeze([
  Object.freeze({
    id: LTX25_LAB_ADAPTER_SLOT_ID,
    label: "Who's in it (adapter)",
    valueKind: "adapter" as const,
    default: "" as const,
    group: "subject" as const,
    note: "A registered adapter, by its SHA-256. Its trigger must be in your words as a word of its own; the Lab never adds it.",
  }),
  Object.freeze({
    id: LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID,
    label: "Adapter strength",
    valueKind: "number" as const,
    min: 0,
    max: 2,
    step: 0.05,
    default: 1,
    group: "subject" as const,
    note: "LoraLoaderModelOnly's strength on both stages. 0 returns the model untouched before the file is opened (a passthrough, not proof it loads). The selected adapter and strength are recorded per Run; inspect its receipt and memory observations for evidence.",
  }),
]);

/** What an adapter fork's encoder disclosure adds: the words are still exactly the artist's. */
const ADAPTER_DISCLOSURE = (disclosure: string): string =>
  `${disclosure} An adapter (a LoRA registered here) patches the transformer for both stages at the chosen strength; its trigger reaches the model only if you typed it, and a Run without it is refused. A trigger is a made-up word with no gender, so name a person's pronoun in the words too: on the distilled forks Bandwidth's adapters drew a man without one.`;

/** The one derivation the shot lane uses (lib/comfy/ltx-reference-lane.ts `referenceLongestSide`). */
const KEYFRAME_RESIZE_FROM = Object.freeze(["width", "height"]);
const keyframeResize = (values: Readonly<Record<string, LabSlotValue>>): number =>
  Math.max(LTX_KEYFRAME_RESIZE_FLOOR, Number(values.width), Number(values.height));

/*
 * The LTX 2.5 graphs encode the words with Gemma through CLIPTextEncode and
 * LTXVConditioning; the IC-LoRA graphs carry no system prompt and no enhancer
 * (both off in the official V2V graph, absent here). Read from the templates.
 */
/* The retake: the same encoder, and the clip itself as latents. */
const LTX_RETAKE_ENCODER = LTX_ENCODER.replace(
  " The start picture enters as latents (LTXVImgToVideoInplace), never as words. The negative box is bound but inert: both guiders run CFG 1.",
  " The clip enters as latents (its pictures through the video VAE, its sound through the audio VAE), never as words, and every latent outside the stretch is held as it was. The graph's negative is empty and is not a slot; its one guider runs CFG 1.",
);

/* The extend: the same encoder, and the clip's last seconds as latents. */
const LTX_EXTEND_ENCODER = LTX_ENCODER.replace(
  " The start picture enters as latents (LTXVImgToVideoInplace), never as words. The negative box is bound but inert: both guiders run CFG 1.",
  " The clip's last seconds enter as latents (their pictures through the video VAE, their sound through the audio VAE), never as words, and are held as they are while the new seconds are made. The graph's negative is empty and is not a slot; its one guider runs CFG 1.",
);

const LTX_IC_LORA_ENCODER =
  "Gemma (INT8) reads your words through CLIPTextEncode, as typed; the graph adds no system prompt and runs no prompt enhancer. The negative text is empty and is not a slot; at CFG 1 it would do nothing anyway.";

/** The effect's trained word, as its own draft spells it: what the artist may choose to type. */
const EFFECT_TRIGGERS: Readonly<Record<string, string | null>> = Object.freeze({
  deblur: "DEBLUR",
  decompression: "ENHANCE QUALITY",
  colorization: "COLORIZE",
  "day-to-night": null,
  "clean-plate": null,
  "water-simulation": "ADD WATER",
  "pixel-upscaler-x2": null,
});

/**
 * One Video -> Video engine per clip effect and save: House is the production
 * package (x264's own CRF 23), `-crf12` its CRF-12 master revision. Both are
 * the production graphs, bound to Lab inputs in library scope.
 */
function v2vEngine(effect: ClipEffect, crf12: boolean): LabEngineDefinition {
  const trigger = EFFECT_TRIGGERS[effect.id] ?? null;
  return Object.freeze({
    id: crf12 ? `${effect.id}-crf12` : effect.id,
    label: crf12 ? `${effect.label} · CRF 12 save` : effect.label,
    note: crf12 ? "the production graph, saved at CRF 12 (unmeasured on the Spark)" : "the production graph, as a shot's effect runs it (House)",
    packagesByInputCount: Object.freeze([null, crf12 ? clipEffectMasterEncodePackageId(effect) : effect.packageId]),
    inputSlots: Object.freeze(["sourceVideo"]),
    inputRoles: Object.freeze(["source-video"]),
    inputMediaKind: "video" as const,
    encoderDisclosure: LTX_IC_LORA_ENCODER,
    slotChoices: Object.freeze({ shortSide: Object.freeze([...effect.sizes]) }),
    evenLatent: effect.id === "pixel-upscaler-x2",
    triggerHint: trigger,
    convention: `${effect.hint} ${effect.sizeHint}`,
  });
}

export const LAB_MODES: Readonly<Record<LabModeId, LabModeDefinition>> = Object.freeze({
  image: Object.freeze({
    id: "image",
    label: "Image",
    outputMediaKind: "image",
    engines: Object.freeze([
      Object.freeze({
        id: "z-image-turbo",
        label: "Z-Image Turbo",
        note: "8 steps, CFG 1; words only",
        packagesByInputCount: Object.freeze(["z-image-turbo"]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: `${Z_IMAGE_ENCODER} At CFG 1 the negative branch is zeroed.`,
      }),
      Object.freeze({
        id: "z-image-base",
        label: "Z-Image Base",
        note: "25 steps, CFG 4; words only",
        packagesByInputCount: Object.freeze(["z-image-base"]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: `${Z_IMAGE_ENCODER} The graph's negative text is empty and is not a slot.`,
      }),
      Object.freeze({
        id: "flux2-klein",
        label: "FLUX.2 klein 4B",
        note: "distilled: 4 steps, CFG 1; words, or edit 1-3 pictures",
        packagesByInputCount: Object.freeze([
          "flux2-klein-4b", "flux2-klein-4b-edit", "flux2-klein-4b-edit-two-reference", "flux2-klein-4b-edit-three-reference",
        ]),
        inputSlots: KLEIN_INPUT_SLOTS,
        inputRoles: KLEIN_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: `${KLEIN_ENCODER} Pictures are resampled to 1 MP with nearest-exact.`,
      }),
      Object.freeze({
        id: "flux2-klein-base",
        label: "FLUX.2 klein base 4B",
        note: "house: 20 steps, CFG 5; words, or edit 1-3 pictures",
        packagesByInputCount: Object.freeze([
          "flux2-klein-base-4b", "flux2-klein-base-4b-edit", "flux2-klein-base-4b-edit-two-reference", "flux2-klein-base-4b-edit-three-reference",
        ]),
        inputSlots: KLEIN_INPUT_SLOTS,
        inputRoles: KLEIN_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: `${KLEIN_ENCODER} Pictures are resampled to 1 MP with nearest-exact. The negative text is empty.`,
      }),
      Object.freeze({
        id: "flux2-klein-base-card",
        label: "FLUX.2 klein base 4B · card settings",
        note: "model card: 50 steps, CFG 4, lanczos references; unmeasured",
        packagesByInputCount: Object.freeze([
          "flux2-klein-base-4b-card", "flux2-klein-base-4b-card-edit", "flux2-klein-base-4b-card-edit-two-reference", "flux2-klein-base-4b-card-edit-three-reference",
        ]),
        inputSlots: KLEIN_INPUT_SLOTS,
        inputRoles: KLEIN_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: `${KLEIN_ENCODER} Pictures are resampled to 1 MP with lanczos. The negative text is empty.`,
      }),
      /* Switched-on research engines (lib/research/lab-extensions.ts): none unless their research switch is on. */
      ...RESEARCH_LAB_IMAGE_ENGINES,
    ]),
    artistSlots: Object.freeze([
      geometry({ id: "width", label: "Width", valueKind: "integer", min: 256, max: 2048, multipleOf: 16, default: 1344 }),
      geometry({ id: "height", label: "Height", valueKind: "integer", min: 256, max: 2048, multipleOf: 16, default: 768 }),
    ]),
    maxPixels: 4_194_304,
  }),

  /*
   * IMAGE TO VIDEO (lab plan steps 5 and 6). The engines are, in order: the
   * production two-stage lanes UNCHANGED (the House control: INT8 with the
   * first-and-last bridge as its two-picture graph, and the Spark's BF16
   * pin), the Phase 1 CRF-12 revisions of the same two lanes, the Lab fork
   * whose quality levers are slots (INT8 and BF16 twins), the dev (guided)
   * package (the non-distilled transformer at real CFG, unmeasured), and the
   * other production clip lanes as controls. `lib/lab/lab-video-presets.ts`
   * maps the page's lane + precision + preset onto these ids.
   */
  i2v: Object.freeze({
    id: "i2v",
    label: "Image → Video",
    outputMediaKind: "video",
    engines: Object.freeze([
      Object.freeze({
        id: "ltx-two-stage",
        label: "LTX 2.5 two-stage · INT8 (production)",
        note: "the production lane, unchanged; an end picture runs the production first-and-last bridge",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-two-stage", "ltx25-i2v-bridge"]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      Object.freeze({
        id: "ltx-two-stage-bf16",
        label: "LTX 2.5 two-stage · BF16 (production)",
        note: "the Spark's BF16 pin, unchanged; the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to INT8",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-two-stage-bf16", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      Object.freeze({
        id: "ltx-two-stage-crf12",
        label: "LTX 2.5 two-stage · INT8, CRF 12 save (Phase 1)",
        note: "the production lanes' Phase 1 master-encode revisions",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-two-stage-crf12", "ltx25-i2v-bridge-crf12"]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      Object.freeze({
        id: "ltx-lab",
        label: "LTX 2.5 two-stage · INT8 (Lab fork)",
        note: "production's graph with the stage-2 ladder, seed, sampler and hold and the save encode as slots",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_I2V_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      Object.freeze({
        id: "ltx-lab-bf16",
        label: "LTX 2.5 two-stage · BF16 (Lab fork)",
        note: "the BF16 twin of the Lab fork; the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to INT8",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_I2V_BF16_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      /*
       * THE ADAPTER FORKS (2026-09-28, #181 Phase 3): the Lab fork with one
       * registered adapter on both guiders. The page routes here when "Who's
       * in it" names an adapter; House there is the fork at production's
       * values plus the adapter.
       */
      Object.freeze({
        id: "ltx-lab-adapter",
        label: "LTX 2.5 two-stage · INT8 (Lab fork) + adapter",
        note: "the Lab fork with one registered adapter (LoraLoaderModelOnly on both guiders, the slow-motion lane's splice); its exact adapter bytes, strength and execution are recorded per Run",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_I2V_ADAPTER_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(LTX_ENCODER),
      }),
      Object.freeze({
        id: "ltx-lab-adapter-bf16",
        label: "LTX 2.5 two-stage · BF16 (Lab fork) + adapter",
        note: "the BF16 twin of the adapter fork; the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to INT8",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(LTX_ENCODER),
      }),
      /*
       * THE COUNTERFACTUAL PRISM (2026-09-27): the Lab fork observed from
       * inside by the cockpit-taps node pack, and its break-test twin, which
       * batches the real pass with an arm on purpose so the parity gate can
       * be seen to fail. Neither is on the page's lane picker; the Prism's
       * UI comes after the gate.
       */
      Object.freeze({
        id: "ltx-lab-prism",
        label: "Prism · LTX 2.5 two-stage INT8, observed (Lab)",
        note: `${prismEngineNote("i2v")} Here DEAF means deaf to the sound the model is inventing: this lane never hears your song.`,
        packagesByInputCount: Object.freeze([null, LTX25_LAB_PRISM_I2V_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: `${LTX_ENCODER} The UNPROMPTED arm encodes an empty string through the same encoder and frame rate; the NEGATIVE arm runs the negative box's encoding as the prompt.`,
      }),
      Object.freeze({
        id: "ltx-lab-prism-breaktest",
        label: "Prism break-test · the real pass batched on purpose (Lab)",
        note: "the parity gate's break-test: the real prediction shares ONE forward with the NEGATIVE arm, which is on. Its take must NOT decode to its twin's pixels; it is never a result",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: `${LTX_ENCODER} The NEGATIVE arm runs the negative box's encoding as the prompt, batched with the real pass.`,
      }),
      /*
       * AUDIO TO VIDEO (2026-09-27): the production a2v lane as the Prism's
       * untapped control, and the Prism on it. Two ordered inputs, a start
       * picture and a song (staged whole; the graph trims the slice from
       * `audioStartSeconds` for the take's own length, and admission refuses
       * a slice that would run past the end of the song). Not on the page's
       * lane picker.
       */
      Object.freeze({
        id: "ltx-a2v",
        label: "LTX 2.5 audio to video (production control)",
        note: "the production a2v lane, unchanged: the song slice is encoded through the audio VAE and held fixed through both stages",
        packagesByInputCount: Object.freeze([null, null, "ltx25-a2v"]),
        inputSlots: LTX_A2V_INPUT_SLOTS,
        inputRoles: LTX_A2V_INPUT_ROLES,
        inputMediaKind: "image",
        inputMediaKinds: LTX_A2V_INPUT_KINDS,
        encoderDisclosure: LTX_A2V_ENCODER,
      }),
      Object.freeze({
        id: "ltx-lab-prism-a2v",
        label: "Prism · LTX 2.5 audio to video, observed (Lab)",
        note: `${prismEngineNote("a2v")} Here DEAF means deaf to your song.`,
        packagesByInputCount: Object.freeze([null, null, LTX25_LAB_PRISM_A2V_PACKAGE_ID]),
        inputSlots: LTX_A2V_INPUT_SLOTS,
        inputRoles: LTX_A2V_INPUT_ROLES,
        inputMediaKind: "image",
        inputMediaKinds: LTX_A2V_INPUT_KINDS,
        encoderDisclosure: `${LTX_A2V_ENCODER} The UNPROMPTED arm encodes an empty string through the same encoder and frame rate.`,
      }),
      /* The a2v lane's own break-test: its gate is its own, never the i2v fork's. */
      Object.freeze({
        id: "ltx-lab-prism-a2v-breaktest",
        label: "Prism break-test · audio to video, the real pass batched on purpose (Lab)",
        note: "the a2v parity gate's break-test: the real prediction shares ONE forward with the NEGATIVE arm, which is on. Its take must NOT decode to its twin's (ltx25-a2v) pixels; it is never a result",
        packagesByInputCount: Object.freeze([null, null, LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID]),
        inputSlots: LTX_A2V_INPUT_SLOTS,
        inputRoles: LTX_A2V_INPUT_ROLES,
        inputMediaKind: "image",
        inputMediaKinds: LTX_A2V_INPUT_KINDS,
        encoderDisclosure: `${LTX_A2V_ENCODER} The NEGATIVE arm runs the negative box's encoding as the prompt, batched with the real pass.`,
      }),
      /*
       * LIP SYNC, TWO LAB FORKS OF THE a2v LANE (2026-11-23, the owner's
       * decision B). Lightricks' one documented lip-sync control, cross-modal
       * (modality) guidance on stage 1 as their A2VidPipelineTwoStage places
       * it (lib/comfy/ltx25-lab-packages.ts); and the lane with a trained
       * adapter, for a speaking take of a character who has one
       * (lib/comfy/ltx25-lab-adapter-packages.ts). Both take a start picture
       * and a song or line, like `ltx-a2v`, and both are unmeasured. Not on
       * the page's lane picker.
       */
      Object.freeze({
        id: "ltx-lab-a2v-modality",
        label: "LTX 2.5 audio to video + modality guidance (Lab)",
        note: "the production a2v lane with Lightricks' cross-modal (a2v) guidance on stage 1, where their A2VidPipelineTwoStage puts it; one extra pass per stage-1 step; the song held fixed through both stages; unmeasured on the distilled transformer at CFG 1",
        packagesByInputCount: Object.freeze([null, null, LTX25_LAB_A2V_MODALITY_PACKAGE_ID]),
        inputSlots: LTX_A2V_INPUT_SLOTS,
        inputRoles: LTX_A2V_INPUT_ROLES,
        inputMediaKind: "image",
        inputMediaKinds: LTX_A2V_INPUT_KINDS,
        encoderDisclosure: `${LTX_A2V_ENCODER} The modality guidance adds no words: each stage-1 step runs the same words again with the picture and the sound cut off from each other, and steers away from that pass.`,
      }),
      Object.freeze({
        id: "ltx-lab-a2v-adapter",
        label: "LTX 2.5 audio to video · INT8 (Lab) + adapter",
        note: "the production a2v lane with one registered adapter (LoraLoaderModelOnly on both guiders, the adapter forks' splice); the song held fixed through both stages; its exact adapter bytes, strength and execution are recorded per Run; unmeasured",
        packagesByInputCount: Object.freeze([null, null, LTX25_LAB_A2V_ADAPTER_PACKAGE_ID]),
        inputSlots: LTX_A2V_INPUT_SLOTS,
        inputRoles: LTX_A2V_INPUT_ROLES,
        inputMediaKind: "image",
        inputMediaKinds: LTX_A2V_INPUT_KINDS,
        encoderDisclosure: ADAPTER_DISCLOSURE(LTX_A2V_ENCODER),
      }),
      /*
       * THE DEV TRANSFORMER, GUIDED (2026-09-26): the vendor's dev two-stage
       * graph on the Lab fork (lib/comfy/ltx25-lab-packages.ts, "Dev
       * (guided)"). Built and unmeasured; the negative is live in stage 1.
       */
      Object.freeze({
        id: "ltx-lab-dev",
        label: "Dev (guided) · INT8 (Lab)",
        note: DEV_ENGINE_NOTE,
        packagesByInputCount: Object.freeze([null, LTX25_LAB_DEV_I2V_PACKAGE_ID, null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_DEV_ENCODER,
        negativeGuidance: "stage-1-cfg",
        negativeHint: DEV_NEGATIVE_HINT,
        presetFamily: "dev",
      }),
      Object.freeze({
        id: "ltx-native",
        label: "LTX 2.5 native single-stage (production control)",
        note: "one full-size pass, qualified at 960x544",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
        slotOverrides: NATIVE_OVERRIDES,
      }),
      Object.freeze({
        id: "ltx-temporal",
        label: "LTX 2.5 two-stage + temporal x2 (production control)",
        note: "the two-stage lane with the latent temporal upscaler: twice the frame rate",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-two-stage-temporal", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      Object.freeze({
        id: "ltx-cinemagraph",
        label: "LTX 2.5 Cinemagraph (production control)",
        note: "the native lane with the Cinemagraph LoRA: a still frame with one thing moving",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-cinemagraph", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
        slotOverrides: NATIVE_OVERRIDES,
      }),
      Object.freeze({
        id: "ltx-speed",
        label: "LTX 2.5 slow motion (production control)",
        note: "the two-stage lane with the Slow Motion Control LoRA and a speed knob",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-speed", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      /*
       * The controls' Phase 1 CRF-12 revisions: what production renders for
       * these lanes while the Spark's encode switch is on, so a House control
       * stays production then too (lib/lab/lab-video-presets.ts).
       */
      Object.freeze({
        id: "ltx-temporal-crf12",
        label: "LTX 2.5 two-stage + temporal x2, CRF 12 save (production control)",
        note: "the temporal lane's Phase 1 master-encode revision",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-two-stage-temporal-crf12", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      Object.freeze({
        id: "ltx-cinemagraph-crf12",
        label: "LTX 2.5 Cinemagraph, CRF 12 save (production control)",
        note: "the cinemagraph lane's Phase 1 master-encode revision",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-cinemagraph-crf12", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
        slotOverrides: NATIVE_OVERRIDES,
      }),
      Object.freeze({
        id: "ltx-speed-crf12",
        label: "LTX 2.5 slow motion, CRF 12 save (production control)",
        note: "the slow-motion lane's Phase 1 master-encode revision",
        packagesByInputCount: Object.freeze([null, "ltx25-i2v-speed-crf12", null]),
        inputSlots: LTX_INPUT_SLOTS,
        inputRoles: LTX_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_ENCODER,
      }),
      /*
       * NATIVE MULTI-SHOT (2026-12-09, phase 1; lib/comfy/ltx25-lab-multishot-packages.ts):
       * 2-4 stills, one per shot, each written in place at its shot's start
       * frame, and the artist's paragraph naming the cuts in order. Its door is
       * `planLabMultishot`. Unmeasured.
       */
      Object.freeze({
        id: "ltx-lab-multishot",
        label: "LTX 2.5 multi-shot · INT8 (Lab)",
        note: "one take of 2-4 shots: the production first-and-last bridge with each shot's still written in place at the frame its shot starts; the words name the cuts in order (LTX's multi-shot paragraph), bound as typed; unmeasured",
        packagesByInputCount: Object.freeze([null, null, LTX25_LAB_MULTISHOT_PACKAGE_IDS[2], LTX25_LAB_MULTISHOT_PACKAGE_IDS[3], LTX25_LAB_MULTISHOT_PACKAGE_IDS[4]]),
        inputSlots: LTX_MULTISHOT_INPUT_SLOTS,
        inputRoles: LTX_MULTISHOT_INPUT_ROLES,
        inputMediaKind: "image",
        encoderDisclosure: LTX_MULTISHOT_ENCODER,
        multishot: true as const,
      }),
    ]),
    artistSlots: Object.freeze([
      ...LTX_GEOMETRY,
      knob({ id: "keyframeStrength", label: "Stage-1 keyframe hold", valueKind: "number", min: 0, max: 1, step: 0.05, default: 0.7, note: "How firmly the half-size stage 1 holds the start picture. 1.0 against 0.7 added no detail (MEASURED_REFERENCE §8l)." }),
      knob({ id: "endFrameStrength", label: "End-frame hold", valueKind: "number", min: 0, max: 1, step: 0.05, default: 0.8, note: "First-and-last only: how firmly stage 1 lands on the end picture (the vendor's 0.8)." }),
      knob({ id: "stage2Strength", label: "Stage-2 keyframe hold", valueKind: "number", min: 0, max: 1, step: 0.05, default: 1, note: "Production pins 1.0." }),
      knob({ id: "inputCompression", label: "Start-picture compression", valueKind: "integer", min: 0, max: 100, default: 18, note: "LTXVPreprocess squeezes the start picture through H.264 at this CRF before the model sees it; 0 skips it. Feeds both stages. Unmeasured." }),
      knob({ id: "speed", label: "Motion speed", valueKind: "number", min: 0.05, max: 1, step: 0.05, default: 0.2, note: "Slow motion only: 1.0 is real time, 0.5 is 2x slow, 0.2 is 5x slow. No trigger word; keep speed words out of the prompt." }),
      ...STAGE2_KNOBS,
      ...DEV_KNOBS,
      ...PRISM_ARM_KNOBS,
      ...ADAPTER_RULES,
      geometry({
        id: "audioStartSeconds", label: "Song start", valueKind: "number", min: 0, max: 3600, step: 0.001, default: 0, unit: "s",
        note: "Audio to video only: where in the song this take begins. The graph trims the take's own length from here (derived from the frame count), and admission refuses a slice that would run past the end of the song, which the model would otherwise pad with audio it invents.",
      }),
      knob({
        id: LTX25_LAB_A2V_MODALITY_SCALE_SLOT_ID, label: "Stage-1 modality guidance (a2v)", valueKind: "number", min: 1, max: 10, step: 0.1, default: LTX25_LAB_A2V_MODALITY_REFERENCE_SCALE,
        note: "Audio to video with modality guidance only: Lightricks' cross-modal guidance on stage 1, the one lip-sync control they document (reference 3.0). 1.0 disables it. Each stage-1 step runs one extra pass. Unmeasured on the distilled transformer at CFG 1.",
      }),
      /* Native multi-shot only (2026-12-09): where each later shot starts, a pixel frame on the 8-frame grid; no default, the artist places every cut. */
      ...LAB_MULTISHOT_LATER_SHOTS.map((shot) => geometry({
        id: labMultishotStartSlotId(shot), label: `Shot ${shot} starts at frame`, valueKind: "integer",
        min: LAB_MULTISHOT_FRAME_GRID, max: LTX25_MAX_SECONDS * 60, multipleOf: LAB_MULTISHOT_FRAME_GRID,
        default: LAB_MULTISHOT_FRAME_GRID * 3 * (shot - 1), unit: "frame", requiresExplicitValue: true,
        note: `Multi-shot only: the frame where shot ${shot}'s still is written and its shot begins (frame / fps = seconds). On the model's 8-frame grid, after shot ${shot - 1}'s start, leaving at least 8 frames after it inside the take. Unmeasured: whether the model cuts there is what the Run shows.`,
      })),
    ]),
    derivedSlots: Object.freeze({
      referenceLongestSide: Object.freeze({
        note: "max(1536, width, height): the keyframe is resized to the render's own longest side, never below the vendor's 1536 (the shot lane's expression).",
        from: KEYFRAME_RESIZE_FROM,
        derive: keyframeResize,
      }),
      endReferenceLongestSide: Object.freeze({
        note: "The end picture's resize, the same value as the start picture's, as the shot lane binds it.",
        from: KEYFRAME_RESIZE_FROM,
        derive: keyframeResize,
      }),
      /* Native multi-shot (2026-12-09): every later shot's still is resized like the start picture, and its start is written on both stages. */
      ...Object.fromEntries(LAB_MULTISHOT_LATER_SHOTS.flatMap((shot) => [
        [labMultishotResizeSlotId(shot), Object.freeze({
          note: `Shot ${shot}'s still resize, the same value as the start picture's.`,
          from: KEYFRAME_RESIZE_FROM,
          derive: keyframeResize,
        })],
        [labMultishotStage2SlotId(shot), Object.freeze({
          note: `Shot ${shot}'s start on the stage-2 insert: the artist's stage-1 frame, so both stages write the still at one frame.`,
          from: Object.freeze([labMultishotStartSlotId(shot)]),
          derive: (values: Readonly<Record<string, LabSlotValue>>) => Number(values[labMultishotStartSlotId(shot)]),
        })],
      ])),
    }),
    maxPixels: LTX_MAX_PIXELS,
  }),

  /*
   * TEXT TO VIDEO (lab plan step 6): the Lab fork with the vendor's own
   * switch (an empty picture, both image-conditioning nodes bypassed). There
   * is no production text-to-video lane, so House here means production's
   * values on the fork.
   */
  t2v: Object.freeze({
    id: "t2v",
    label: "Text → Video",
    outputMediaKind: "video",
    engines: Object.freeze([
      Object.freeze({
        id: "ltx-lab-t2v",
        label: "LTX 2.5 two-stage · INT8 (Lab text to video)",
        note: "the vendor's text-to-video switch on the Lab fork",
        packagesByInputCount: Object.freeze([LTX25_LAB_T2V_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: TEXT_ONLY(LTX_ENCODER),
      }),
      Object.freeze({
        id: "ltx-lab-t2v-bf16",
        label: "LTX 2.5 two-stage · BF16 (Lab text to video)",
        note: "the BF16 twin; the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to INT8",
        packagesByInputCount: Object.freeze([LTX25_LAB_T2V_BF16_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: TEXT_ONLY(LTX_ENCODER),
      }),
      Object.freeze({
        id: "ltx-lab-t2v-adapter",
        label: "LTX 2.5 two-stage · INT8 (Lab text to video) + adapter",
        note: "the text-to-video fork with one registered adapter on both guiders; its exact adapter bytes, strength and execution are recorded per Run",
        packagesByInputCount: Object.freeze([LTX25_LAB_T2V_ADAPTER_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-t2v-adapter-bf16",
        label: "LTX 2.5 two-stage · BF16 (Lab text to video) + adapter",
        note: "the BF16 twin of the text-to-video adapter fork; the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to INT8",
        packagesByInputCount: Object.freeze([LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-dev-t2v",
        label: "Dev (guided) · INT8 (Lab text to video)",
        note: DEV_ENGINE_NOTE,
        packagesByInputCount: Object.freeze([LTX25_LAB_DEV_T2V_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: TEXT_ONLY(LTX_DEV_ENCODER),
        negativeGuidance: "stage-1-cfg",
        negativeHint: DEV_NEGATIVE_HINT,
        presetFamily: "dev",
      }),
      Object.freeze({
        id: "ltx-lab-dev-t2v-adapter",
        label: "Dev (guided) · INT8 (Lab text to video) + adapter",
        note: `the dev text-to-video fork with one registered adapter in both stages, where an adapter trained on the dev transformer is judged (the vendor: "match the training base checkpoint"); ${DEV_ENGINE_NOTE}`,
        packagesByInputCount: Object.freeze([LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_DEV_ENCODER)),
        negativeGuidance: "stage-1-cfg",
        negativeHint: DEV_NEGATIVE_HINT,
        presetFamily: "dev",
      }),
      Object.freeze({
        id: "ltx-lab-prism-t2v",
        label: "Prism · LTX 2.5 text to video",
        note: prismEngineNote("t2v"),
        packagesByInputCount: Object.freeze([LTX25_LAB_PRISM_T2V_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: TEXT_ONLY(LTX_ENCODER),
      }),
      Object.freeze({
        id: "ltx-lab-prism-t2v-breaktest",
        label: "Prism break-test · LTX 2.5 text to video",
        note: "Parity break-test: batches the real prediction with NEGATIVE on purpose. Never a production result.",
        packagesByInputCount: Object.freeze([LTX25_LAB_PRISM_T2V_BREAKTEST_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: TEXT_ONLY(LTX_ENCODER),
      }),
      Object.freeze({
        id: "ltx-lab-prism-t2v-adapter",
        label: "Prism · LTX 2.5 text to video + adapter",
        note: prismEngineNote("t2v-adapter"),
        packagesByInputCount: Object.freeze([LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-prism-t2v-adapter-breaktest",
        label: "Prism break-test · LTX 2.5 text to video + adapter",
        note: "Parity break-test: batches the real prediction with NEGATIVE on purpose. Never a production result.",
        packagesByInputCount: Object.freeze([LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_PACKAGE_ID]),
        inputSlots: Object.freeze([]),
        inputRoles: Object.freeze([]),
        inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-attention-t2v-adapter", label: "Sparse attention research · ComfyUI v0.34.0 · INT8 + adapter",
        note: "Explicit prompt spans and sparse query rows; no dense heatmap, identity verdict or inherited parity.",
        packagesByInputCount: Object.freeze([LTX25_LAB_ATTENTION_PACKAGE_ID]),
        inputSlots: Object.freeze([]), inputRoles: Object.freeze([]), inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-attention-t2v-adapter-v2", label: "Sparse attention research v2 · ComfyUI v0.34.0 · INT8 + adapter",
        note: "Explicit prompt spans and sparse query rows; no dense heatmap, identity verdict or inherited parity.",
        packagesByInputCount: Object.freeze([LTX25_LAB_ATTENTION_V2_PACKAGE_ID]),
        inputSlots: Object.freeze([]), inputRoles: Object.freeze([]), inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-attention-t2v-adapter-v3", label: "Sparse attention research v3 · ComfyUI v0.34.0 · INT8 + adapter",
        note: "Explicit prompt spans and sparse query rows; no dense heatmap, identity verdict or inherited parity.",
        packagesByInputCount: Object.freeze([LTX25_LAB_ATTENTION_V3_PACKAGE_ID]),
        inputSlots: Object.freeze([]), inputRoles: Object.freeze([]), inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      Object.freeze({
        id: "ltx-lab-attention-t2v-adapter-v4", label: "Sparse attention research v4 · ComfyUI v0.34.0 · INT8 + adapter",
        note: "Explicit prompt spans and sparse query rows; no dense heatmap, identity verdict or inherited parity.",
        packagesByInputCount: Object.freeze([LTX25_LAB_ATTENTION_V4_PACKAGE_ID]),
        inputSlots: Object.freeze([]), inputRoles: Object.freeze([]), inputMediaKind: "image",
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      }),
      /*
       * ComfyUI v0.45.0 runtime revisions of the same four instruments (2026-11-11): each graph is
       * its frozen v1-v4 graph expecting the v0.45.0 ports of cockpit-attention-v<N> and cockpit-taps.
       * The four engines above stay, for their recorded Runs and a v0.34.0 rollback; on v0.45.0
       * their manifest records a mismatch, which their receipts never accept as attention evidence.
       */
      ...LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS.map((packageId, index) => Object.freeze({
        id: `ltx-lab-attention-t2v-adapter-v${index + 1}-comfy-v045`, label: `Sparse attention research v${index + 1} · ComfyUI v0.45.0 · INT8 + adapter`,
        note: "Explicit prompt spans and sparse query rows; no dense heatmap, identity verdict or inherited parity.",
        packagesByInputCount: Object.freeze([packageId]),
        inputSlots: Object.freeze([]), inputRoles: Object.freeze([]), inputMediaKind: "image" as const,
        encoderDisclosure: ADAPTER_DISCLOSURE(TEXT_ONLY(LTX_ENCODER)),
      })),
    ]),
    artistSlots: Object.freeze([...LTX_GEOMETRY, ...STAGE2_KNOBS, ...DEV_KNOBS, ...ADAPTER_RULES, ...PRISM_ARM_KNOBS, ...ATTENTION_SELECTION_RULES]),
    maxPixels: LTX_MAX_PIXELS,
  }),

  /*
   * VIDEO TO VIDEO and UPSCALE (the Lab tools): the production IC-LoRA clip
   * effects (House and CRF-12 save) and the Lab-only x2 upscaler, each window
   * an ordinary lab-run Run admitted by the tools' chains.
   */
  v2v: Object.freeze({
    id: "v2v",
    label: "Video → Video",
    outputMediaKind: "video",
    engines: Object.freeze(CLIP_EFFECTS.flatMap((effect) => [v2vEngine(effect, false), v2vEngine(effect, true)])),
    artistSlots: Object.freeze([
      geometry({ id: "shortSide", label: "Generation size", valueKind: "integer", min: 448, max: 1088, multipleOf: 32, default: 544 }),
      knob({ id: "loraStrength", label: "Effect strength", valueKind: "number", min: 0.5, max: 1.5, default: 1 }),
    ]),
    latentCeiling: Object.freeze({
      positions: LAB_V2V_MAX_LATENT_POSITIONS,
      status: LAB_V2V_CEILING_STATUS,
      note: LAB_V2V_CEILING_STATUS === "unmeasured"
        ? "One 121-frame window at 1088 (16:9), set 2026-12-09 and not yet watched: only a first-window-only job runs until the lead has watched it. The production clip effects' 8,236 (9,690 finished at 544 on INT8 and 24,990 froze the Spark, 2026-09-14) predates the --gpu-only policy and the residency guardian."
        : "One 121-frame window at 1088 (16:9), watched on the Spark 2026-12-09: Deblur and Upscale x2 each finished one, with at least 15.7 GiB of memory left (lib/lab/lab-windows.ts).",
    }),
  }),
  upscale: Object.freeze({
    id: "upscale",
    label: "Upscale",
    outputMediaKind: "video",
    engines: Object.freeze([
      Object.freeze({
        id: "ltx-pixel-x2",
        label: "LTX detail x2 (10-bit windows)",
        note: "the x2 pixel IC-LoRA, 8 distilled steps from sigma 1.0: it invents detail, it does not restore it",
        packagesByInputCount: Object.freeze([null, "ltx25-lab-pixel-upscaler-x2"]),
        inputSlots: Object.freeze(["sourceVideo"]),
        inputRoles: Object.freeze(["source-video"]),
        inputMediaKind: "video",
        encoderDisclosure: LTX_IC_LORA_ENCODER,
        evenLatent: true,
      }),
    ]),
    artistSlots: Object.freeze([
      geometry({ id: "shortSide", label: "Output size", valueKind: "integer", min: LAB_UPSCALE_MIN_SHORT_SIDE, max: LAB_UPSCALE_MAX_SHORT_SIDE, multipleOf: 64, default: LAB_UPSCALE_4K_SHORT_SIDE }),
      knob({ id: "loraStrength", label: "Upscaler strength", valueKind: "number", min: 0.5, max: 1.5, default: 1 }),
    ]),
    promptOptional: true,
    latentCeiling: Object.freeze({
      positions: LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS,
      frames: LAB_PIXEL_UPSCALE_MAX_WINDOW_FRAMES,
      status: LAB_PIXEL_UPSCALE_CEILING_STATUS,
      note: "Measured on the Spark (2026-09-26): one 49-frame window at a 16:9 4K output (7 x 68 x 120) rendered in 15.5 minutes under --gpu-only, host MemAvailable never below 22 GiB. Every window is held to both of its bounds, 57,120 latent positions and 49 frames, so none decodes more pixels than it did; a longer clip is cut into windows that fit both, and a longer or larger window is unmeasured and is not admitted. Only its 16:9 shape was watched.",
    }),
  }),

  /*
   * RETAKE A STRETCH (2026-11-20): one stretch of a clip's pictures, sound or
   * both regenerated from the words, the rest held (lib/comfy/
   * ltx25-lab-retake-package.ts records the method and its sources). One
   * ordinary Lab Run on one input clip, through POST /api/lab/runs like any
   * other; its door is `planLabRetake`, asked by the admission saga for every
   * Run on an engine marked `retake` (a Reproduce and a ladder's cells too).
   */
  retake: Object.freeze({
    id: "retake",
    label: "Retake",
    outputMediaKind: "video",
    engines: Object.freeze([
      Object.freeze({
        id: "ltx-retake",
        label: "LTX 2.5 retake · INT8 distilled (Lab)",
        note: "Lightricks' RetakePipeline on installed nodes: the whole clip encoded, one stretch masked, one 8-step distilled pass at the clip's own size, and what is not retaken taken from the source; unmeasured",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_RETAKE_PACKAGE_ID]),
        inputSlots: Object.freeze(["sourceVideo"]),
        inputRoles: Object.freeze(["source-video"]),
        inputMediaKind: "video" as const,
        encoderDisclosure: LTX_RETAKE_ENCODER,
        retake: true as const,
      }),
    ]),
    artistSlots: RETAKE_RULES,
    latentCeiling: Object.freeze({
      positions: LAB_RETAKE_MAX_LATENT_POSITIONS,
      status: "measured",
      note: LAB_RETAKE_CEILING_NOTE,
    }),
  }),

  /*
   * EXTEND A CLIP (2026-11-20): new seconds of pictures and sound after a
   * clip's last frame, continuing it (lib/comfy/ltx25-lab-extend-package.ts
   * records the method and its sources). One ordinary Lab Run on one input
   * clip, through POST /api/lab/runs like any other; its door is
   * `planLabExtend`, asked by the admission saga for every Run on an engine
   * marked `extend` (a Reproduce and a ladder's cells too).
   */
  extend: Object.freeze({
    id: "extend",
    label: "Extend",
    outputMediaKind: "video",
    engines: Object.freeze([
      Object.freeze({
        id: "ltx-extend",
        label: "LTX 2.5 extend · INT8 distilled (Lab)",
        note: "Lightricks' long-video carry on installed nodes: the clip's last seconds encoded and held, the new seconds generated in one 8-step distilled pass at the clip's own size, then joined after the clip's own frames and sound; unmeasured",
        packagesByInputCount: Object.freeze([null, LTX25_LAB_EXTEND_PACKAGE_ID]),
        inputSlots: Object.freeze(["sourceVideo"]),
        inputRoles: Object.freeze(["source-video"]),
        inputMediaKind: "video" as const,
        encoderDisclosure: LTX_EXTEND_ENCODER,
        extend: true as const,
      }),
    ]),
    artistSlots: EXTEND_RULES,
    latentCeiling: Object.freeze({
      positions: LAB_EXTEND_MAX_LATENT_POSITIONS,
      status: "measured",
      note: LAB_EXTEND_CEILING_NOTE,
    }),
  }),
  /*
   * RESEARCH VIEW GENERATION (issue #18, owner 2026-12-11): the disabled-by-default research view generators of the
   * missing-view reconstruction research. Its engines come from the research seam (lib/research/lab-extensions.ts) and are EMPTY
   * unless a generator's research switch is on at load; a public candidate carries the empty seam. Not offered on the
   * page (labModeOffers leaves it out); its door is the generator's own (lib/lab/lab-run-server.ts), and a research
   * take never leaves the Lab (isResearchLabRun, lib/lab/lab-research-runs.ts).
   */
  research: Object.freeze({
    id: "research",
    label: "Research view generation",
    outputMediaKind: "video",
    engines: RESEARCH_LAB_VIEW_ENGINES,
    artistSlots: Object.freeze([]),
  }),
});

export function isLabModeId(value: unknown): value is LabModeId {
  return typeof value === "string" && (LAB_MODE_IDS as readonly string[]).includes(value);
}

/** What input `index` of an engine is (the engine's own `inputMediaKinds` where it names them). */
export function labEngineInputMediaKind(engine: LabEngineDefinition, index: number): LabInputMediaKind {
  return engine.inputMediaKinds?.[index] ?? engine.inputMediaKind;
}

/** The engine and ordered-input count a package id plays in a mode, or null when the mode does not offer it. */
export function labEngineForPackage(
  mode: LabModeId,
  packageId: string,
): { readonly engine: LabEngineDefinition; readonly inputCount: number } | null {
  for (const engine of LAB_MODES[mode].engines) {
    const inputCount = engine.packagesByInputCount.indexOf(packageId);
    if (inputCount >= 0) return { engine, inputCount };
  }
  return null;
}

export function labEngine(mode: LabModeId, engineId: string): LabEngineDefinition | null {
  return LAB_MODES[mode].engines.find((engine) => engine.id === engineId) ?? null;
}

/** Every package id the Lab offers in any mode (and only those may run as a lab-run). */
export function labPackageIds(): readonly string[] {
  return [...new Set(LAB_MODE_IDS.flatMap((mode) =>
    LAB_MODES[mode].engines.flatMap((engine) => engine.packagesByInputCount.filter((id): id is string => id !== null))))];
}

/** Which slot ids a mode derives rather than letting anyone set. */
export function labDerivedSlotIds(mode: LabModeId): readonly string[] {
  return Object.keys(LAB_MODES[mode].derivedSlots ?? {});
}

/** The artist's slots a derived slot is computed from, in whichever mode derives it; null for a slot no mode derives. */
export function labDerivedSlotSources(slotId: string): readonly string[] | null {
  const sources = new Set<string>();
  let found = false;
  for (const mode of LAB_MODE_IDS) {
    const slot = LAB_MODES[mode].derivedSlots?.[slotId];
    if (!slot) continue;
    found = true;
    for (const id of slot.from) sources.add(id);
  }
  return found ? Object.freeze([...sources]) : null;
}

/**
 * Where a scope narrows a mode's rules to one package: the Declared Slots it
 * really has (so a knob another package owns is refused by name rather than
 * bound nowhere), the engine's overrides and slot choices (a clip effect's
 * trained sizes), and the package's own House literals as the defaults.
 */
export interface LabSlotScope {
  readonly declaredSlotIds?: readonly string[];
  readonly engineId?: string;
  readonly houseValues?: Readonly<Record<string, LabSlotValue>>;
  readonly prompt?: string;
}

/** The mode's rules as they apply to one package and engine, with the engine's overrides folded in. */
export function labSlotRules(mode: LabModeId, scope: LabSlotScope = {}): readonly LabSlotRule[] {
  const definition = LAB_MODES[mode];
  const declared = scope.declaredSlotIds ? new Set(scope.declaredSlotIds) : null;
  const overrides = scope.engineId ? labEngine(mode, scope.engineId)?.slotOverrides ?? {} : {};
  return definition.artistSlots
    .filter((rule) => !declared || declared.has(rule.id))
    .map((rule) => {
      const override = overrides[rule.id];
      if (!override || (rule.valueKind !== "integer" && rule.valueKind !== "number")) return rule;
      return Object.freeze({
        ...rule,
        ...(override.multipleOf !== undefined ? { multipleOf: override.multipleOf } : {}),
        ...(override.default !== undefined ? { default: override.default } : {}),
      });
    });
}

function ruleRefusal(rule: LabSlotRule, raw: unknown, prompt?: string): string | null {
  if (rule.valueKind === "attention-spans" || rule.valueKind === "attention-rows") {
    try { if (rule.valueKind === "attention-spans") parseAttentionSpans(prompt as string, raw); else parseAttentionRows(raw); return null; }
    catch (error) { return `${rule.label}: ${error instanceof Error ? error.message : String(error)}`; }
  }
  if (rule.valueKind === "adapter") {
    if (raw === "" || raw === undefined) return `${rule.label}: choose a registered adapter; this package renders only with one.`;
    return typeof raw === "string" && LAB_ADAPTER_LORA_NAME.test(raw)
      ? null
      : `${rule.label} must be a registered adapter's name, cockpit/<sha256>.safetensors.`;
  }
  if (rule.valueKind === "enum") {
    const option = rule.options.find((candidate) => candidate.value === raw);
    return option ? null : `${rule.label} must be one of: ${rule.options.map((candidate) => candidate.id).join(", ")}.`;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || (rule.valueKind === "integer" && !Number.isSafeInteger(raw))) {
    return `${rule.label} must be ${rule.valueKind === "integer" ? "a whole number" : "a number"}.`;
  }
  if (raw < rule.min || raw > rule.max) return `${rule.label} must be between ${rule.min} and ${rule.max}.`;
  if (rule.multipleOf && raw % rule.multipleOf !== 0) return `${rule.label} must be a multiple of ${rule.multipleOf}.`;
  return null;
}

/**
 * The artist's slot values, checked against the mode's rules as they apply to
 * this package. Returns the complete value set (a missing slot takes the
 * package's House literal when the scope names it, else the engine's first
 * slot choice, else the rule's default) or a refusal that names the slot. Pure, shared by the form and the server.
 */
export function resolveLabSlotValues(
  mode: LabModeId,
  values: Readonly<Record<string, unknown>>,
  scope: LabSlotScope = {},
): { readonly values: Readonly<Record<string, LabSlotValue>> } | { readonly refusal: string } {
  const definition = LAB_MODES[mode];
  const rules = labSlotRules(mode, scope);
  const allowed = new Set(rules.map((rule) => rule.id));
  const unknown = Object.keys(values).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    const elsewhere = unknown.filter((key) => definition.artistSlots.some((rule) => rule.id === key));
    return {
      refusal: elsewhere.length === unknown.length
        ? `This package declares no slot for ${unknown.join(", ")}, so it would bind nowhere.`
        : `${definition.label} does not let the artist set ${unknown.join(", ")}.`,
    };
  }
  const engine = scope.engineId ? labEngine(mode, scope.engineId) : null;
  const resolved: Record<string, LabSlotValue> = {};
  for (const rule of rules) {
    const choices = engine?.slotChoices?.[rule.id];
    const explicit = "requiresExplicitValue" in rule && rule.requiresExplicitValue;
    if (explicit && (!Object.hasOwn(values, rule.id) || values[rule.id] === undefined || values[rule.id] === "")) return { refusal: `${rule.label}: explicitly choose a value; no House/default selection exists.` };
    const raw = explicit ? values[rule.id] : values[rule.id] ?? scope.houseValues?.[rule.id] ?? choices?.[0] ?? rule.default;
    const refusal = ruleRefusal(rule, raw, scope.prompt);
    if (refusal) return { refusal };
    if (choices && !choices.includes(raw as number)) {
      return { refusal: `${engine!.label} offers ${rule.label.toLowerCase()} ${choices.join(", ")}; ${String(raw)} is not one of them.` };
    }
    resolved[rule.id] = raw as LabSlotValue;
  }
  if (definition.maxPixels && typeof resolved.width === "number" && typeof resolved.height === "number"
    && resolved.width * resolved.height > definition.maxPixels) {
    return { refusal: `${resolved.width}x${resolved.height} is more than ${definition.maxPixels.toLocaleString("en-US")} pixels.` };
  }
  if (rules.some(rule => LAB_ATTENTION_SLOT_IDS.includes(rule.id as typeof LAB_ATTENTION_SLOT_IDS[number]))) {
    try { parseLabAttentionSelections(scope.prompt as string, resolved); }
    catch (error) { return {refusal: error instanceof Error ? error.message : String(error)}; }
  }
  return { values: Object.freeze(resolved) };
}

/** The derived slots a package declares, computed from the resolved artist values. */
export function labDerivedSlotValues(
  mode: LabModeId,
  values: Readonly<Record<string, LabSlotValue>>,
  declaredSlotIds: readonly string[],
): Readonly<Record<string, number>> {
  const derived: Record<string, number> = {};
  for (const [id, slot] of Object.entries(LAB_MODES[mode].derivedSlots ?? {})) {
    if (declaredSlotIds.includes(id)) derived[id] = slot.derive(values);
  }
  return Object.freeze(derived);
}

/** The frame count LTX's own expression derives (ComfyMathExpression#1013). */
export function labLtxFrameCount(durationSeconds: number, fps: number): number {
  return 1 + Math.floor((fps * durationSeconds) / 8) * 8;
}
