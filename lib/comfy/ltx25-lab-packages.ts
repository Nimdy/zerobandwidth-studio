import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowAdapterSlot,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES,
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
} from "./ltx25-i2v-two-stage-package";
import { LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST } from "./ltx25-i2v-two-stage-bf16-package";
import { LTX25_A2V_DECLARED_ARTIFACTS, LTX25_A2V_DECLARED_SLOTS, LTX25_A2V_MODEL_MANIFEST } from "./ltx25-a2v-package";

/**
 * THE R&D LAB'S LTX PACKAGE FAMILY (2026-09-26, lab plan step 6).
 *
 * Owner: "the R&D lab ... here is an image, make a video, see what happens ...
 * OH I LIKE THAT, how do we reproduce that ... I DO NOT CARE ABOUT SPEED, I
 * CARE ABOUT QUALITY". The production two-stage graph pins every quality lever
 * the audit named as a template literal: the stage-2 re-noise ladder, the
 * stage-2 seed (a fixed 42 that every "same seed" claim ignores), the stage-2
 * keyframe hold, and the save encode. None of them can be varied without a new
 * package, so none of them has ever been measured (MEASURED_REFERENCE §8l).
 *
 * This file forks `ltx25-i2v-two-stage` ONCE and makes those literals Declared
 * Slots, so the Lab can step them one at a time against an unchanged control.
 * Six templates, generated from the pinned parents (never hand-edited):
 *
 *   ltx25-lab-i2v-two-stage        INT8 transformer + INT8 Gemma (the parent's weights)
 *   ltx25-lab-i2v-two-stage-bf16   BF16 transformer + BF16 Gemma (the -bf16 parent's)
 *   ltx25-lab-t2v-two-stage        the INT8 fork with the vendor's text-to-video switch
 *   ltx25-lab-t2v-two-stage-bf16   the BF16 fork with the same switch
 *   ltx25-lab-dev-i2v-two-stage    the INT8 fork on the DEV transformer, guided
 *                                  (see "Dev (guided)" below)
 *   ltx25-lab-dev-t2v-two-stage    the INT8 text fork, the same four changes
 *
 * and, since 2026-11-23, one fork of the audio-to-video lane rather than of
 * the two-stage one (see "Audio to video with cross-modal (modality)
 * guidance" below):
 *
 *   ltx25-lab-a2v-modality         ltx25-a2v with modality guidance on stage 1
 *
 * Precision stays a PACKAGE twin, never a slot, because the model manifest is
 * per package: a BF16 Run's receipt names BF16 bytes, and the guardian's BF16
 * memory-mode refusal reads exactly that manifest.
 *
 * ## What differs from production, and nothing else
 *
 * `tests/lab-ltx-graph-parity.test.mjs` compiles each fork at its House values
 * and diffs it node by node against its production parent; the ONLY differences
 * it allows are these Declared Slot paths, the output prefix, and one written
 * form:
 *
 * - SaveVideo is written `codec: h264, codec.encoding: re-encode,
 *   codec.encoding.crf: <slot>` where production writes `codec: auto`. A
 *   Declared Slot can only substitute a value at a path the pinned source
 *   already holds (`compileGuardedTemplate` resolves every slot path first), so
 *   a slot cannot switch `auto` into the re-encode branch; the fork is written
 *   in the re-encode branch from the start. Its House CRF is 23, which is what
 *   `codec: auto` leaves libx264 at: ComfyUI 0.34.0's `video_encoder_options`
 *   passes NO options when crf is None (comfy_api/latest/_input_impl/
 *   video_types.py), and x264's own default is CRF 23, read out of the SEI of
 *   real Spark masters ("crf=23.0", docs/RIG_DGX_SPARK.md). That equivalence is
 *   argued from source, not measured on the Spark: the first House-values Lab
 *   render must show crf=23.0 in its SEI. At CRF 12 the fork's graph IS the
 *   Phase 1 revision `ltx25-i2v-two-stage-crf12`, byte for byte bar the prefix,
 *   and the same test holds that too.
 *
 * - Stage 2 samples through its OWN `KSamplerSelect` (node 1113), where
 *   production shares node 1024 between both stages. A shared node cannot be a
 *   per-stage knob, and the vendor's blueprint (below) runs stage 2 on `euler`
 *   where ours runs `euler_ancestral`. At House the new node carries
 *   `euler_ancestral`, the same value 1024 carries, and a sampler object is
 *   stateless (`KSamplerSelect` returns `comfy.samplers.sampler_object(name)`;
 *   the ancestral noise is seeded from the Noise node, not the sampler), so
 *   the House graph samples exactly what production samples. The parity test
 *   allows only that node, the one link to it, the save form and the prefix
 *   to differ from production, and checks 1113 carries production's sampler.
 *
 * So the byte-identical control is the production package itself (the Lab's
 * House preset runs it unchanged); the fork is the lever arm.
 *
 * ## Text to video is the vendor's own switch
 *
 * Lightricks' `LTX-2.5_T2V_I2V_Two_Stage_Distilled.json` (ComfyUI-LTXVideo
 * example_workflows/2.5, read 2026-09-26 on the 5090 checkout; the blueprint is
 * NOT in this repo) runs text to video by driving `bypass` true on BOTH
 * `LTXVImgToVideoInplace` nodes (its 3159 in "Preprocess" and 4970 in "Upscale
 * and re-sampler", both fed by `ComfyNotNode(use image)`), and
 * `nodes_lt.py` returns the latent untouched when bypassed. Its image path
 * (LoadImage -> ResizeImageMaskNode -> LTXVPreprocess) still has to EXECUTE,
 * because `image` is a required, non-lazy input; with no picture a LoadImage
 * would fail validation. The fork therefore replaces LoadImage 1000 with a
 * 64x64 black `EmptyImage` (core ComfyUI) and sets bypass true on 1017 and
 * 1106. Nothing else moves: the conditioning image is computed and discarded.
 * The T2V fork declares no image, keyframe-hold, compression or resize slot,
 * because on a bypassed node those would be dead knobs (trace:slots proves it).
 *
 * The node-by-node read of that blueprint against our two-stage found two
 * standing divergences that belong to PRODUCTION, not to this fork. Each
 * subgraph instance's widget values OVERRIDE its inner nodes' (the subgraph
 * inputs are linked to the inner widgets), and read that way:
 *
 * - the "Upscale and re-sampler (3 steps)" instance carries
 *   `[bypass, strength 1, sampler_name "euler", cfg 1, noise_seed 42]`, so the
 *   vendor's stage 2 samples on `euler` while its stage 1 ("Sampler -
 *   Distilled (8 steps)": `[42, 1, "euler_ancestral"]`) is ancestral. Ours runs
 *   both on `euler_ancestral`. That is why `stage2Sampler` exists here, House
 *   `euler_ancestral`, vendor `euler`.
 * - the "Decode" instance carries `[fps, bit_depth 8, tile 512, overlap 64,
 *   temporal_size 128, temporal_overlap 32]`; every production template decodes
 *   at `512 / 64 / 64 / 16`. Not a slot yet (a tiling change is two literals
 *   on one node, and "change one thing" varies one); recorded for the ladder.
 *
 * Neither is changed in production, so House stays House.
 *
 * ## Deliberately NOT a shot lane
 *
 * None of these ids is in `LTX_PACKAGE_IDS`, the shot resolver,
 * `CANDIDATE_RECIPES` or `ACCEPTED_LTX_PACKAGE_IDS`; a shot PATCH naming one is
 * refused (tests/lab-package-not-shot-selectable.test.mjs). The Lab's mode
 * registry (`lib/lab/lab-modes.ts`) is the only thing that offers them, and
 * `workflow-hosts.json` scopes them to the DGX Spark.
 *
 * All hashes were produced by `scripts/hash-workflow-package.mjs` and must never
 * be hand-edited:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-lab-i2v-two-stage
 *
 * The two dev templates were derived from the two INT8 Lab forks by a script
 * that parses each fork, makes exactly the four edits and one addition listed
 * in the "Dev (guided)" section below, and writes it back in the forks' own
 * format (`json.dumps(indent=2, ensure_ascii=False)` plus a newline);
 * tests/lab-dev-graph-parity.test.mjs pins that difference node by node.
 */

