import {
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";

/**
 * LTX 2.5 BRIDGE — a clip that starts on one frame and ENDS on another (#172).
 *
 * ## Why this exists
 *
 * Every camera measurement on this rig says the same thing and all of them
 * propose the same cure. §8r: no wording holds a framing, five times in twelve.
 * §8v-ii: a named move is obeyed as a DIRECTION and the AMOUNT is invented.
 * §8af: three different numeric asks produced 1.78x, 1.74x and 1.84x, so
 * notation is not parsed at all. §8an: the shipped camera phrases, each already
 * naming its ending in prose, put NINE OF ELEVEN requests into one pull-back.
 *
 * §8at then measured the cure. Conditioning the LAST frame on an image, with no
 * camera words in the prompt at all, landed a wide at 39px against a 37px
 * target and a close-up at 363px against 376px — opposite directions, both
 * inside 6%, from one identical opening frame. **Magnitude was never
 * uncontrollable; it was never controllable by LANGUAGE.**
 *
 * This package is that capability, built the vendor's way.
 *
 * ## THE GRAPH is the pinned two-stage bytes plus three nodes and two rewires
 *
 *   1200  LoadImage                  the END frame
 *   1210  ResizeImageMaskNode        identical settings to 1010
 *   1218  LTXVPreprocess             identical settings to 1018
 *   1017  LTXVImgToVideoInplace -> LTXVImgToVideoInplaceKJ, two images
 *   1106  the same, on the upscaled latent
 *
 * The end frame travels the SAME resize and preprocess path as the start frame,
 * so the two conditioning images differ only in which picture they are.
 *
 * ## Vendor-faithful, and deliberately NOT the way the spike did it
 *
 * The §8at spike used `LTXVAddGuide` with `frame_idx: -1`. It works, and it is
 * not what the vendor does. `video_ltx2_5_flf2v_fast_dev.json` (the reference
 * copy on the reading shelf) uses **two `LTXVImgToVideoInplaceKJ` nodes** —
 * ids 408 and 411 — carrying `["2", 0.8, 0.8, 0, -1]`: two images, strength 0.8
 * each, at frame index 0 and -1, applied to the EMPTY latent and again to the
 * UPSCALED latent. This package mirrors that exactly, including both stages.
 *
 * The difference is not cosmetic. `LTXVAddGuide` APPENDS the guide as extra
 * latent frames whose positions are tied to the resolution they were encoded
 * at, so on a template that upscales between its stages it needs
 * `LTXVCropGuides` before the upscaler, a fresh guide for stage 2 and another
 * crop before the decode — and without them stage 2 refuses outright with
 * `keyframe_idxs holds 2550 tokens, which is not a whole number of 2040-token
 * latent frames`. The KJ node writes IN PLACE, so the latent shape never
 * changes and none of that applies. Following the vendor removed three nodes
 * and a whole class of failure.
 *
 * ## MEASURED on the Spark before this file was written
 *
 * Start = a chest-up keyframe at 174px of face. End = a rendered close-up at
 * 376px. Seed 70707, 1920x1088, 5 s, prompt carrying no camera words.
 *
 *   first frame  174px      exactly the start image
 *   2.5 s        214px      a smooth travel between them
 *   last frame   376px      exactly the end image
 *
 * Both endpoints exact, and confirmed by opening the frames beside their two
 * source images. For comparison the §8at spike's `LTXVAddGuide` arm reached
 * 363px against the same 376px target; the vendor's in-place route is tighter.
 *
 * ## NOT OFFERED, and that is the issue's own rule
 *
 * #172 requires each new package to be "measured on the DGX Spark and the RTX
 * 5090 before it is offered on either". Only the Spark is measured here, and
 * #147 walls off the 5090. So this ships `sovereign` — pinned bytes, declared
 * slots, a model manifest that matches the graph — and selectable by nothing,
 * exactly as `ltx25-i2v-two-stage-temporal` did while its cost was unknown.
 *
 * It also carries NO new model: the five artifacts are the parent's five,
 * unchanged, because `LTXVImgToVideoInplaceKJ` is a node and not a weight.
 *
 * All hashes below were produced by `scripts/hash-workflow-package.mjs generate`
 * and must never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-bridge
 */

/** Catalog id. */
export const LTX25_I2V_BRIDGE_PACKAGE_ID = "ltx25-i2v-bridge" as const;

/** SHA-256 of the exact templates/ltx25-i2v-bridge.json source bytes. */
export const LTX25_I2V_BRIDGE_SOURCE_SHA256 =
  "3644c75fd27408bd519592abea70693c6d43ee0dbc7bfdcaabd51798c8bedabe";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_I2V_BRIDGE_SOURCE_GRAPH_SHA256 =
  "9a4a3d27f2ef39625a95cc2be1f39750e0304e51d9540b2d4a486fe6b740962f";

/**
 * The parent's five artifacts, unchanged. The bridge adds nodes, not weights:
 * `LTXVImgToVideoInplaceKJ` is the same VAE encode the single-image node does,
 * performed twice.
 */
export const LTX25_I2V_BRIDGE_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST;

/**
 * The parent's roster, with `keyframeStrength` REBOUND and two slots added.
 *
 * The rebind is not optional and is the one thing a reader must not skim: the
 * parent binds `keyframeStrength` to `["1017","inputs","strength"]`, and on the
 * KJ node that input does not exist. A package inheriting the parent's paths
 * unchanged would carry a slot pointing at nothing — which `npm run trace:slots`
 * would report as DEAD, and which is exactly the class of defect this repo has
 * paid for before.
 */
export const LTX25_I2V_BRIDGE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] =
  Object.freeze([
    ...LTX25_I2V_TWO_STAGE_DECLARED_SLOTS.map((slot) => {
      if (slot.id === "keyframeStrength") {
        return Object.freeze({
          ...slot,
          path: Object.freeze(["1017", "inputs", "num_images.strength_1"]),
          description:
            "Conditioning strength of the START frame on stage 1, now the first image of a two-image in-place insert. The vendor's flf2v blueprint carries 0.8 here where the single-image lane carries 0.7.",
        });
      }
      if (slot.id === "referenceImage") {
        return Object.freeze({
          ...slot,
          label: "Start frame",
          description:
            "Exact ComfyUI input filename used as the START frame, inserted at frame index 0 on both stages. Paired with `endImage`; a bridge with only one of them is not this package.",
        });
      }
      return slot;
    }),
    Object.freeze({
      id: "endImage",
      label: "End frame",
      path: Object.freeze(["1200", "inputs", "image"]),
      valueKind: "text" as const,
      description:
        "Exact ComfyUI input filename used as the END frame, inserted at frame index -1 on both stages. This is what makes the clip land on a known picture instead of wherever a camera sentence stopped.",
    }),
    Object.freeze({
      id: "endReferenceLongestSide",
      label: "End frame resize",
      path: Object.freeze(["1210", "inputs", "resize_type.longer_size"]),
      valueKind: "integer" as const,
      description:
        "Longest side the END frame is resized to before its JPEG-simulation pass, bound to the same value as the START frame's. The template carries the vendor's 1536 on BOTH resizes, and the lane raised only node 1010 to the render's own longest side -- so the frame the clip LANDS on was lanczos-downsampled to 1536, compressed at that reduced size and bilinear-upsampled back, while the opening frame passed through untouched. The clip arrived at the right composition with a visibly softer last second. Binding both keeps the vendor's symmetry at whatever resolution the render actually asks for.",
    }),
    Object.freeze({
      id: "endFrameStrength",
      label: "End frame strength",
      path: Object.freeze(["1017", "inputs", "num_images.strength_2"]),
      valueKind: "number" as const,
      description:
        "Conditioning strength of the END frame on stage 1. The vendor's blueprint uses 0.8, the same as the start frame; lowering it lets the ending drift, which is the opposite of why this lane exists.",
    }),
  ]);

