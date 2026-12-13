import type { WorkflowDeclaredArtifact, WorkflowDeclaredSlot } from "./workflow-catalog-types";
import { LTX25_INGREDIENTS_MODEL_DEPENDENCIES, LTX25_INGREDIENTS_MODEL_MANIFEST } from "./ltx25-ingredients-package";

/**
 * Reference-only adaptation of the official LTX 2.5 Ingredients workflow.
 * An empty video latent receives a sheet repeated for the requested frame count;
 * there is no opening-image condition or prompt composer in this package.
 * Uses the installed quantized distilled transformer/encoder and existing tiled
 * decoder. This is a pinned API fork, not upstream-exact bytes or a quality claim.
 * Adaptations and upstream identity: docs/community-workflows/ltx25-ingredients-reference-only.provenance.json.
 */
export const LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID = "ltx25-ingredients-reference-only" as const;
export const LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256 =
  "de651ebd422b68e1bcdff2d114ec2e501dee7d7460edb8b7c01ea6f094e5629d";
export const LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256 =
  "f111b113a888d79818c2bbc9d1aa37645ba6e48e92fd7e74959a5000f57b04d5";
export const LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION =
  `${LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID}@sha256:${LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256}` as const;
export const LTX25_INGREDIENTS_REFERENCE_ONLY_UPSTREAM_REVISION = "b9446f5972d33ebeda7d970eb89b80b687db7626";
export const LTX25_INGREDIENTS_REFERENCE_ONLY_UPSTREAM_URL =
  "https://github.com/Lightricks/ComfyUI-LTXVideo/blob/b9446f5972d33ebeda7d970eb89b80b687db7626/example_workflows/2.5/LTX-2.5_ICLoRA_Ingredients_Single_Stage_Distilled.json";

// Loader node IDs, locators, bytes and uses are identical to the historical
// package. Reuse its immutable manifest rather than inventing a second authority.
export const LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_DEPENDENCIES = LTX25_INGREDIENTS_MODEL_DEPENDENCIES;
export const LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST = LTX25_INGREDIENTS_MODEL_MANIFEST;

export const LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  Object.freeze({ id: "prompt", label: "Exact instruction", path: Object.freeze(["1007", "inputs", "text"]), valueKind: "text" as const,
    description: "The artist's exact instruction. Nothing is appended or enhanced by this graph." }),
  Object.freeze({ id: "negativePrompt", label: "Negative prompt", path: Object.freeze(["1008", "inputs", "text"]), valueKind: "text" as const,
    description: "Declared text input; CFG is fixed at 1, so negative guidance has no effect." }),
  Object.freeze({ id: "referenceSheet", label: "Reference sheet", path: Object.freeze(["2000", "inputs", "image"]), valueKind: "text" as const,
    description: "The reviewed sheet, repeated for the requested frame count as the IC-LoRA guide. It is not an opening frame. Prepare its pixels at the declared output geometry." }),
  Object.freeze({ id: "seed", label: "Seed", path: Object.freeze(["1025", "inputs", "noise_seed"]), valueKind: "integer" as const,
    description: "Sampler noise seed." }),
  Object.freeze({ id: "width", label: "Width", path: Object.freeze(["1016", "inputs", "width"]), valueKind: "integer" as const,
    description: "Video width, matching the reference sheet. Must be divisible by 32." }),
  Object.freeze({ id: "height", label: "Height", path: Object.freeze(["1016", "inputs", "height"]), valueKind: "integer" as const,
    description: "Video height, matching the reference sheet. Must be divisible by 32." }),
  Object.freeze({ id: "fps", label: "Frame rate", path: Object.freeze(["1014", "inputs", "value"]), valueKind: "number" as const,
    description: "Video and joint-audio frame rate. The existing route admits supported integer rates." }),
  Object.freeze({ id: "durationSeconds", label: "Take length", path: Object.freeze(["1015", "inputs", "value"]), valueKind: "number" as const,
    description: "Requested duration. One shared graph expression computes 1 + floor(fps*seconds/8)*8 for video, audio and guide repetition." }),
  Object.freeze({ id: "icLoraStrength", label: "Reference adapter strength", path: Object.freeze(["2001", "inputs", "strength_model"]), valueKind: "number" as const,
    description: "Ingredients adapter strength. The source uses the official effective value 1.3; guide strength separately remains fixed at 1." }),
  Object.freeze({ id: "outputPrefix", label: "Output prefix", path: Object.freeze(["1001", "inputs", "filename_prefix"]), valueKind: "text" as const,
    description: "The Run's output location." }),
]);

export const LTX25_INGREDIENTS_REFERENCE_ONLY_SLOT_PATHS = Object.freeze(Object.fromEntries(
  LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_SLOTS.map(slot => [slot.id, slot.path]),
)) as Readonly<Record<string, readonly (string | number)[]>>;

// Independent literals let parity restore the original graph without trusting
// a subsequently changed template file.
export const LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES = Object.freeze({
  prompt: "", negativePrompt: "", referenceSheet: "", seed: 42,
  width: 960, height: 544, fps: 24, durationSeconds: 5, icLoraStrength: 1.3,
  outputPrefix: "video/ltx25-ingredients-reference-only",
});

export const LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  Object.freeze({ id: "reference-sheet", direction: "input" as const, mediaKind: "image", cardinality: "one" as const,
    slotId: "referenceSheet", description: "The reviewed reference sheet; the only image input." }),
  Object.freeze({ id: "clip", direction: "output" as const, mediaKind: "video", cardinality: "one" as const,
    description: "The generated take with joint audio, after removing guide frames." }),
]);