export const LTX25_LAB_I2V_PACKAGE_ID = "ltx25-lab-i2v-two-stage" as const;
export const LTX25_LAB_I2V_BF16_PACKAGE_ID = "ltx25-lab-i2v-two-stage-bf16" as const;
export const LTX25_LAB_T2V_PACKAGE_ID = "ltx25-lab-t2v-two-stage" as const;
export const LTX25_LAB_T2V_BF16_PACKAGE_ID = "ltx25-lab-t2v-two-stage-bf16" as const;

export const LTX25_LAB_I2V_SOURCE_SHA256 =
  "28543b136e54d476288be13e3e14d95dd0e3413c7454118fa9c45f531387e454";
export const LTX25_LAB_I2V_SOURCE_GRAPH_SHA256 =
  "bdafc1f8fa7805eeb4da4eaeb9bfee64f9ce91fbb7e35264ca80d0a14956269a";
export const LTX25_LAB_I2V_BF16_SOURCE_SHA256 =
  "aa56c12876ba4ec9fa82713edba2ac53225723de24a3276208e44476eea14d06";
export const LTX25_LAB_I2V_BF16_SOURCE_GRAPH_SHA256 =
  "be083d62e28ba2e113841a334419217f8526072a413ee3be3573719b58dd81b2";
export const LTX25_LAB_T2V_SOURCE_SHA256 =
  "c2fbf89b7700a5545655fc8afff5416c0f51aac654fd0bdd6739299528e8aede";
export const LTX25_LAB_T2V_SOURCE_GRAPH_SHA256 =
  "b4f426d2a8b346999e6e244b33a7c1e7cc24b07081dd19ce9a2adf682b25f297";
export const LTX25_LAB_T2V_BF16_SOURCE_SHA256 =
  "580faa3e8ba0bb0105b8c24d838608c99c7c28632223934dcebc823cbf12bec8";
export const LTX25_LAB_T2V_BF16_SOURCE_GRAPH_SHA256 =
  "78e341a2782c4306780afd66ce0e17d9a0ebf20ee2d4fb56ac01c7f784145888";

/**
 * THE STAGE-2 RE-NOISE LADDERS, as named values. The slot binds the sigma
 * STRING (so the receipt records exactly what ran); the Lab offers only these.
 *
 * Every non-House value is COPIED from Lightricks' own source, never retyped
 * from memory: `packages/ltx-pipelines/src/ltx_pipelines/utils/constants.py`
 * in github.com/Lightricks/LTX-2 at a95ab856 (2026-08-25), extracted by a
 * script that printed the Python lists token for token.
 *
 * `open-0.909375` from the lab plan is NOT a separate entry: opening the
 * trained distilled ladder (`DISTILLED_SIGMA_VALUES`) at 0.909375 gives exactly
 * `STAGE_2_DISTILLED_SIGMA_VALUES`, so it IS `vendor-python-4`.
 */
export interface Ltx25LabStage2Ladder {
  readonly id: string;
  readonly label: string;
  readonly sigmas: string;
  readonly source: string;
}

