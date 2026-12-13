import "server-only";

import {
  LTX25_I2V_DECLARED_ARTIFACTS,
  LTX25_I2V_DECLARED_SLOTS,
  LTX25_I2V_MODEL_MANIFEST,
  LTX25_I2V_SOURCE_SHA256,
} from "./ltx25-i2v-package";
import {
  LTX25_INGREDIENTS_DECLARED_ARTIFACTS,
  LTX25_INGREDIENTS_DECLARED_SLOTS,
  LTX25_INGREDIENTS_MODEL_MANIFEST,
  LTX25_INGREDIENTS_PACKAGE_ID,
  LTX25_INGREDIENTS_SOURCE_SHA256,
} from "./ltx25-ingredients-package";
import {
  LTX25_MSR_DECLARED_ARTIFACTS,
  LTX25_MSR_DECLARED_SLOTS,
  LTX25_MSR_MODEL_MANIFEST,
  LTX25_MSR_PACKAGE_ID,
  LTX25_MSR_SOURCE_SHA256,
} from "./ltx25-msr-package";
import {
  LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_ARTIFACTS,
  LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_SLOTS,
  LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST,
  LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256,
  LTX25_INGREDIENTS_REFERENCE_ONLY_UPSTREAM_REVISION,
  LTX25_INGREDIENTS_REFERENCE_ONLY_UPSTREAM_URL,
} from "./ltx25-ingredients-reference-only-package";
import {
  LTX25_MSR_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_MSR_TWO_STAGE_DECLARED_SLOTS,
  LTX25_MSR_TWO_STAGE_MODEL_MANIFEST,
  LTX25_MSR_TWO_STAGE_PACKAGE_ID,
  LTX25_MSR_TWO_STAGE_SOURCE_SHA256,
} from "./ltx25-msr-two-stage-package";
import {
  LTX25_I2V_TWO_STAGE_PACKAGE_ID,
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_SOURCE_SHA256,
} from "./ltx25-i2v-two-stage-package";
import {
  LTX25_I2V_TWO_STAGE_BF16_PACKAGE_ID,
  LTX25_I2V_TWO_STAGE_BF16_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_BF16_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
} from "./ltx25-i2v-two-stage-bf16-package";
import {
  LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_TEMPORAL_PACKAGE_ID,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256,
} from "./ltx25-i2v-two-stage-temporal-package";
import {
  LTX25_I2V_BRIDGE_DECLARED_ARTIFACTS,
  LTX25_I2V_BRIDGE_DECLARED_SLOTS,
  LTX25_I2V_BRIDGE_MODEL_MANIFEST,
  LTX25_I2V_BRIDGE_PACKAGE_ID,
  LTX25_I2V_BRIDGE_SOURCE_SHA256,
} from "./ltx25-i2v-bridge-package";
import {
  LTX25_A2V_DECLARED_ARTIFACTS,
  LTX25_A2V_DECLARED_SLOTS,
  LTX25_A2V_MODEL_MANIFEST,
  LTX25_A2V_PACKAGE_ID,
  LTX25_A2V_SOURCE_SHA256,
} from "./ltx25-a2v-package";
import {
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_REVISION,
  QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_URL,
} from "./qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_URL,
} from "./qwen-image-edit-2511-project-keyframe";
import { snapshotWorkflowModelDependencyManifest } from "./workflow-model-dependencies";
import { Z_IMAGE_TURBO_MODEL_MANIFEST } from "./z-image-turbo";
import {
  FLUX2_KLEIN_4B_DECLARED_ARTIFACTS,
  FLUX2_KLEIN_4B_DECLARED_SLOTS,
  FLUX2_KLEIN_4B_MODEL_MANIFEST,
  FLUX2_KLEIN_4B_PACKAGE_ID,
  FLUX2_KLEIN_4B_SOURCE_SHA256,
  FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_SOURCE_SHA256,
  FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_CARD_SOURCE_SHA256,
  FLUX2_KLEIN_UPSTREAM_URL,
  FLUX2_KLEIN_UPSTREAM_REVISION,
} from "./flux2-klein-4b";
import {
  FLUX2_KLEIN_4B_EDIT_DECLARED_ARTIFACTS,
  FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
  FLUX2_KLEIN_4B_EDIT_MODEL_MANIFEST,
  FLUX2_KLEIN_4B_EDIT_PACKAGE_ID,
  FLUX2_KLEIN_4B_EDIT_SOURCE_SHA256,
  FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_ARTIFACTS,
  FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256,
  FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_SLOTS,
  FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_ARTIFACTS,
  FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256,
  FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_SLOTS,
  FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256,
  FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_SHA256,
  FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256,
  FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
  FLUX2_KLEIN_EDIT_UPSTREAM_URL,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_SOURCE_SHA256,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_SOURCE_SHA256,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_SOURCE_SHA256,
} from "./flux2-klein-4b-edit";
import {
  Z_IMAGE_BASE_DECLARED_ARTIFACTS,
  Z_IMAGE_BASE_DECLARED_SLOTS,
  Z_IMAGE_BASE_MODEL_MANIFEST,
  Z_IMAGE_BASE_PACKAGE_ID,
  Z_IMAGE_BASE_SOURCE_SHA256,
  Z_IMAGE_BASE_UPSTREAM_REVISION,
  Z_IMAGE_BASE_UPSTREAM_URL,
} from "./z-image-base";
import {
  LTX25_I2V_CINEMAGRAPH_DECLARED_ARTIFACTS,
  LTX25_I2V_CINEMAGRAPH_DECLARED_SLOTS,
  LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST,
  LTX25_I2V_CINEMAGRAPH_PACKAGE_ID,
  LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256,
} from "./ltx25-i2v-cinemagraph-package";
import {
  LTX25_I2V_SPEED_DECLARED_ARTIFACTS,
  LTX25_I2V_SPEED_DECLARED_SLOTS,
  LTX25_I2V_SPEED_MODEL_MANIFEST,
  LTX25_I2V_SPEED_PACKAGE_ID,
  LTX25_I2V_SPEED_SOURCE_SHA256,
} from "./ltx25-i2v-speed-package";
import {
  LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID,
  LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
} from "./ltx25-i2v-two-stage-adapter-package";
import {
  LTX25_IC_LORA_DECLARED_ARTIFACTS,
  LTX25_IC_LORA_DECLARED_SLOTS,
  LTX25_IC_LORA_MASTER_ENCODE_PACKAGES,
  LTX25_IC_LORA_PACKAGES,
  LTX25_IC_LORA_UPSTREAM_REVISION,
  LTX25_IC_LORA_UPSTREAM_URL,
} from "./ltx25-ic-lora-packages";
import { LTX25_MASTER_ENCODE_CRF, LTX25_MASTER_ENCODE_REVISIONS } from "./ltx25-master-encode-packages";
import { LTX25_LAB_PACKAGES } from "./ltx25-lab-packages";
import { LTX25_LAB_MULTISHOT_PACKAGES } from "./ltx25-lab-multishot-packages";
import { LTX25_LAB_ATTENTION_V4_PACKAGES } from "./ltx25-lab-attention-v4-package";
import { LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES } from "./ltx25-lab-attention-comfy-v045-packages";
import { LTX25_LAB_ATTENTION_V3_PACKAGES } from "./ltx25-lab-attention-v3-package";
import { LTX25_LAB_ATTENTION_V2_PACKAGES } from "./ltx25-lab-attention-v2-package";
import { LTX25_LAB_ATTENTION_PACKAGES } from "./ltx25-lab-attention-package";
import { LTX25_LAB_PRISM_PACKAGES } from "./ltx25-lab-prism-packages";
import { LTX25_LAB_ADAPTER_PACKAGES } from "./ltx25-lab-adapter-packages";
import { RESEARCH_CATALOG_ENTRIES, RESEARCH_LAB_PACKAGES } from "@/lib/research/lab-extensions";
import {
  LTX25_LAB_PIXEL_UPSCALER_X2_DECLARED_ARTIFACTS,
  LTX25_LAB_PIXEL_UPSCALER_X2_DECLARED_SLOTS,
  LTX25_LAB_PIXEL_UPSCALER_X2_MODEL_MANIFEST,
  LTX25_LAB_PIXEL_UPSCALER_X2_PACKAGE_ID,
  LTX25_LAB_PIXEL_UPSCALER_X2_SOURCE_SHA256,
} from "./ltx25-lab-pixel-upscaler-package";
import {
  LTX25_LAB_RETAKE_DECLARED_ARTIFACTS,
  LTX25_LAB_RETAKE_DECLARED_SLOTS,
  LTX25_LAB_RETAKE_MODEL_MANIFEST,
  LTX25_LAB_RETAKE_PACKAGE_ID,
  LTX25_LAB_RETAKE_PROVENANCE_LABEL,
  LTX25_LAB_RETAKE_REFERENCE_URL,
  LTX25_LAB_RETAKE_SOURCE_SHA256,
} from "./ltx25-lab-retake-package";
import {
  LTX25_LAB_EXTEND_DECLARED_ARTIFACTS,
  LTX25_LAB_EXTEND_DECLARED_SLOTS,
  LTX25_LAB_EXTEND_MODEL_MANIFEST,
  LTX25_LAB_EXTEND_PACKAGE_ID,
  LTX25_LAB_EXTEND_PROVENANCE_LABEL,
  LTX25_LAB_EXTEND_REFERENCE_URL,
  LTX25_LAB_EXTEND_SOURCE_SHA256,
} from "./ltx25-lab-extend-package";
import {
  LTX25_EXTEND_DECLARED_ARTIFACTS,
  LTX25_EXTEND_DECLARED_SLOTS,
  LTX25_EXTEND_MODEL_MANIFEST,
  LTX25_EXTEND_PACKAGE_ID,
  LTX25_EXTEND_PROVENANCE_LABEL,
  LTX25_EXTEND_REFERENCE_URL,
  LTX25_EXTEND_SOURCE_SHA256,
} from "./ltx25-extend-package";
import {
  LTX25_RETAKE_DECLARED_ARTIFACTS,
  LTX25_RETAKE_DECLARED_SLOTS,
  LTX25_RETAKE_MODEL_MANIFEST,
  LTX25_RETAKE_PACKAGE_ID,
  LTX25_RETAKE_PROVENANCE_LABEL,
  LTX25_RETAKE_REFERENCE_URL,
  LTX25_RETAKE_SOURCE_SHA256,
} from "./ltx25-retake-package";
import type {
  WorkflowCatalogManifestEntry,
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowSourceProvenance,
} from "./workflow-catalog-types";