/** The parent's artifacts plus the end frame, which is a second required input. */
export const LTX25_I2V_BRIDGE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  Object.freeze([
    ...LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS.map((artifact) =>
      artifact.id === "start-image"
        ? Object.freeze({
            ...artifact,
            description:
              "Exact image used as the START frame, inserted at index 0 on both stages.",
          })
        : artifact.id === "generated-clip"
          ? Object.freeze({
              ...artifact,
              description:
                "The joint audio/video take, travelling from the start image to the END image: 8-step distilled pass at half resolution, latent 2x spatial upscale, then a 3-step refinement at full resolution, both frames re-inserted in place at each stage.",
            })
          : artifact,
    ),
    Object.freeze({
      id: "end-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "endImage",
      description:
        "Exact image the clip must END on, conditioned at frame index -1 on both stages.",
    }),
  ]);

/**
 * The literals the pinned template carries at each bound slot. Two differ from
 * the parent and both are the vendor's flf2v values rather than this repo's
 * single-image ones.
 */
export const LTX25_I2V_BRIDGE_SOURCE_SLOT_VALUES = Object.freeze({
  ...LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
  keyframeStrength: 0.8,
  endImage: "",
  endFrameStrength: 0.8,
  /* Node 1210's own literal. e77acd7a (2026-09-23) bound this slot and left it
   * out of this table, so every bridge Run threw "pins no source literal" while
   * writing its submission receipt, AFTER the POST: the clip rendered and was
   * never adopted, and a successor re-claimed the Run every 30 s (found
   * 2026-09-25 at attempts=36). */
  endReferenceLongestSide: 1536,
});

/** The vendor's flf2v defaults: 0.8 on both frames, not the single-image 0.7. */
export const LTX25_I2V_BRIDGE_BLUEPRINT_DEFAULTS = Object.freeze({
  keyframeStrength: 0.8,
  endFrameStrength: 0.8,
  inputCompression: 18,
  referenceLongestSide: 1536,
  /* The template's own value on node 1210, the END frame's resize -- the vendor
   * carries 1536 on both resizes and this records that at-rest parity. */
  endReferenceLongestSide: 1536,
});

/** Every bound node keeps its parent id; 1200/1210/1218 are additions. */
export const LTX25_I2V_BRIDGE_SLOT_PATHS = Object.freeze({
  ...LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  keyframeStrength: Object.freeze(["1017", "inputs", "num_images.strength_1"]),
  endImage: Object.freeze(["1200", "inputs", "image"]),
  endFrameStrength: Object.freeze(["1017", "inputs", "num_images.strength_2"]),
  endReferenceLongestSide: Object.freeze(["1210", "inputs", "resize_type.longer_size"]),
});