export const LTX25_LAB_STAGE2_LADDERS: readonly Ltx25LabStage2Ladder[] = Object.freeze([
  Object.freeze({
    id: "vendor-comfy-3",
    label: "House · 3 steps from 0.85 (ComfyUI blueprint)",
    sigmas: "0.85, 0.7250, 0.4219, 0.0",
    source: "templates/ltx25-i2v-two-stage.json node 1108, the vendor ComfyUI blueprint's stage-2 ManualSigmas (node 4985)",
  }),
  Object.freeze({
    id: "vendor-python-4",
    label: "Vendor Python · 3 steps from 0.909 (repaints more)",
    sigmas: "0.909375, 0.725, 0.421875, 0.0",
    source: "ltx_pipelines/utils/constants.py STAGE_2_DISTILLED_SIGMA_VALUES @ a95ab856; also the trained distilled ladder opened at 0.909375",
  }),
  Object.freeze({
    id: "open-0.725",
    label: "Gentle · 2 steps from 0.725 (repaints less)",
    sigmas: "0.725, 0.421875, 0.0",
    source: "ltx_pipelines/utils/constants.py DISTILLED_SIGMA_VALUES @ a95ab856, opened at 0.725",
  }),
  Object.freeze({
    id: "vendor-tdp-3",
    label: "Vendor multi-GPU · 2 steps from 0.625 (repaints least)",
    sigmas: "0.625, 0.4, 0.0",
    source: "ltx_pipelines/utils/constants.py TDP_DISTILLED_SIGMAS @ a95ab856, the tiled data-parallel runner's stage 2",
  }),
]);

export const LTX25_LAB_HOUSE_STAGE2_LADDER = LTX25_LAB_STAGE2_LADDERS[0];

/**
 * Why a sigma string cannot be a ManualSigmas ladder here, or null. ComfyUI
 * reads the string with `re.findall(r"[-+]?(?:\d*\.*\d+)")`, so the check is
 * on the same tokens: at least two, finite, strictly decreasing, ending at 0.
 */
export function ltxSigmaLadderRefusal(sigmas: string): string | null {
  const tokens = sigmas.match(/[-+]?(?:\d*\.*\d+)/g) ?? [];
  const values = tokens.map(Number);
  if (values.length < 2) return "A sigma ladder needs at least two values.";
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) return "Every sigma must be between 0 and 1.";
  if (values.some((value, index) => index > 0 && !(value < values[index - 1]))) return "Sigmas must strictly decrease.";
  if (values.at(-1) !== 0) return "A ladder must end at 0.0.";
  return null;
}

/**
 * The stage-2 samplers the Lab offers: production's, and the one Lightricks'
 * own T2V/I2V blueprint promotes onto its stage-2 subgraph.
 */
export const LTX25_LAB_STAGE2_SAMPLERS = Object.freeze([
  Object.freeze({ id: "euler_ancestral", label: "House · euler_ancestral (production, both stages)" }),
  Object.freeze({ id: "euler", label: "Vendor blueprint · euler (Lightricks T2V/I2V two-stage, stage 2)" }),
]);

/** x264 CRF 0 is lossless High 4:4:4 Predictive, which browsers do not decode. */
export const LTX25_LAB_SAVE_CRF_HOUSE = 23;
export const LTX25_LAB_SAVE_CRF_MIN = 1;
export const LTX25_LAB_SAVE_CRF_MAX = 51;
export const LTX25_LAB_BIT_DEPTHS = Object.freeze([8, 10] as const);

const slot = (input: WorkflowDeclaredSlot): WorkflowDeclaredSlot => Object.freeze({ ...input, path: Object.freeze([...input.path]) });
const PARENT_SLOTS = new Map(LTX25_I2V_TWO_STAGE_DECLARED_SLOTS.map((entry) => [entry.id, entry]));
const parent = (id: string, patch: Partial<WorkflowDeclaredSlot> = {}): WorkflowDeclaredSlot => {
  const found = PARENT_SLOTS.get(id);
  if (!found) throw new Error(`ltx25-i2v-two-stage declares no ${id}`);
  return slot({ ...found, ...patch });
};

const STAGE2_LADDER = slot({
  id: "stage2Ladder",
  label: "Stage-2 re-noise ladder",
  path: ["1108", "inputs", "sigmas"],
  valueKind: "text",
  description: "ManualSigmas#1108, the refinement pass at full size. Where it OPENS is how hard stage 2 repaints the upscaled latent: production opens at 0.85 (the ComfyUI blueprint), the vendor's Python pipeline at 0.909375. The Lab binds only the named ladders in LTX25_LAB_STAGE2_LADDERS, copied from the vendor source.",
});
const STAGE2_SEED = slot({
  id: "stage2Seed",
  label: "Stage-2 seed",
  path: ["1109", "inputs", "noise_seed"],
  valueKind: "integer",
  description: "RandomNoise#1109, the noise stage 2 re-noises with. Production fixes it at 42 in the template, so a production \"same seed\" only ever meant stage 1.",
});
const STAGE2_SAMPLER = slot({
  id: "stage2Sampler",
  label: "Stage-2 sampler",
  path: ["1113", "inputs", "sampler_name"],
  valueKind: "text",
  description: "KSamplerSelect#1113, stage 2's own sampler (production shares one euler_ancestral node between both stages). Lightricks' T2V/I2V two-stage blueprint samples stage 2 on euler.",
});
const STAGE2_STRENGTH = slot({
  id: "stage2Strength",
  label: "Stage-2 keyframe hold",
  path: ["1106", "inputs", "strength"],
  valueKind: "number",
  description: "LTXVImgToVideoInplace#1106, how firmly the full-size refinement is held to the start frame. Production pins 1.0.",
});
const SAVE_CRF = slot({
  id: "saveCrf",
  label: "Save quality (x264 CRF)",
  path: ["1001", "inputs", "codec.encoding.crf"],
  valueKind: "number",
  description: "SaveVideo's H.264 re-encode CRF. 23 is what production's codec auto leaves libx264 at; 12 is the Phase 1 master revision. 0 is refused: x264 lossless is High 4:4:4 Predictive, which browsers do not play.",
});
const BIT_DEPTH = slot({
  id: "bitDepth",
  label: "Bit depth",
  path: ["1029", "inputs", "bit_depth"],
  valueKind: "integer",
  description: "CreateVideo bit_depth (ComfyUI 0.34.0 offers auto, 8, 10). 10 writes yuv420p10le, H.264 High 10, which most browsers will not play inline; read the file's pix_fmt and SEI before calling a take 10-bit.",
});