export const LTX_OFFICIAL_WORKFLOW_UPSTREAM_REVISION =
  "aceeae9635f6d493f2893ba3c411a1c36031788a";

const REPOSITORY_SOURCE: WorkflowSourceProvenance = Object.freeze({
  label: "ZeroBandwidth repository artifact",
  verification: "repository-pinned",
  upstreamUrl: null,
  upstreamRevision: null,
});

/*
 * THIRD-PARTY LINEAGE THE CATALOG USED TO CALL OUR OWN (corrected 2026-11-23). Both
 * entries below carried REPOSITORY_SOURCE, which the workflow browser and every new
 * LTX receipt present as "ZeroBandwidth repository artifact". Neither graph is:
 *
 *  - z-image-turbo.json is an API export of Comfy-Org's MIT `image_z_image_turbo.json`:
 *    its node ids are that template's subgraph 57 flattened ("57:27" is node 27 inside
 *    subgraph 57), and its 129-character prompt, model files and sampler values are the
 *    template's. Only the seed differs, the template's widget being "randomize".
 *  - ltx25-i2v.json was converted from Lightricks' `LTX-2.5_T2V_I2V_Single_Stage_Distilled.json`
 *    example workflow (ComfyUI-LTXVideo, LTX-2 Community License Agreement); the conversion
 *    is recorded in lib/comfy/ltx25-i2v-package.ts.
 *
 * Neither export revision was recorded, so `upstreamRevision` stays null and the URL
 * names the upstream file on its default branch, never a guessed revision. Only the
 * label and URL changed: the bytes, revisionId, provenanceClass and slots did not, and
 * a receipt frozen with the old label keeps it (receipts store this object per Run and
 * no reader compares it with the live catalog). THIRD_PARTY_NOTICES.md holds the
 * notices these labels point to.
 */
const Z_IMAGE_TURBO_SOURCE: WorkflowSourceProvenance = Object.freeze({
  label:
    "Repository-pinned API export of Comfy-Org/workflow_templates templates/image_z_image_turbo.json (MIT License, Copyright (c) 2023-present ComfyOrg; see THIRD_PARTY_NOTICES.md): the template's Text to Image (Z-Image-Turbo) subgraph flattened to API node ids 57:*, keeping its prompt, model files and sampler values; the seed differs from the template's randomized widget. The export revision was not recorded; no upstream-exact claim",
  verification: "repository-pinned",
  upstreamUrl:
    "https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_z_image_turbo.json",
  upstreamRevision: null,
});

const LTX25_I2V_SOURCE: WorkflowSourceProvenance = Object.freeze({
  label:
    "Repository-pinned API Fork of Lightricks' LTX-2.5_T2V_I2V_Single_Stage_Distilled.json example workflow (Lightricks/ComfyUI-LTXVideo example_workflows/2.5, LTX-2 Community License Agreement; see THIRD_PARTY_NOTICES.md), converted by scripts/convert-visual-to-api.mjs: subgraphs flattened, the prompt-enhancer switch lattice constant-folded, dead code eliminated from SaveVideo and the installed int8 weights substituted for the bf16 defaults. The source revision was not recorded; no upstream-exact or Visual/API equivalence claim",
  verification: "repository-pinned",
  upstreamUrl:
    "https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json",
  upstreamRevision: null,
});

const LTX_I2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  Object.freeze([
    Object.freeze({
      id: "start-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description: "Exact image used as the image-to-video start frame.",
    }),
    Object.freeze({
      id: "generated-clip",
      direction: "output" as const,
      mediaKind: "video",
      cardinality: "one" as const,
      description: "Generated video clip emitted by the workflow.",
    }),
  ]);

const Z_IMAGE_TURBO_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] =
  Object.freeze([
    Object.freeze({
      id: "prompt",
      label: "Prompt",
      path: Object.freeze(["57:27", "inputs", "text"]),
      valueKind: "text" as const,
      description: "Exact prompt text supplied to Z-Image Turbo.",
    }),
    Object.freeze({
      id: "seed",
      label: "Seed",
      path: Object.freeze(["57:3", "inputs", "seed"]),
      valueKind: "integer" as const,
      description: "Safe integer noise seed supplied to the sampler.",
    }),
    Object.freeze({
      id: "width",
      label: "Width",
      path: Object.freeze(["57:13", "inputs", "width"]),
      valueKind: "integer" as const,
      description: "Output width in pixels.",
    }),
    Object.freeze({
      id: "height",
      label: "Height",
      path: Object.freeze(["57:13", "inputs", "height"]),
      valueKind: "integer" as const,
      description: "Output height in pixels.",
    }),
    Object.freeze({
      id: "outputPrefix",
      label: "Output prefix",
      path: Object.freeze(["9", "inputs", "filename_prefix"]),
      valueKind: "text" as const,
      description: "ComfyUI filename prefix for the generated image.",
    }),
  ]);

