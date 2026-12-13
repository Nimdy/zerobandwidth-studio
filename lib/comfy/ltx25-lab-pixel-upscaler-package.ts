import {
  LTX25_IC_LORA_DECLARED_ARTIFACTS,
  LTX25_IC_LORA_DECLARED_SLOTS,
  LTX25_IC_LORA_PACKAGES,
} from "./ltx25-ic-lora-packages";
import type {
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

/**
 * THE R&D LAB'S x2 UPSCALER (2026-09-26): the Upscale tool's LTX engine, and a
 * LAB-ONLY package. Nothing in the shot resolver, `CANDIDATE_RECIPES` or
 * `ACCEPTED_LTX_PACKAGE_IDS` names it, and a shot pin to it is refused
 * (tests/lab-upscale.test.mjs); the Lab's mode registry is the only thing that
 * offers it, and only on the DGX Spark (workflow-hosts.json).
 *
 * It is `ltx25-ic-lora-pixel-upscaler-x2-crf12` with ONE change that matters:
 * CreateVideo writes 10-bit (`bit_depth: 10`, which ComfyUI's H.264 re-encode
 * turns into yuv420p10le) instead of 8-bit. The decoder hands CreateVideo
 * floats; an 8-bit save quantises them to 256 levels per channel before any
 * master ever sees them, and a 10-bit master of an 8-bit window only carries
 * that banding forward. The SaveVideo codec (h264, re-encode, CRF 12) is the
 * CRF-12 revision's, unchanged, and the filename prefix default reads
 * `video/lab/...` (the prefix slot overwrites it on every Run anyway). Every
 * other node, literal, slot and weight is the pixel upscaler's own, so the
 * model manifest IS the upscaler's.
 *
 * MEASURED ON THE SPARK, ONE WINDOW (2026-09-26, window Run 168425e3): the
 * first output read back as H.264 High 10, yuv420p10le, 3840x2176, 49 frames
 * (the first 10-bit save on the Spark's ComfyUI v0.34.0 and its PyAV), and
 * that one watched 49-frame 4K window set the Lab's window ceiling
 * (`LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS`, lib/lab/lab-windows.ts, where the
 * memory and the look are recorded).
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-lab-pixel-upscaler-x2
 */

export const LTX25_LAB_PIXEL_UPSCALER_X2_PACKAGE_ID = "ltx25-lab-pixel-upscaler-x2" as const;

export const LTX25_LAB_PIXEL_UPSCALER_X2_SOURCE_SHA256 =
  "cdcc20649bb758c7db48cbad61c0675a5dead76fca5220627042b2e3db07f9b0";
export const LTX25_LAB_PIXEL_UPSCALER_X2_SOURCE_GRAPH_SHA256 =
  "343d812a98bfec470dff9d073f1ba996bb739b76560475e873777b706eb1d487";

const PARENT = LTX25_IC_LORA_PACKAGES.find((entry) => entry.effectId === "pixel-upscaler-x2")!;

/** The pixel upscaler's own weights: the INT8 transformer and Gemma, the x2 IC-LoRA, both VAEs. */
export const LTX25_LAB_PIXEL_UPSCALER_X2_MODEL_MANIFEST: WorkflowModelDependencyManifest = PARENT.modelManifest;
export const LTX25_LAB_PIXEL_UPSCALER_X2_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = LTX25_IC_LORA_DECLARED_SLOTS;
export const LTX25_LAB_PIXEL_UPSCALER_X2_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = LTX25_IC_LORA_DECLARED_ARTIFACTS;