const KEYFRAME_STRENGTH = parent("keyframeStrength", {
  label: "Stage-1 keyframe hold",
  description: "LTXVImgToVideoInplace#1017, how firmly the half-size stage 1 is held to the start frame (production 0.7). The same slot id as production, so a recipe diff across the fork and its parent names the same knob.",
});
const NEGATIVE = parent("negativePrompt", {
  description: "Node 1008, wired to both CFGGuiders' negative. Both run cfg 1, where the negative branch cancels exactly: filling it was measured pixel-identical to leaving it empty (MEASURED_REFERENCE §8ar). Bound for evidence, never a control.",
});

/** The image-to-video fork: every production slot, plus the six levers. */
export const LTX25_LAB_I2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  parent("prompt"),
  NEGATIVE,
  parent("referenceImage"),
  parent("seed", { label: "Stage-1 seed", description: "RandomNoise#1025, the stage-1 noise. Stage 2 has its own seed slot here (stage2Seed)." }),
  parent("width"),
  parent("height"),
  parent("durationSeconds"),
  parent("fps"),
  KEYFRAME_STRENGTH,
  STAGE2_STRENGTH,
  parent("inputCompression"),
  parent("referenceLongestSide"),
  STAGE2_LADDER,
  STAGE2_SEED,
  STAGE2_SAMPLER,
  SAVE_CRF,
  BIT_DEPTH,
  parent("outputPrefix", { description: "SaveVideo prefix; a Lab Run saves under video/lab/<runId>." }),
]);

/**
 * The text-to-video fork declares only what still reaches the render: the
 * image path is computed and bypassed, so an image, a keyframe hold, a
 * compression or a resize slot here would be a dead knob.
 */
export const LTX25_LAB_T2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  parent("prompt"),
  NEGATIVE,
  parent("seed", { label: "Stage-1 seed", description: "RandomNoise#1025, the stage-1 noise. Stage 2 has its own seed slot (stage2Seed)." }),
  parent("width"),
  parent("height"),
  parent("durationSeconds"),
  parent("fps"),
  STAGE2_LADDER,
  STAGE2_SEED,
  STAGE2_SAMPLER,
  SAVE_CRF,
  BIT_DEPTH,
  parent("outputPrefix", { description: "SaveVideo prefix; a Lab Run saves under video/lab/<runId>." }),
]);

export const LTX25_LAB_I2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS;

export const LTX25_LAB_T2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "generated-clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "The joint audio/video take drawn from words alone: 8-step distilled pass at half resolution with both image-conditioning nodes bypassed, latent 2x spatial upscale, then the stage-2 refinement at full resolution.",
  }),
]);