const Z_IMAGE_TURBO_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  Object.freeze([
    Object.freeze({
      id: "generated-image",
      direction: "output" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      description: "Generated keyframe image emitted by the workflow.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_FULL_DECLARED_SLOTS:
  readonly WorkflowDeclaredSlot[] = Object.freeze([
    Object.freeze({
      id: "referenceImage",
      label: "Source Artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS.referenceImage,
      ]),
      valueKind: "text" as const,
      description:
        "Exact ComfyUI input filename for the hash-bound source image.",
    }),
    Object.freeze({
      id: "prompt",
      label: "Edit prompt",
      path: Object.freeze([...QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS.prompt]),
      valueKind: "text" as const,
      description:
        "Exact accepted edit text; queue-time code does not enhance or rewrite it.",
    }),
    Object.freeze({
      id: "seed",
      label: "Seed",
      path: Object.freeze([...QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS.seed]),
      valueKind: "integer" as const,
      description:
        "Noise seed supplied without changing the workflow-owned 40-step sampler.",
    }),
    Object.freeze({
      id: "outputPrefix",
      label: "Output prefix",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_FULL_SLOT_PATHS.outputPrefix,
      ]),
      valueKind: "text" as const,
      description: "Run-owned ComfyUI output prefix for the generated reference.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_FULL_DECLARED_ARTIFACTS:
  readonly WorkflowDeclaredArtifact[] = Object.freeze([
    Object.freeze({
      id: "source-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description: "Hash-bound Source Artifact consumed by Qwen Image Edit.",
    }),
    Object.freeze({
      id: "generated-image",
      direction: "output" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      description: "One generated character reference emitted by the workflow.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_DECLARED_SLOTS:
  readonly WorkflowDeclaredSlot[] = Object.freeze([
    Object.freeze({
      id: "referenceImage",
      label: "Identity Source Artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS.referenceImage,
      ]),
      valueKind: "text" as const,
      description: "Exact hash-bound identity authority supplied as Image 1.",
    }),
    Object.freeze({
      id: "wardrobeImage",
      label: "Wardrobe and silhouette artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS.wardrobeImage,
      ]),
      valueKind: "text" as const,
      description:
        "Exact hash-bound managed Back view supplied as Image 2 for clothing, body proportions, and hair length.",
    }),
    Object.freeze({
      id: "prompt",
      label: "Edit prompt",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS.prompt,
      ]),
      valueKind: "text" as const,
      description:
        "Exact accepted two-reference edit text; queue-time code does not enhance or rewrite it.",
    }),
    Object.freeze({
      id: "seed",
      label: "Seed",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS.seed,
      ]),
      valueKind: "integer" as const,
      description:
        "Noise seed supplied without changing the workflow-owned 40-step sampler.",
    }),
    Object.freeze({
      id: "outputPrefix",
      label: "Output prefix",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SLOT_PATHS.outputPrefix,
      ]),
      valueKind: "text" as const,
      description: "Run-owned ComfyUI output prefix for the generated reference.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_DECLARED_ARTIFACTS:
  readonly WorkflowDeclaredArtifact[] = Object.freeze([
    Object.freeze({
      id: "source-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description: "Hash-bound identity Source Artifact supplied as Image 1.",
    }),
    Object.freeze({
      id: "wardrobe-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "wardrobeImage",
      description:
        "Hash-bound managed supporting reference supplied as Image 2 for Recipe-declared pose, wardrobe, silhouette, and framing authority.",
    }),
    Object.freeze({
      id: "generated-image",
      direction: "output" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      description: "One generated character reference emitted by the workflow.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_DECLARED_SLOTS:
  readonly WorkflowDeclaredSlot[] = Object.freeze([
    Object.freeze({
      id: "referenceImage",
      label: "Identity Source Artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS.referenceImage,
      ]),
      valueKind: "text" as const,
      description: "Exact hash-bound identity authority supplied as Image 1.",
    }),
    Object.freeze({
      id: "rearViewImage",
      label: "Rear-view orientation artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS.rearViewImage,
      ]),
      valueKind: "text" as const,
      description:
        "Exact hash-bound managed Back view supplied as Image 2 for rear pose, anatomy, and orientation.",
    }),
    Object.freeze({
      id: "wardrobeImage",
      label: "Wardrobe and footwear artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS.wardrobeImage,
      ]),
      valueKind: "text" as const,
      description:
        "Exact hash-bound managed Full Body view supplied as Image 3 for clothing, body proportions, and footwear detail.",
    }),
    Object.freeze({
      id: "prompt",
      label: "Edit prompt",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS.prompt,
      ]),
      valueKind: "text" as const,
      description:
        "Exact accepted three-reference edit text; queue-time code does not enhance or rewrite it.",
    }),
    Object.freeze({
      id: "seed",
      label: "Seed",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS.seed,
      ]),
      valueKind: "integer" as const,
      description:
        "Noise seed supplied without changing the workflow-owned 40-step sampler.",
    }),
    Object.freeze({
      id: "outputPrefix",
      label: "Output prefix",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SLOT_PATHS.outputPrefix,
      ]),
      valueKind: "text" as const,
      description: "Run-owned ComfyUI output prefix for the generated reference.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_DECLARED_ARTIFACTS:
  readonly WorkflowDeclaredArtifact[] = Object.freeze([
    Object.freeze({
      id: "source-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description: "Hash-bound identity Source Artifact supplied as Image 1.",
    }),
    Object.freeze({
      id: "rear-view-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "rearViewImage",
      description:
        "Hash-bound managed Back evidence supplied as Image 2 for rear orientation.",
    }),
    Object.freeze({
      id: "wardrobe-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "wardrobeImage",
      description:
        "Hash-bound managed Full Body evidence supplied as Image 3 for wardrobe and footwear.",
    }),
    Object.freeze({
      id: "generated-image",
      direction: "output" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      description: "One generated character reference emitted by the workflow.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_DECLARED_SLOTS:
  readonly WorkflowDeclaredSlot[] = Object.freeze([
    Object.freeze({
      id: "referenceImage",
      label: "Source Artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS.referenceImage,
      ]),
      valueKind: "text" as const,
      description:
        "Exact ComfyUI input filename for the hash-bound character Source Artifact.",
    }),
    Object.freeze({
      id: "prompt",
      label: "Project keyframe prompt",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS.prompt,
      ]),
      valueKind: "text" as const,
      description:
        "Exact accepted project keyframe prompt; queue-time code does not enhance or rewrite it.",
    }),
    Object.freeze({
      id: "seed",
      label: "Seed",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS.seed,
      ]),
      valueKind: "integer" as const,
      description:
        "Noise seed supplied without changing the workflow-owned 40-step sampler.",
    }),
    Object.freeze({
      id: "width",
      label: "Width",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS.width,
      ]),
      valueKind: "integer" as const,
      description: "Project keyframe output width in pixels.",
    }),
    Object.freeze({
      id: "height",
      label: "Height",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS.height,
      ]),
      valueKind: "integer" as const,
      description: "Project keyframe output height in pixels.",
    }),
    Object.freeze({
      id: "outputPrefix",
      label: "Output prefix",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS.outputPrefix,
      ]),
      valueKind: "text" as const,
      description: "Run-owned ComfyUI output prefix for the generated keyframe.",
    }),
  ]);

/*
 * The two-character fork declares the SAME slots plus a second Source Artifact.
 * Derived from the one-reference list rather than restated: both graphs carry
 * the same node ids by construction, and a second hand-kept copy of a node id is
 * how a slot map drifts out from under its graph.
 */