/* ================================================================
 * DEV (GUIDED): THE NON-DISTILLED TRANSFORMER, AS THE VENDOR'S GRAPH RUNS IT
 * (2026-09-26, the owner: "why do we only use the distilled model").
 *
 * Every other package here samples the DISTILLED transformer: 8 trained
 * steps at CFG 1, where the negative branch cancels. The dev transformer is
 * the full model the distilled one was trained from; it wants real steps and
 * real classifier-free guidance, and it pairs with a distilled LoRA that
 * turns it back into a distilled model for the short stage-2 refinement.
 *
 * The graph is the one in `docs/community-workflows/LTX-2-5-dev-model/
 * video_ltx2_5_i2v_dev.json` (a Comfy-Org-format template the owner added in
 * 79bd3bc4; neither Lightricks' ComfyUI-LTXVideo nor Comfy-Org's
 * workflow_templates ships it today, so its origin is uncertain). Traced link
 * by link, with its subgraph instance's widget overrides applied, it differs
 * from our Lab fork in EXACTLY four places, and these two templates are the
 * Lab forks with those four made (derived by script, never hand-edited):
 *
 *   1. UNETLoader#1002 loads the dev INT8 transformer (the flat name the Spark
 *      holds, not the vendor's `LTX/...`), for BOTH stages.
 *   2. Stage-1 sigmas come from LTXVScheduler#1027 [20 steps, max_shift 2.05,
 *      base_shift 0.95, stretch, terminal 0.1] fed by the AV latent (#1020),
 *      in place of the distilled ManualSigmas ladder (bypassed in the vendor's
 *      graph).
 *   3. The stage-1 guider is LTXVDualCFGGuider#1022 at [3, 3], so the
 *      negative (#1008 via LTXVConditioning#1006) is LIVE in stage 1.
 *   4. Stage 2 samples on the dev model plus the distilled LoRA at 0.5
 *      (LoraLoaderModelOnly#1114 on #1002, feeding CFGGuider#1110).
 *
 * Stage 2 stays a CFGGuider at cfg 1 where the vendor has LTXVDualCFGGuider
 * [1, 1]: `Guider_LTXAVDualCFG.predict_noise` falls back to plain CFG at
 * video_cfg when the two scales are equal (comfy_extras/nodes_lt.py:1075,
 * v0.34.0), so the two are the same computation. Everything else (strengths
 * 0.7/1.0, LTXVPreprocess 18, the stage-2 ladder, noise 42, the decode tiles)
 * is the Lab fork's, which is production's.
 *
 * AND ONE ADDITION, AT AN EXACT PASSTHROUGH: core ComfyUI's
 * `LTXVSpatioTemporalGuidance` (#1115, comfy_extras/nodes_lt.py:939) on the
 * stage-1 model only, blocks "28" (the Python reference's `stg_blocks=[28]`),
 * scale 0. It adds `(cond - perturbed) * scale` to the CFG result, the
 * perturbation being self-attention returning V in the listed blocks
 * (comfy/ldm/lightricks/model.py:473), which is the Python pipeline's STG
 * term. At scale 0 it returns the denoised result before any extra pass, so
 * the template at its own values samples as the vendor graph does, BUT FOR
 * ITS NEGATIVE: the vendor's node 373 carries
 * `LTX25_LAB_DEV_VENDOR_NEGATIVE`, live at its stage-1 CFG 3, and our #1008
 * is the artist's box, bound as typed and empty by default. A dev take
 * matches the vendor run only when those words are typed. Only the scale is a
 * slot. What does NOT map, and no preset claims: the Python pipeline's
 * `rescale_scale 0.7` (only LTXVideo's MultimodalGuider does it, which would
 * replace the vendor guider) and its modality guidance 3.0 (core
 * `LTXVModalityGuidance`, not wired). A trap for whoever wires
 * `GuiderParameters` later: its node default is `modality_scale 0.0`, and the
 * maths uses `(modality_scale - 1)`, so that default applies -1x modality
 * guidance.
 *
 * `tests/lab-dev-graph-parity.test.mjs` compiles each dev package at the
 * vendor values and diffs it against its Lab fork at House: the difference is
 * exactly the list above, and a second check reads the vendor file itself.
 *
 * UNMEASURED. No dev Run has rendered on the Spark. Its memory is estimated
 * at ~65 GiB of weights, where ComfyUI keeps the INT8 original beside a
 * LoRA-patched INT8 copy, and that is the budget under d0 too: ComfyUI
 * applies a LoRA per layer only to a module that misses its partial-load
 * budget, which is computed the same way under d0 and d1, so --lowvram alone
 * does not bring it down (`DEV_LTX_ESTIMATED_WEIGHTS_GIB`). The guardian's
 * requirement table (`lib/lab/comfy-runtime-policy.ts`) switches ComfyUI to
 * d0 for every dev Run, the only policy that has held a set that size, until
 * one is measured under studio.
 * ================================================================ */

export const LTX25_LAB_DEV_I2V_PACKAGE_ID = "ltx25-lab-dev-i2v-two-stage" as const;
export const LTX25_LAB_DEV_T2V_PACKAGE_ID = "ltx25-lab-dev-t2v-two-stage" as const;

export const LTX25_LAB_DEV_I2V_SOURCE_SHA256 =
  "0fa1849a45b4b7ba9e584dc5fac4c9e5eaf239a35b00e870a00a886b3377c242";
export const LTX25_LAB_DEV_I2V_SOURCE_GRAPH_SHA256 =
  "56f617c72aab6e143a684bc127fe3c037626b46ac0c112e51880c0babc967f70";
export const LTX25_LAB_DEV_T2V_SOURCE_SHA256 =
  "4adb05786b989303ce8f4bfe2d8cc3f8a0b180667dc8ee35bdaab7a35bce6918";
export const LTX25_LAB_DEV_T2V_SOURCE_GRAPH_SHA256 =
  "4f57b5ee1eb3e4a05ea906e813902e770d3ca1181f5f102fb9fa6df82405aa4e";

/**
 * THE VENDOR GRAPH'S NEGATIVE, which these packages do NOT carry. The vendor
 * file's node 373 (CLIPTextEncode) feeds LTXVConditioning#365 into the
 * stage-1 LTXVDualCFGGuider#388 [3, 3], so it is LIVE in the vendor's stage 1.
 * Our #1008 is the `negativePrompt` slot, and the Lab binds it exactly as the
 * artist types it, empty by default (`lab-run-contract.ts` binds
 * `negativePrompt ?? ""`), so at CFG 3 an untouched box guides away from
 * Gemma's encoding of the empty prompt, not from these six terms. That is a
 * live conditioning input the template's own values leave to the artist:
 * the Vendor Comfy preset says so and names the words, the negative box shows
 * them as a hint, and nothing inserts them (tests/lab-dev-graph-parity.test.mjs
 * reads this against the vendor file itself).
 */
export const LTX25_LAB_DEV_VENDOR_NEGATIVE = "pc game, console game, video game, cartoon, childish, ugly" as const;

/** The STG node's fixed block list: the Python reference's `stg_blocks=[28]` (LTX_2_3_PARAMS, which LTX_2_4_PARAMS inherits). */
export const LTX25_LAB_DEV_STG_BLOCKS = "28" as const;

/**
 * Six artifacts, in `hash-workflow-package.mjs generate`'s locator-ascending
 * order (array order is part of the hash). Rows 1 and 3 are the
 * `scripts/spark/models.tsv` rows of group `ltx25-dev` (installed and
 * hash-verified on the Spark 2026-09-26); the other four are production's.
 *
 * The LoRA's role is `distilled-lora`, never `ltx-transformer`: its file name
 * carries `-bf16.`, and the guardian's BF16 reader
 * (`manifestLoadsBf16LtxTransformer`) looks only at the transformer role.
 */
export const LTX25_LAB_DEV_MODEL_DEPENDENCIES: readonly WorkflowModelDependencyArtifact[] = Object.freeze([
  Object.freeze({
    role: "ltx-transformer" as const,
    locator: "diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors",
    byteLength: 21_504_034_224,
    sha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
    uses: Object.freeze([
      Object.freeze({ nodeId: "1002", classType: "UNETLoader", input: "unet_name" }),
    ]),
  }),
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[1],
  Object.freeze({
    role: "distilled-lora" as const,
    locator: "loras/ltx-2.5-22b-distilled-lora-450-bf16.safetensors",
    byteLength: 8_899_889_568,
    sha256: "86370bbf79a9eb4edaa158907e2b48a5188fe4c5dc8ce30c7eb8f2f131a9bbf5",
    uses: Object.freeze([
      Object.freeze({ nodeId: "1114", classType: "LoraLoaderModelOnly", input: "lora_name" }),
    ]),
  }),
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[2],
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[3],
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[4],
]);

export const LTX25_LAB_DEV_MODEL_MANIFEST_SHA256 =
  "4e25ce9c37f28acd5ade80fe48678ac7300c164bd93e2f523ecad3efb069c279";

export const LTX25_LAB_DEV_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: LTX25_LAB_DEV_MODEL_DEPENDENCIES,
  manifestSha256: LTX25_LAB_DEV_MODEL_MANIFEST_SHA256,
});

const DEV_NEGATIVE = parent("negativePrompt", {
  description: "Node 1008 through LTXVConditioning#1006 to both guiders' negative. LIVE in stage 1 whenever video_cfg or audio_cfg > 1 (LTXVDualCFGGuider#1022, vendor 3/3); stage-2 CFGGuider#1110 runs cfg 1, which drops it; empty is valid (the plain unconditional prompt).",
});

const DEV_LEVERS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  slot({
    id: "stage1Steps",
    label: "Stage-1 steps (dev)",
    path: ["1027", "inputs", "steps"],
    valueKind: "integer",
    description: "LTXVScheduler#1027, the dev transformer's stage-1 step count. Vendor ComfyUI graph 20, the Python pipeline 30. Each step is two model passes at CFG > 1, three with STG on. Unmeasured.",
  }),
  slot({
    id: "stage1VideoCfg",
    label: "Stage-1 video CFG (dev)",
    path: ["1022", "inputs", "video_cfg"],
    valueKind: "number",
    description: "LTXVDualCFGGuider#1022 video scale (vendor 3). The negative is live above 1. Equal video and audio scales fall back to plain CFG at this scale. Unmeasured.",
  }),
  slot({
    id: "stage1AudioCfg",
    label: "Stage-1 audio CFG (dev)",
    path: ["1022", "inputs", "audio_cfg"],
    valueKind: "number",
    description: "LTXVDualCFGGuider#1022 audio scale: vendor ComfyUI graph 3, the Python pipeline 7. Unequal scales take the guider's dual path. Unmeasured.",
  }),
  slot({
    id: "stage2LoraStrength",
    label: "Stage-2 distilled LoRA strength (dev)",
    path: ["1114", "inputs", "strength_model"],
    valueKind: "number",
    description: "LoraLoaderModelOnly#1114, the distilled LoRA on the dev model for stage 2 only. Vendor ComfyUI graph 0.5; the Python pipeline defaults to 1.0 (its CLI example uses 0.8). Unmeasured.",
  }),
  slot({
    id: "stage1StgScale",
    label: "Stage-1 STG scale (dev)",
    path: ["1115", "inputs", "scale"],
    valueKind: "number",
    description: "LTXVSpatioTemporalGuidance#1115 on the stage-1 model, blocks \"28\" fixed. 0 is an exact passthrough (the vendor graph has no STG); the Python pipeline runs 1.0 on block 28, WITH a 0.7 rescale this graph does not carry. Unmeasured.",
  }),
]);

/** The dev image-to-video package: every Lab fork slot, the negative made live, and the five dev levers. */
export const LTX25_LAB_DEV_I2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_LAB_I2V_DECLARED_SLOTS.map((entry) => (entry.id === "negativePrompt" ? DEV_NEGATIVE : entry)),
  ...DEV_LEVERS,
]);

/** The dev text-to-video package: the Lab text fork's slots, the live negative, and the same five levers. */
export const LTX25_LAB_DEV_T2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_LAB_T2V_DECLARED_SLOTS.map((entry) => (entry.id === "negativePrompt" ? DEV_NEGATIVE : entry)),
  ...DEV_LEVERS,
]);

export const LTX25_LAB_DEV_I2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = LTX25_LAB_I2V_DECLARED_ARTIFACTS;

export const LTX25_LAB_DEV_T2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({
    id: "generated-clip",
    direction: "output" as const,
    mediaKind: "video",
    cardinality: "one" as const,
    description: "The joint audio/video take drawn from words alone: a guided dev pass at half resolution (LTXVScheduler steps, stage-1 CFG with a live negative) with both image-conditioning nodes bypassed, latent 2x spatial upscale, then the stage-2 refinement on the dev model plus the distilled LoRA at full resolution.",
  }),
]);