const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_DECLARED_SLOTS:
  readonly WorkflowDeclaredSlot[] = Object.freeze([
    ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_DECLARED_SLOTS,
    Object.freeze({
      id: "secondReferenceImage",
      label: "Second Source Artifact",
      path: Object.freeze([
        ...QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SLOT_PATHS
          .secondReferenceImage,
      ]),
      valueKind: "text" as const,
      description:
        "Exact ComfyUI input filename for the SECOND cast character's hash-bound Source Artifact.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_DECLARED_ARTIFACTS:
  readonly WorkflowDeclaredArtifact[] = Object.freeze([
    Object.freeze({
      id: "source-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description:
        "Hash-bound character Source Artifact consumed by Qwen Image Edit.",
    }),
    Object.freeze({
      id: "generated-image",
      direction: "output" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      description: "One generated project keyframe emitted by the workflow.",
    }),
  ]);

const QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_DECLARED_ARTIFACTS:
  readonly WorkflowDeclaredArtifact[] = Object.freeze([
    Object.freeze({
      id: "source-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "referenceImage",
      description:
        "Hash-bound Source Artifact for the FIRST cast character.",
    }),
    Object.freeze({
      id: "second-source-image",
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: "secondReferenceImage",
      description:
        "Hash-bound Source Artifact for the SECOND cast character.",
    }),
    Object.freeze({
      id: "generated-image",
      direction: "output" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      description: "One generated project keyframe emitted by the workflow.",
    }),
  ]);

function freezeEntry(entry: WorkflowCatalogManifestEntry): WorkflowCatalogManifestEntry {
  return Object.freeze({
    ...entry,
    declaredSlots: Object.freeze([...entry.declaredSlots]),
    declaredArtifacts: Object.freeze(
      entry.declaredArtifacts.map((artifact) => Object.freeze({ ...artifact })),
    ),
    ...(entry.modelManifest
      ? { modelManifest: snapshotWorkflowModelDependencyManifest(entry.modelManifest) }
      : {}),
    ...(entry.adapterSlots
      ? { adapterSlots: Object.freeze(entry.adapterSlots.map((slot) => Object.freeze({ ...slot }))) }
      : {}),
    sourceProvenance: Object.freeze({ ...entry.sourceProvenance }),
  });
}

function execution(
  id: string,
  displayName: string,
  expectedRawSha256: string,
): WorkflowCatalogManifestEntry {
  return freezeEntry({
    id,
    displayName,
    relativePath: `${id}.json`,
    expectedRawSha256,
    provenanceClass: "canonical",
    format: "api",
    // Every entry built by this helper is a paused/unverified execution
    // artifact. The special case here was the 2.3 I2V lane, which is deleted:
    // the sovereign package declares its own entry explicitly below.
    operationalStatus: "unverified",
    artifactRole: "execution",
    declaredSlots: [],
    declaredArtifacts: [],
    sourceProvenance: REPOSITORY_SOURCE,
    publicationTarget: null,
  });
}

/**
 * The complete recovery-baseline inventory. Each entry pins one exact raw file
 * revision; moving or editing it changes the hash-qualified revision identity
 * and raises a catalog issue instead of silently changing an existing receipt.
 */
export const WORKFLOW_CATALOG_MANIFEST: readonly WorkflowCatalogManifestEntry[] =
  Object.freeze([
    freezeEntry({
      id: "ltx25-i2v",
      displayName: "LTX 2.5 I2V",
      relativePath: "ltx25-i2v.json",
      expectedRawSha256: LTX25_I2V_SOURCE_SHA256,
      // "fork", not "canonical": this graph is our derivation of Lightricks'
      // visual blueprint (subgraphs flattened, enhancer lattice folded, int8
      // weights substituted), not upstream-exact bytes.
      provenanceClass: "fork",
      format: "api",
      // "sovereign" asserts exactly what compileWorkflowPackage verifies: the
      // bytes are pinned (expectedRawSha256), the four bindable slots are
      // declared, and the model manifest matches this graph. All three are
      // mechanically checked on every compile — none are a promise about output.
      //
      // It does NOT assert quality. There is still no control Run, no receipt and
      // no Human Review for this package, so every take it produces is a Bounded
      // Candidate: guarded execution, output subject to exact-run review, no
      // transferable quality claim. That is the same ladder ltx-i2v climbed —
      // sovereignty first, evidence second — and the reason the render path still
      // defaults to 2.3 for unpinned shots.
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_MODEL_MANIFEST,
      sourceProvenance: LTX25_I2V_SOURCE,
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_INGREDIENTS_PACKAGE_ID,
      displayName: "LTX 2.5 Ingredients (reference-sheet identity)",
      relativePath: "ltx25-ingredients.json",
      expectedRawSha256: LTX25_INGREDIENTS_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      // Sovereign in the same narrow sense as every other entry: the bytes are
      // pinned, the slots are declared, and the model manifest matches the graph.
      // It asserts nothing about output — and here that caveat carries unusual
      // weight, because the IC-LoRA is a 2.3 adapter running on the 2.5
      // transformer. Lightricks says most such adapters carry over and asks that
      // each be validated before production use. This package exists so that
      // validation runs through the orchestrator with a receipt, rather than
      // through a script reaching past it.
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_INGREDIENTS_DECLARED_SLOTS,
      declaredArtifacts: LTX25_INGREDIENTS_DECLARED_ARTIFACTS,
      modelManifest: LTX25_INGREDIENTS_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v package with Lightricks' LTX-2.5 Ingredients IC-LoRA grafted on: UNETLoader -> LTXICLoRALoaderModelOnly -> LTXAddVideoICLoRAGuide, with LTXVCropGuides removing the guide frames after sampling. No separate distilled LoRA, because the 2.5 transformer already contains its distillation. No upstream-exact or cross-version equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Ingredients",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
      displayName: "LTX 2.5 Ingredients (reference-only, retired experiment)",
      relativePath: "ltx25-ingredients-reference-only.json",
      expectedRawSha256: LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "retired",
      artifactRole: "execution",
      declaredSlots: LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_SLOTS,
      declaredArtifacts: LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_ARTIFACTS,
      modelManifest: LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST,
      sourceProvenance: {
        label: "Reference-only API adaptation of the official Ingredients workflow: empty video latent and repeated sheet guide; installed quantized distilled transformer/encoder, local exact text, declared geometry and existing tiled decoder. No upstream-exact or visual qualification claim.",
        verification: "repository-pinned",
        upstreamUrl: LTX25_INGREDIENTS_REFERENCE_ONLY_UPSTREAM_URL,
        upstreamRevision: LTX25_INGREDIENTS_REFERENCE_ONLY_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_MSR_PACKAGE_ID,
      displayName: "LTX 2.5 MSR (multi-subject reference identity)",
      relativePath: "ltx25-msr-i2v.json",
      expectedRawSha256: LTX25_MSR_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      /*
       * Sovereign in the same narrow sense as every other entry -- pinned bytes,
       * declared slots, manifest matching the graph -- and here the caveat is
       * sharper than usual on two counts.
       *
       * The adapter is THIRD PARTY (LiconStudio, Apache-2.0, trained on 2.5) and
       * the graph names two node classes from the ComfyUI-LTX2.5-MSR pack. The
       * shipped ltx25-i2v already binds a custom-pack class (`LTXFloatToInt` from
       * ComfyUI-LTXVideo), so this is the same kind of dependency rather than a
       * new one -- but it is a SECOND one, and every base-model bump must
       * revalidate it.
       *
       * And the comparison that motivated it is CONFOUNDED: the MSR take that
       * held a flat 0.33-0.42 band and the shipped take that decayed were
       * DIFFERENT SHOTS -- low-motion versus a beach set with waving arms. This
       * package exists so that comparison can be run properly, through the
       * orchestrator, with a receipt. Nothing it produces is qualified.
       */
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_MSR_DECLARED_SLOTS,
      declaredArtifacts: LTX25_MSR_DECLARED_ARTIFACTS,
      modelManifest: LTX25_MSR_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v package with the LiconStudio MSR adapter grafted on: UNETLoader -> ComfyUILTX25MSRICLoRALoader -> ComfyUILTX25MSRMultiReferenceGuide inserted between the keyframe latent and the AV concat, with LTXVCropGuides removing the reference slots after sampling. No upstream-exact or equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference",
        upstreamRevision: "LTX-2.5-Licon-MSR-V1",
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_MSR_TWO_STAGE_PACKAGE_ID,
      displayName: "LTX 2.5 MSR two-stage (multi-subject reference identity)",
      relativePath: "ltx25-msr-two-stage.json",
      expectedRawSha256: LTX25_MSR_TWO_STAGE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      /*
       * The MSR lane that can take this app's default budget. Its single-stage
       * sibling samples directly at whatever raster it is given, so
       * `ltxSingleStageBudgetRefusal` refuses it at `upscaled-2x` -- and MSR at
       * `native` would give sub-floor faces, so a matched comparison against the
       * shipped two-stage lane needs this. Two guides, one per stage, because
       * stage 2 resamples and would otherwise re-open the identity stage 1 held.
       *
       * Same caveats as its sibling: third-party adapter, third-party node
       * classes, zero runs, nothing qualified.
       */
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_MSR_TWO_STAGE_DECLARED_SLOTS,
      declaredArtifacts: LTX25_MSR_TWO_STAGE_DECLARED_ARTIFACTS,
      modelManifest: LTX25_MSR_TWO_STAGE_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v-two-stage package with the LiconStudio MSR adapter grafted on: one ComfyUILTX25MSRMultiReferenceGuide per sampling stage, each cropped by LTXVCropGuides before its latent moves on. No upstream-exact or equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference",
        upstreamRevision: "LTX-2.5-Licon-MSR-V1",
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_I2V_TWO_STAGE_PACKAGE_ID,
      displayName: "LTX 2.5 I2V two-stage (vendor topology)",
      relativePath: "ltx25-i2v-two-stage.json",
      expectedRawSha256: LTX25_I2V_TWO_STAGE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      // Sovereign in the same narrow sense as every other entry: pinned bytes,
      // declared slots, a model manifest that matches the graph. It asserts
      // nothing about output. It exists so the vendor's own two-stage topology
      // can be MEASURED against the single-stage lane through the orchestrator
      // with a receipt, instead of argued about from blueprint screenshots.
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v package restructured into the vendor's two-stage topology: an 8-step distilled pass at half resolution, LTXVLatentUpsampler through ltx-2.5-latent-spatial-upscaler-x2, then a 3-step refinement at full resolution conditioned on the same start frame at strength 1. Stage 2 re-uses stage 1's separated audio latent. Cross-checked against scripts/convert-visual-to-api.mjs run on the official video_ltx2_5_i2v blueprint; no upstream-exact or Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_I2V_TWO_STAGE_BF16_PACKAGE_ID,
      displayName: "LTX 2.5 I2V two-stage BF16 (Spark)",
      relativePath: "ltx25-i2v-two-stage-bf16.json",
      expectedRawSha256: LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_TWO_STAGE_BF16_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_TWO_STAGE_BF16_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of ltx25-i2v-two-stage with the official BF16 distilled transformer and Gemma 4 12B in place of Comfy INT8 convrot. Same two-stage topology. Spark/DGX unpinned default; the 5090 INT8 package is unchanged",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_I2V_TWO_STAGE_TEMPORAL_PACKAGE_ID,
      displayName: "LTX 2.5 I2V two-stage + temporal 2x (measuring)",
      relativePath: "ltx25-i2v-two-stage-temporal.json",
      expectedRawSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      // Sovereign in the same narrow sense as its parent: pinned bytes,
      // declared slots, a model manifest that matches the graph (six models,
      // the temporal upscaler the sixth). It asserts nothing about output. It
      // exists so the vendor's temporal upsampler can be MEASURED against
      // Motion Polish's pixel-space interpolation through the orchestrator
      // with a receipt (#75). Not offered until the VRAM cost is on record.
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v-two-stage package with the vendor's latent TEMPORAL upsampler added between stage 2 and the decode: LatentUpscaleModelLoader(ltx-2.5-latent-temporal-upscaler-x2) -> LTXVLatentUpsampler over stage 2's separated video latent, CreateVideo assembling at twice the generation fps by an in-graph ComfyMathExpression; three nodes and two rewired inputs, the audio path untouched. No vendor blueprint ships for this pass in this ComfyUI build, so no upstream-exact claim",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_I2V_BRIDGE_PACKAGE_ID,
      displayName: "LTX 2.5 bridge: first-and-last frame (measuring)",
      relativePath: "ltx25-i2v-bridge.json",
      expectedRawSha256: LTX25_I2V_BRIDGE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      // Sovereign in the same narrow sense as its siblings: pinned bytes,
      // declared slots, and a model manifest that matches the graph — which is
      // the PARENT'S manifest unchanged, because this lane adds nodes and no
      // weights. It asserts nothing about output.
      //
      // NOT OFFERED, by #172's own rule: each new package is "measured on the
      // DGX Spark and the RTX 5090 before it is offered on either". The Spark is
      // measured (both endpoints exact, 174px -> 376px against a 376px target);
      // the 5090 is walled off by #147. So it is selectable by nothing until
      // that second measurement exists, exactly as the temporal lane was.
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_BRIDGE_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_BRIDGE_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_BRIDGE_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v-two-stage package carrying the vendor's first-and-last-frame conditioning: both LTXVImgToVideoInplace nodes become LTXVImgToVideoInplaceKJ with two images at frame indices 0 and -1 and strength 0.8 each, plus a second LoadImage/ResizeImageMaskNode/LTXVPreprocess path for the end frame whose settings are identical to the start frame's. The node choice and every literal follow video_ltx2_5_flf2v_fast_dev.json (its nodes 408 and 411); no new model is introduced",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: LTX25_A2V_PACKAGE_ID,
      displayName: "LTX 2.5 audio-to-video: cut to the song (measuring)",
      relativePath: "ltx25-a2v.json",
      expectedRawSha256: LTX25_A2V_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      // Sovereign in the same narrow sense as its siblings: pinned bytes,
      // declared slots, and a model manifest that matches the graph — which is
      // the PARENT'S manifest unchanged, because this lane rewires the audio
      // branch and introduces no weight. The audio VAE was already node 1003.
      //
      // `sovereign` is the WIRING axis, not a craft verdict: `unverified` would
      // make the package UNROUTABLE, so the qualification render meant to judge
      // it could never be pinned to a shot. Human Review is "not run".
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_A2V_DECLARED_SLOTS,
      declaredArtifacts: LTX25_A2V_DECLARED_ARTIFACTS,
      modelManifest: LTX25_A2V_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the ltx25-i2v-two-stage package carrying the vendor's audio-to-video conditioning: LTXVEmptyLatentAudio and LTXVAudioVAEDecode are removed and replaced by LoadAudio -> TrimAudioDuration -> LTXVAudioVAEEncode -> SetLatentNoiseMask over a SolidMask of zeros, concatenated into both stages and masked again for stage 2, with CreateVideo muxing the trimmed waveform itself. The topology follows LTX-2.5_A2V_Two_Stage_Distilled.json node for node, with one deliberate divergence: the trim duration is derived from the rendered frame count so the waveform and the picture are the same length, where the blueprint trims to the requested seconds and lets them differ. No new model is introduced",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    execution(
      "qwen-image-edit",
      "Qwen image edit",
      "1be94316fa205f6f5aa661fcfee47beac829ba9c224432b7958bc61e23242146",
    ),
    freezeEntry({
      id: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      displayName: "Qwen Image Edit 2511 official-full API candidate",
      relativePath: "qwen-image-edit-2511-official-full.json",
      expectedRawSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      // Execution-sovereign means this exact API graph, Declared Slots, model
      // manifest, and guarded Run lifecycle may execute. The Character Side
      // Recipe remains a candidate/Experiment with no quality qualification.
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: QWEN_IMAGE_EDIT_2511_FULL_DECLARED_SLOTS,
      declaredArtifacts: QWEN_IMAGE_EDIT_2511_FULL_DECLARED_ARTIFACTS,
      modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork derived manually from the official default non-Lightning Qwen Image Edit 2511 Visual Workflow; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_URL,
        upstreamRevision: QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      displayName: "Qwen Image Edit 2511 identity + wardrobe API candidate",
      relativePath: "qwen-image-edit-2511-official-full-two-reference.json",
      expectedRawSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts:
        QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned two-reference API Fork derived manually from the official default non-Lightning Qwen Image Edit 2511 Visual Workflow; Image 1 and Image 2 use the installed official node's declared multi-reference inputs; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_URL,
        upstreamRevision: QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
      displayName:
        "Qwen Image Edit 2511 identity + rear view + wardrobe API candidate",
      relativePath: "qwen-image-edit-2511-official-full-three-reference.json",
      expectedRawSha256: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts:
        QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned three-reference API Fork derived manually from the official default non-Lightning Qwen Image Edit 2511 Visual Workflow; Image 1, Image 2, and Image 3 use the installed official node's declared multi-reference inputs; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_URL,
        upstreamRevision: QWEN_IMAGE_EDIT_2511_VISUAL_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
      displayName: "Qwen Image Edit 2511 conditioned project-keyframe API Fork",
      relativePath: "qwen-image-edit-2511-project-keyframe.json",
      expectedRawSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_DECLARED_SLOTS,
      declaredArtifacts:
        QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_DECLARED_ARTIFACTS,
      modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork derived from the official default non-Lightning Qwen Image Edit 2511 Visual Workflow for conditioned project-keyframe generation; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_URL,
        upstreamRevision:
          QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
      displayName:
        "Qwen Image Edit 2511 conditioned two-character project-keyframe API Fork",
      relativePath: "qwen-image-edit-2511-project-keyframe-two-reference.json",
      expectedRawSha256:
        QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots:
        QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts:
        QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest:
        QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the two-reference Qwen Image Edit 2511 Fork, given the explicit project output raster for conditioned two-character project-keyframe generation; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_URL,
        upstreamRevision:
          QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_VISUAL_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: "z-image-turbo",
      displayName: "Z-Image Turbo",
      relativePath: "z-image-turbo.json",
      expectedRawSha256:
        "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4",
      provenanceClass: "canonical",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: Z_IMAGE_TURBO_DECLARED_SLOTS,
      declaredArtifacts: Z_IMAGE_TURBO_DECLARED_ARTIFACTS,
      modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST,
      sourceProvenance: Z_IMAGE_TURBO_SOURCE,
      publicationTarget: null,
    }),
    /* #165: DGX Spark sketch comparison arms; host-scoped in lib/system/hardware/workflow-hosts.json. */
    freezeEntry({
      id: FLUX2_KLEIN_4B_PACKAGE_ID,
      displayName: "FLUX.2 klein 4B (Spark)",
      relativePath: "flux2-klein-4b.json",
      expectedRawSha256: FLUX2_KLEIN_4B_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_4B_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein text-to-image Visual Workflow, distilled 4B subgraph: 4 steps, CFG 1, zeroed negative, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B (Spark)",
      relativePath: "flux2-klein-base-4b.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein text-to-image Visual Workflow, base 4B subgraph: 20 steps, CFG 5, empty negative, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_4B_EDIT_PACKAGE_ID,
      displayName: "FLUX.2 klein 4B edit, one image (Spark)",
      relativePath: "flux2-klein-4b-edit.json",
      expectedRawSha256: FLUX2_KLEIN_4B_EDIT_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_4B_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, distilled 4B subgraph with one ReferenceLatent image: 4 steps, CFG 1, zeroed negative; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_ID,
      displayName: "FLUX.2 klein 4B edit, two images (Spark)",
      relativePath: "flux2-klein-4b-edit-two-reference.json",
      expectedRawSha256: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_4B_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, distilled 4B subgraph with two chained ReferenceLatent images: 4 steps, CFG 1, zeroed negative; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B edit, one image (Spark)",
      relativePath: "flux2-klein-base-4b-edit.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, base 4B subgraph with one ReferenceLatent image: 20 steps, CFG 5, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B edit, two images (Spark)",
      relativePath: "flux2-klein-base-4b-edit-two-reference.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, base 4B subgraph with two chained ReferenceLatent images: 20 steps, CFG 5, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_ID,
      displayName: "FLUX.2 klein 4B edit, three images (Spark)",
      relativePath: "flux2-klein-4b-edit-three-reference.json",
      expectedRawSha256: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_4B_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, distilled 4B subgraph with three chained ReferenceLatent images: 4 steps, CFG 1, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B edit, three images (Spark)",
      relativePath: "flux2-klein-base-4b-edit-three-reference.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, base 4B subgraph with three chained ReferenceLatent images: 20 steps, CFG 5, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    /*
     * The klein-base CARD revisions (2026-09-26): byte-derived from the four
     * pinned base graphs above with the model card's sampler (50 steps, CFG 4)
     * and, on the edit graphs, lanczos reference resampling (the vendor
     * diffusers pipeline's filter) instead of nearest-exact. Registered BESIDE
     * the 20/5 graphs, never over them: a shot accepted on flux2-klein-base
     * keeps drawing the graph it was accepted against. Selected only by the
     * flux2-klein-base-card still engine; Spark-only by host scope.
     */
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B, card settings (Spark)",
      relativePath: "flux2-klein-base-4b-card.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_CARD_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein text-to-image Visual Workflow, base 4B subgraph at the FLUX.2-klein-base-4B model card's settings: 50 steps, CFG 4, empty negative, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B edit, one image, card settings (Spark)",
      relativePath: "flux2-klein-base-4b-card-edit.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_CARD_EDIT_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_CARD_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, base 4B subgraph with one ReferenceLatent image at the model card's settings: 50 steps, CFG 4, the reference scaled to one megapixel with lanczos, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B edit, two images, card settings (Spark)",
      relativePath: "flux2-klein-base-4b-card-edit-two-reference.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_CARD_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, base 4B subgraph with two chained ReferenceLatent images at the model card's settings: 50 steps, CFG 4, each reference scaled to one megapixel with lanczos, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_ID,
      displayName: "FLUX.2 klein base 4B edit, three images, card settings (Spark)",
      relativePath: "flux2-klein-base-4b-card-edit-three-reference.json",
      expectedRawSha256: FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_SLOTS,
      declaredArtifacts: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_ARTIFACTS,
      modelManifest: FLUX2_KLEIN_BASE_4B_CARD_EDIT_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official FLUX.2 klein image-edit Visual Workflow, base 4B subgraph with three chained ReferenceLatent images at the model card's settings: 50 steps, CFG 4, each reference scaled to one megapixel with lanczos, empty negative, klein's own VAE; output raster bound, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: FLUX2_KLEIN_EDIT_UPSTREAM_URL,
        upstreamRevision: FLUX2_KLEIN_EDIT_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    freezeEntry({
      id: Z_IMAGE_BASE_PACKAGE_ID,
      displayName: "Z-Image Base (Spark)",
      relativePath: "z-image-base.json",
      expectedRawSha256: Z_IMAGE_BASE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: Z_IMAGE_BASE_DECLARED_SLOTS,
      declaredArtifacts: Z_IMAGE_BASE_DECLARED_ARTIFACTS,
      modelManifest: Z_IMAGE_BASE_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official Z-Image Base text-to-image Visual Workflow: 25 steps, CFG 4, res_multistep, empty negative, core nodes only; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: Z_IMAGE_BASE_UPSTREAM_URL,
        upstreamRevision: Z_IMAGE_BASE_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    /* THE CREATIVE LAB CINEMAGRAPH (2026-09-14): ltx25-i2v with the Cinemagraph LoRA, DGX Spark only. */
    freezeEntry({
      id: LTX25_I2V_CINEMAGRAPH_PACKAGE_ID,
      displayName: "LTX 2.5 I2V Cinemagraph (Spark)",
      relativePath: "ltx25-i2v-cinemagraph.json",
      expectedRawSha256: LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_CINEMAGRAPH_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_CINEMAGRAPH_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork: ltx25-i2v (the official LTX-2.5 T2V/I2V single-stage distilled workflow the Cinemagraph model card names) with one LoraLoaderModelOnly for the Cinemagraph LoRA at strength 1.0; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: null,
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    /*
     * SLOW MOTION CONTROL (2026-09-21): ltx25-i2v-two-stage with Lightricks'
     * Slow Motion Control LoRA and a SPEED knob, DGX Spark only.
     *
     * The first QUANTITATIVE motion control this stack has had. Everything else
     * this repo measured says the model obeys a category and ignores an amount:
     * a camera move's direction lands and its magnitude does not (8r, 8v), a
     * multishot's order lands and its timing does not (8bi). A speed VALUE is
     * the amount, given as a number instead of as prose.
     *
     * The graph derives `fps / speed` and feeds it to LTXVConditioning ALONE.
     * CreateVideo, the audio latent and the frame-count expression stay on the
     * real fps, which is what keeps the take its stated length at normal
     * playback while the model renders it as though shot at a higher rate.
     *
     * `sovereign` here attests WIRING, not craft: these exact bytes, slots that
     * resolve, a model manifest carrying the LoRA's real length and sha. The
     * catalog downgrades it to `quarantined` by itself the moment the hash stops
     * matching. The human verdict is NOT encoded here and never has been — it
     * lives in the Run's receipt, exactly as FEATURE_MATRIX records for the
     * two-stage lane, whose Human Review still reads "not run".
     *
     * It was first registered `unverified` on the reasoning that no render had
     * judged it. That was the wrong axis, and it was self-defeating: `unverified`
     * makes the package unroutable, so the qualification render that would judge
     * it could never be pinned. No visual claim is made for this lane yet.
     */
    freezeEntry({
      id: LTX25_I2V_SPEED_PACKAGE_ID,
      displayName: "LTX 2.5 I2V Slow Motion Control (Spark)",
      relativePath: "ltx25-i2v-speed.json",
      expectedRawSha256: LTX25_I2V_SPEED_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_SPEED_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_SPEED_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_SPEED_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork: ltx25-i2v-two-stage with one LoraLoaderModelOnly for the Slow Motion Control LoRA at strength 1.0 on BOTH guiders, plus a speed PrimitiveFloat and a ComfyMathExpression deriving the model's motion rate; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: null,
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    /*
     * THE SHOT LANE WITH A TRAINED ADAPTER (2026-11-20, #181 Phase 9, lib/comfy/ltx25-i2v-two-stage-adapter-package.ts):
     * the shot package ltx25-i2v-two-stage plus the Lab forks' one splice, node 2201 on both guiders, DGX Spark only.
     * Its declared adapter slot composes each Run's manifest from these base rows plus the registered adapter the Run
     * binds. `sovereign` attests WIRING (pinned bytes, resolvable slots, a manifest matching the graph), as for every
     * lane here; no adapter has rendered through it yet, and the human verdict lives in the Run's receipt.
     */
    freezeEntry({
      id: LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID,
      displayName: "LTX 2.5 I2V two-stage with a trained adapter (Spark)",
      relativePath: "ltx25-i2v-two-stage-adapter.json",
      expectedRawSha256: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_SLOTS,
      declaredArtifacts: LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_ARTIFACTS,
      modelManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST,
      adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of ltx25-i2v-two-stage for a shot's trained adapter, derived by scripts/derive-lab-adapter-templates.mjs: one LoraLoaderModelOnly (node 2201) between UNETLoader 1002 and both CFGGuiders 1022 and 1110 (the Lab adapter forks' and the slow-motion lane's splice), its lora_name bound per Run to a registered adapter (cockpit/<sha256>.safetensors, composed into that Run's model manifest) and its strength a Declared Slot; every other node, literal and slot is the parent's",
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    }),
    /* THE CREATIVE LAB IC-LORAS (2026-09-14): one API graph per effect, DGX Spark only. */
    ...LTX25_IC_LORA_PACKAGES.map((effect) => freezeEntry({
      id: effect.packageId,
      displayName: effect.displayName,
      relativePath: effect.relativePath,
      expectedRawSha256: effect.sourceSha256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_IC_LORA_DECLARED_SLOTS,
      declaredArtifacts: LTX25_IC_LORA_DECLARED_ARTIFACTS,
      modelManifest: effect.modelManifest,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of the official LTX-2.5 V2V IC-LoRA single-stage distilled Visual Workflow with its own settings (shorter side resized, source audio frozen, 8 fixed sigmas, CFG 1, guides cropped); start image and prompt enhancer off as in the official graph; no Visual/API equivalence claim",
        verification: "repository-pinned",
        upstreamUrl: LTX25_IC_LORA_UPSTREAM_URL,
        upstreamRevision: LTX25_IC_LORA_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    })),
    /*
     * THE SPARK MASTER-ENCODE REVISIONS (2026-09-26): each clip lane and each
     * Creative Lab effect once more, with SaveVideo re-encoding H.264 at CRF 12
     * instead of leaving x264 at its CRF-23 default. DGX Spark only. `sovereign`
     * attests the same wiring as the parent it copies — pinned bytes, the
     * parent's slots, the parent's manifest — and nothing about craft; the
     * probe that compares the two encodes is recorded in docs/RIG_DGX_SPARK.md.
     */
    ...LTX25_MASTER_ENCODE_REVISIONS.map((revision) => freezeEntry({
      id: revision.packageId,
      displayName: revision.displayName,
      relativePath: revision.relativePath,
      expectedRawSha256: revision.sourceSha256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: revision.declaredSlots,
      declaredArtifacts: revision.declaredArtifacts,
      modelManifest: revision.modelManifest,
      /* The trained-adapter lane's revision keeps its parent's declared adapter slot (2026-11-20). */
      ...(revision.adapterSlots ? { adapterSlots: revision.adapterSlots } : {}),
      sourceProvenance: {
        label:
          `Repository-pinned API Fork of ${revision.parentPackageId} with one change: SaveVideo codec h264, encoding re-encode, crf ${LTX25_MASTER_ENCODE_CRF} in place of codec auto (x264's CRF 23 default). CreateVideo stays 8-bit, so the clip stays H.264 High 4:2:0; every other node, literal and slot is the parent's`,
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    })),
    ...LTX25_IC_LORA_MASTER_ENCODE_PACKAGES.map((effect) => freezeEntry({
      id: effect.packageId,
      displayName: effect.displayName,
      relativePath: effect.relativePath,
      expectedRawSha256: effect.sourceSha256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_IC_LORA_DECLARED_SLOTS,
      declaredArtifacts: LTX25_IC_LORA_DECLARED_ARTIFACTS,
      modelManifest: effect.modelManifest,
      sourceProvenance: {
        label:
          `Repository-pinned API Fork of ltx25-ic-lora-${effect.effectId} with one change: SaveVideo codec h264, encoding re-encode, crf ${LTX25_MASTER_ENCODE_CRF} in place of codec auto (x264's CRF 23 default); every other node, literal and slot is the effect's own`,
        verification: "repository-pinned",
        upstreamUrl: LTX25_IC_LORA_UPSTREAM_URL,
        upstreamRevision: LTX25_IC_LORA_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    })),
    /*
     * THE R&D LAB'S LTX FAMILY (2026-09-26). `sovereign` attests wiring only:
     * pinned bytes, declared slots, a byte-pinned model manifest (the parent's
     * for the distilled forks; the dev packages carry the dev transformer and
     * the distilled LoRA). The Lab's mode registry is the only thing that
     * offers these; they are in no shot resolver or shot-lane registry, and
     * the DGX Spark is their only host. The dev (guided) pair is built and
     * UNMEASURED: no Run has rendered.
     *
     * The Counterfactual Prism's three (2026-09-27, lib/comfy/
     * ltx25-lab-prism-packages.ts) ride the same mapping: the Lab fork and the
     * a2v lane with cockpit-taps' observers in place of their guiders, and the
     * break-test twin. `sovereign` here still attests wiring only; whether a
     * tapped take decodes to its twin's pixels is the parity gate's to say.
     */
    /*
     * The adapter-capable forks (2026-09-28, #181 Phase 3, lib/comfy/
     * ltx25-lab-adapter-packages.ts) ride the same mapping and add their one
     * declared adapter slot: compile composes each Run's manifest from the
     * catalog's rows plus the registered adapter the Run binds. `sovereign`
     * still attests wiring only; no adapter has rendered through them yet.
     *
     * The multi-shot packages (2026-12-09, lib/comfy/ltx25-lab-multishot-packages.ts)
     * ride it too: the bridge with 2-4 stills written in place at their shots'
     * start frames, Lab-only and DGX Spark only; `sovereign` attests wiring,
     * nothing has rendered through them yet.
     *
     * Switched-on research packages (lib/research/lab-extensions.ts, 2026-12-11) ride it last: empty unless
     * their research switch is on, and the public tree's seam is always empty.
     */
    ...[...LTX25_LAB_PACKAGES, ...LTX25_LAB_MULTISHOT_PACKAGES, ...LTX25_LAB_PRISM_PACKAGES, ...LTX25_LAB_ADAPTER_PACKAGES, ...LTX25_LAB_ATTENTION_PACKAGES, ...LTX25_LAB_ATTENTION_V2_PACKAGES, ...LTX25_LAB_ATTENTION_V3_PACKAGES, ...LTX25_LAB_ATTENTION_V4_PACKAGES, ...LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES, ...RESEARCH_LAB_PACKAGES].map((entry) => freezeEntry({
      id: entry.packageId,
      displayName: entry.displayName,
      relativePath: entry.relativePath,
      expectedRawSha256: entry.sourceSha256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: entry.declaredSlots,
      declaredArtifacts: entry.declaredArtifacts,
      modelManifest: entry.modelManifest,
      ...(entry.adapterSlots ? { adapterSlots: entry.adapterSlots } : {}),
      sourceProvenance: {
        /* Each entry's own label (lib/comfy/ltx25-lab-packages.ts): the four distilled forks' as they were, the dev pair's naming the vendor dev graph. */
        label: entry.provenanceLabel,
        verification: "repository-pinned",
        upstreamUrl: "https://huggingface.co/Lightricks/LTX-2.5",
        upstreamRevision: null,
      },
      publicationTarget: null,
    })),
    /*
     * THE R&D LAB'S x2 UPSCALER (2026-09-26): the pixel upscaler's CRF-12
     * revision with a 10-bit CreateVideo, for the Upscale tool's windows. A
     * LAB-ONLY package, DGX Spark only: the Lab's mode registry offers it, and
     * nothing in the shot resolver or the shot-lane registries names it.
     * `sovereign` attests wiring, as everywhere here; the 10-bit save and the
     * window ceiling are unmeasured on the Spark.
     */
    freezeEntry({
      id: LTX25_LAB_PIXEL_UPSCALER_X2_PACKAGE_ID,
      displayName: "R&D Lab x2 upscaler, 10-bit windows (Spark)",
      relativePath: "ltx25-lab-pixel-upscaler-x2.json",
      expectedRawSha256: LTX25_LAB_PIXEL_UPSCALER_X2_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_LAB_PIXEL_UPSCALER_X2_DECLARED_SLOTS,
      declaredArtifacts: LTX25_LAB_PIXEL_UPSCALER_X2_DECLARED_ARTIFACTS,
      modelManifest: LTX25_LAB_PIXEL_UPSCALER_X2_MODEL_MANIFEST,
      sourceProvenance: {
        label:
          "Repository-pinned API Fork of ltx25-ic-lora-pixel-upscaler-x2-crf12 with one change: CreateVideo bit_depth 10 in place of 8, so the CRF-12 H.264 re-encode writes yuv420p10le; every other node, literal, slot and weight is the pixel upscaler's own (the filename prefix default reads video/lab/)",
        verification: "repository-pinned",
        upstreamUrl: LTX25_IC_LORA_UPSTREAM_URL,
        upstreamRevision: LTX25_IC_LORA_UPSTREAM_REVISION,
      },
      publicationTarget: null,
    }),
    /*
     * RETAKE A STRETCH (2026-11-20, lib/comfy/ltx25-lab-retake-package.ts):
     * Lightricks' RetakePipeline built from installed nodes, one distilled pass
     * at the clip's own size with one stretch masked. A LAB-ONLY package, DGX
     * Spark only: the Lab's `retake` mode offers it, and nothing in the shot
     * resolver or the shot-lane registries names it. `sovereign` attests
     * wiring, as everywhere here; nothing has rendered through it yet.
     */
    freezeEntry({
      id: LTX25_LAB_RETAKE_PACKAGE_ID,
      displayName: "R&D Lab · LTX 2.5 retake a stretch, INT8 distilled (Spark)",
      relativePath: "ltx25-lab-retake.json",
      expectedRawSha256: LTX25_LAB_RETAKE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_LAB_RETAKE_DECLARED_SLOTS,
      declaredArtifacts: LTX25_LAB_RETAKE_DECLARED_ARTIFACTS,
      modelManifest: LTX25_LAB_RETAKE_MODEL_MANIFEST,
      sourceProvenance: {
        label: LTX25_LAB_RETAKE_PROVENANCE_LABEL,
        verification: "repository-pinned",
        upstreamUrl: LTX25_LAB_RETAKE_REFERENCE_URL,
        upstreamRevision: "daa6b16fc7f0f1628f2c9e36a303e3312b333cc6",
      },
      publicationTarget: null,
    }),
    /*
     * EXTEND A CLIP (2026-11-20, lib/comfy/ltx25-lab-extend-package.ts):
     * Lightricks' long-video carry built from installed nodes, the clip's last
     * seconds held and new ones generated in one distilled pass at the clip's
     * own size, then joined after the clip. A LAB-ONLY package, DGX Spark
     * only: the Lab's `extend` mode offers it, and nothing in the shot
     * resolver or the shot-lane registries names it. `sovereign` attests
     * wiring, as everywhere here; nothing has rendered through it yet.
     */
    freezeEntry({
      id: LTX25_LAB_EXTEND_PACKAGE_ID,
      displayName: "R&D Lab · LTX 2.5 extend a clip, INT8 distilled (Spark)",
      relativePath: "ltx25-lab-extend.json",
      expectedRawSha256: LTX25_LAB_EXTEND_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_LAB_EXTEND_DECLARED_SLOTS,
      declaredArtifacts: LTX25_LAB_EXTEND_DECLARED_ARTIFACTS,
      modelManifest: LTX25_LAB_EXTEND_MODEL_MANIFEST,
      sourceProvenance: {
        label: LTX25_LAB_EXTEND_PROVENANCE_LABEL,
        verification: "repository-pinned",
        upstreamUrl: LTX25_LAB_EXTEND_REFERENCE_URL,
        upstreamRevision: "daa6b16fc7f0f1628f2c9e36a303e3312b333cc6",
      },
      publicationTarget: null,
    }),
    /*
     * MAKE A SHOT'S TAKE LONGER (2026-12-06, lib/comfy/ltx25-extend-package.ts): the Lab's measured Extend graph, its
     * SaveVideo default prefix the only change, offered on a shot's clip as a candidate beside the shot (the clip
     * effects' ledger shape, lib/projects/shot-extend-take-contract.ts). DGX Spark only by host scope; not a still-to-clip
     * shot lane, so in none of the shot-lane registries.
     */
    freezeEntry({
      id: LTX25_EXTEND_PACKAGE_ID,
      displayName: "LTX 2.5 make a shot's take longer, INT8 distilled (Spark)",
      relativePath: "ltx25-extend.json",
      expectedRawSha256: LTX25_EXTEND_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_EXTEND_DECLARED_SLOTS,
      declaredArtifacts: LTX25_EXTEND_DECLARED_ARTIFACTS,
      modelManifest: LTX25_EXTEND_MODEL_MANIFEST,
      sourceProvenance: {
        label: LTX25_EXTEND_PROVENANCE_LABEL,
        verification: "repository-pinned",
        upstreamUrl: LTX25_EXTEND_REFERENCE_URL,
        upstreamRevision: "daa6b16fc7f0f1628f2c9e36a303e3312b333cc6",
      },
      publicationTarget: null,
    }),
    /*
     * RETAKE A STRETCH OF A SHOT'S TAKE (2026-12-08, lib/comfy/ltx25-retake-package.ts): the Lab's measured Retake
     * graph, its SaveVideo default prefix the only change, offered on a shot's clip as a candidate beside the shot (the
     * longer take's ledger shape, lib/projects/shot-retake-take-contract.ts), pictures only. DGX Spark only by host
     * scope; not a still-to-clip shot lane, so in none of the shot-lane registries.
     */
    freezeEntry({
      id: LTX25_RETAKE_PACKAGE_ID,
      displayName: "LTX 2.5 retake a stretch of a shot's take, pictures only, INT8 distilled (Spark)",
      relativePath: "ltx25-retake.json",
      expectedRawSha256: LTX25_RETAKE_SOURCE_SHA256,
      provenanceClass: "fork",
      format: "api",
      operationalStatus: "sovereign",
      artifactRole: "execution",
      declaredSlots: LTX25_RETAKE_DECLARED_SLOTS,
      declaredArtifacts: LTX25_RETAKE_DECLARED_ARTIFACTS,
      modelManifest: LTX25_RETAKE_MODEL_MANIFEST,
      sourceProvenance: {
        label: LTX25_RETAKE_PROVENANCE_LABEL,
        verification: "repository-pinned",
        upstreamUrl: LTX25_RETAKE_REFERENCE_URL,
        upstreamRevision: "daa6b16fc7f0f1628f2c9e36a303e3312b333cc6",
      },
      publicationTarget: null,
    }),
    /*
     * RESEARCH VIEW GENERATORS (issue #18, owner 2026-12-11): present only while their research switch is on at load
     * (lib/research/lab-extensions.ts; the public seam is always empty). Graphs under templates/research/; Lab-only,
     * research mode only, never a shot lane.
     */
    ...RESEARCH_CATALOG_ENTRIES.map((entry) => freezeEntry(entry)),
  ]);