/* ================================================================
 * AUDIO TO VIDEO WITH CROSS-MODAL (MODALITY) GUIDANCE (2026-11-23, lip-sync
 * U4, the owner's decision B: "Compare official upstream behavior against our
 * implementation where meaningful").
 *
 * Lightricks documents ONE control for lip sync on LTX 2.5's audio-to-video,
 * and neither their ComfyUI A2V example nor `ltx25-a2v` carries it: the
 * PyTorch `A2VidPipelineTwoStage` guides stage 1 with
 * `modality_scale = --a2v-guidance-scale` ("Higher values may increase
 * lipsync quality. 1.0 means no effect") and runs stage 2 unguided, the
 * audio frozen in both. ComfyUI v0.45.0's core `LTXVModalityGuidance`
 * (comfy_extras/nodes_lt.py:1144 on the Spark) is that guidance as a model
 * patch: one extra pass per step with the audio/video cross-attention
 * severed, (modality_scale - 1) x (cond - severed) added after CFG, which
 * ComfyUI applies under cfg 1 too.
 *
 * This package is `ltx25-a2v` with that node on the stage-1 transformer only
 * (node 2301 feeding CFGGuider 1022; CFGGuider 1110 keeps UNETLoader 1002),
 * derived by `scripts/derive-lab-modality-templates.mjs`, never hand-edited,
 * and held to exactly that difference by
 * `tests/lab-a2v-modality-graph-parity.test.mjs`. The scale is the one new
 * Declared Slot; its template literal is the reference default, 3. At 1.0 the
 * node returns the guided result before its extra pass, so the take samples
 * what `ltx25-a2v` samples (argued from the node's source, not measured).
 *
 * It loads nothing new: the manifest is the parent's. It is a Lab-only
 * package like every other here, scoped to the DGX Spark, and UNMEASURED: no
 * upstream graph pairs modality guidance with the distilled transformer at
 * CFG 1, and its cost on the GB10 (one extra half-resolution pass per stage-1
 * step) has not been timed.
 * ================================================================ */

export const LTX25_LAB_A2V_MODALITY_PACKAGE_ID = "ltx25-lab-a2v-modality" as const;

export const LTX25_LAB_A2V_MODALITY_SOURCE_SHA256 =
  "0ddf93a41874d9c847bdc6d2d129678fd3fed145dc4dbd133fa3a3536b763b14";
export const LTX25_LAB_A2V_MODALITY_SOURCE_GRAPH_SHA256 =
  "a6b9c2be2aed93302840bc14e2c78e88f867747a1554ec675eac784414361bf4";

/** The node the derivation adds, and the slot that sets its scale. */
export const LTX25_LAB_A2V_MODALITY_NODE_ID = "2301" as const;
export const LTX25_LAB_A2V_MODALITY_SCALE_SLOT_ID = "modalityScale" as const;
/** The reference default the template carries (the core node's description and the vendor pipeline's); 1.0 disables it. */
export const LTX25_LAB_A2V_MODALITY_REFERENCE_SCALE = 3;

const MODALITY_SCALE = slot({
  id: LTX25_LAB_A2V_MODALITY_SCALE_SLOT_ID,
  label: "Stage-1 modality guidance (a2v)",
  path: [LTX25_LAB_A2V_MODALITY_NODE_ID, "inputs", "modality_scale"],
  valueKind: "number",
  description: "LTXVModalityGuidance#2301 on the stage-1 transformer only (CFGGuider 1022; stage 2 is unguided, as in Lightricks' A2VidPipelineTwoStage). Each stage-1 step runs one extra pass with the audio/video cross-attention severed and adds (scale - 1) x (cond - severed). The reference default is 3.0; 1.0 disables it before the extra pass. Unmeasured on the distilled transformer at CFG 1.",
});

/** The a2v lane's fourteen slots, then the scale. */
export const LTX25_LAB_A2V_MODALITY_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_A2V_DECLARED_SLOTS,
  MODALITY_SCALE,
]);

export const LTX25_LAB_A2V_MODALITY_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze(
  LTX25_A2V_DECLARED_ARTIFACTS.map((artifact) =>
    artifact.id === "generated-clip"
      ? Object.freeze({
          ...artifact,
          description:
            "The take, generated against the song slice with stage-1 modality guidance: 8-step distilled pass at half resolution, the encoded slice frozen and the a2v/v2a cross-attention guidance applied at every step, latent 2x spatial upscale, then the unguided 3-step refinement with the same frozen slice. The muxed audio is the trimmed waveform itself, never a decoded latent.",
        })
      : artifact),
);

const I2V_FORK_LABEL = (parentPackageId: string): string =>
  `Repository-pinned API Fork of ${parentPackageId} for the R&D Lab: SaveVideo written in the h264 re-encode form with the CRF as a slot, and stage 2 on its own KSamplerSelect; at House values it samples what the parent samples. Stage-2 ladder, stage-2 seed, stage-2 sampler, stage-2 keyframe hold, save CRF and bit depth are Declared Slots`;
const T2V_FORK_LABEL = (parentPackageId: string): string =>
  `Repository-pinned API Fork of ${parentPackageId} for the R&D Lab: the vendor's text-to-video switch (EmptyImage in place of LoadImage 1000, bypass true on LTXVImgToVideoInplace 1017 and 1106, as Lightricks' LTX-2.5_T2V_I2V_Two_Stage_Distilled blueprint drives it), SaveVideo written in the h264 re-encode form with the CRF as a slot, and stage 2 on its own KSamplerSelect. Stage-2 ladder, stage-2 seed, stage-2 sampler, save CRF and bit depth are Declared Slots`;
const DEV_LABEL = (forkPackageId: string): string =>
  `Repository-pinned API Fork of ${forkPackageId} matching the LTX-2.5 dev two-stage graph at docs/community-workflows/LTX-2-5-dev-model/video_ltx2_5_i2v_dev.json (origin uncertain; added in 79bd3bc4) node by node: dev INT8 transformer, LTXVScheduler stage 1, LTXVDualCFGGuider [3,3] with a live negative, dev + distilled LoRA 0.5 in stage 2; plus LTXVSpatioTemporalGuidance at scale 0 on the stage-1 model. Steps, both CFG scales, LoRA strength and STG scale are Declared Slots besides the Lab fork's.`;

export interface Ltx25LabPackage {
  readonly packageId: string;
  readonly parentPackageId: string;
  readonly displayName: string;
  readonly relativePath: string;
  readonly sourceSha256: string;
  readonly sourceGraphSha256: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
  readonly declaredSlots: readonly WorkflowDeclaredSlot[];
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  readonly precision: "int8" | "bf16";
  readonly textToVideo: boolean;
  /** Which LTX 2.5 transformer the package samples: the distilled one (CFG 1) or the dev one (guided). */
  readonly transformer: "distilled" | "dev";
  /** The catalog's `sourceProvenance.label`, as the catalog records it. */
  readonly provenanceLabel: string;
  /** The adapter-capable forks' one declared adapter (lib/comfy/ltx25-lab-adapter-packages.ts); absent everywhere else. */
  readonly adapterSlots?: readonly WorkflowAdapterSlot[];
}

export const LTX25_LAB_PACKAGES: readonly Ltx25LabPackage[] = Object.freeze([
  Object.freeze({
    packageId: LTX25_LAB_I2V_PACKAGE_ID,
    parentPackageId: "ltx25-i2v-two-stage",
    displayName: "R&D Lab · LTX 2.5 image to video, two-stage INT8 (Spark)",
    relativePath: `${LTX25_LAB_I2V_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_I2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_I2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_I2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_I2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: I2V_FORK_LABEL("ltx25-i2v-two-stage"),
  }),
  Object.freeze({
    packageId: LTX25_LAB_I2V_BF16_PACKAGE_ID,
    parentPackageId: "ltx25-i2v-two-stage-bf16",
    displayName: "R&D Lab · LTX 2.5 image to video, two-stage BF16 (Spark)",
    relativePath: `${LTX25_LAB_I2V_BF16_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_I2V_BF16_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_I2V_BF16_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_I2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_I2V_DECLARED_ARTIFACTS,
    precision: "bf16" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: I2V_FORK_LABEL("ltx25-i2v-two-stage-bf16"),
  }),
  Object.freeze({
    packageId: LTX25_LAB_T2V_PACKAGE_ID,
    parentPackageId: "ltx25-i2v-two-stage",
    displayName: "R&D Lab · LTX 2.5 text to video, two-stage INT8 (Spark)",
    relativePath: `${LTX25_LAB_T2V_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_T2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_T2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_T2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_T2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: T2V_FORK_LABEL("ltx25-i2v-two-stage"),
  }),
  Object.freeze({
    packageId: LTX25_LAB_T2V_BF16_PACKAGE_ID,
    parentPackageId: "ltx25-i2v-two-stage-bf16",
    displayName: "R&D Lab · LTX 2.5 text to video, two-stage BF16 (Spark)",
    relativePath: `${LTX25_LAB_T2V_BF16_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_T2V_BF16_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_T2V_BF16_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_T2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_T2V_DECLARED_ARTIFACTS,
    precision: "bf16" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: T2V_FORK_LABEL("ltx25-i2v-two-stage-bf16"),
  }),
  Object.freeze({
    packageId: LTX25_LAB_DEV_I2V_PACKAGE_ID,
    parentPackageId: LTX25_LAB_I2V_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 image to video, dev (guided) two-stage INT8 (Spark)",
    relativePath: `${LTX25_LAB_DEV_I2V_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_DEV_I2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_DEV_I2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_LAB_DEV_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_DEV_I2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_DEV_I2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "dev" as const,
    provenanceLabel: DEV_LABEL(LTX25_LAB_I2V_PACKAGE_ID),
  }),
  Object.freeze({
    packageId: LTX25_LAB_DEV_T2V_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 text to video, dev (guided) two-stage INT8 (Spark)",
    relativePath: `${LTX25_LAB_DEV_T2V_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_DEV_T2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_DEV_T2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_LAB_DEV_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_DEV_T2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_DEV_T2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: true,
    transformer: "dev" as const,
    provenanceLabel: DEV_LABEL(LTX25_LAB_T2V_PACKAGE_ID),
  }),
  Object.freeze({
    packageId: LTX25_LAB_A2V_MODALITY_PACKAGE_ID,
    parentPackageId: "ltx25-a2v",
    displayName: "R&D Lab · LTX 2.5 audio to video with stage-1 modality guidance, two-stage INT8 (Spark)",
    relativePath: `${LTX25_LAB_A2V_MODALITY_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_A2V_MODALITY_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_A2V_MODALITY_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_A2V_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_A2V_MODALITY_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_A2V_MODALITY_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: "Repository-pinned API Fork of ltx25-a2v for the R&D Lab, derived by scripts/derive-lab-modality-templates.mjs: ComfyUI v0.45.0's core LTXVModalityGuidance (node 2301, cross-modal a2v/v2a guidance, reference scale 3.0) on UNETLoader 1002 feeding the stage-1 CFGGuider 1022 only, as Lightricks' A2VidPipelineTwoStage guides stage 1 and runs stage 2 unguided; CFGGuider 1110 keeps 1002. Its modality_scale is a Declared Slot; every other node, literal and slot is the parent's",
  }),
]);

export const LTX25_LAB_PACKAGE_IDS: readonly string[] = Object.freeze(LTX25_LAB_PACKAGES.map((entry) => entry.packageId));
