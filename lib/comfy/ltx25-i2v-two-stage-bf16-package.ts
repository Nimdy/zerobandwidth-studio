import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES,
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";

/**
 * LTX 2.5 two-stage I2V with the official BF16 distilled transformer and
 * Gemma 4 — Spark/DGX only. Same topology as `ltx25-i2v-two-stage`; only the
 * UNET and CLIP filenames change. The 5090 INT8 package bytes stay pinned.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-two-stage-bf16
 */

export const LTX25_I2V_TWO_STAGE_BF16_PACKAGE_ID = "ltx25-i2v-two-stage-bf16" as const;

export const LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256 =
  "0c642f5a240ac3cd2ad6138b03b535dc41b95ab2d634d95359ccae0edd69f615";

export const LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256 =
  "ff70f6b157f571ee66e12c78ff2fc64ce76e802b7385347e04458e680e8e1f35";

export const LTX25_I2V_TWO_STAGE_BF16_MODEL_DEPENDENCIES:
  readonly WorkflowModelDependencyArtifact[] = Object.freeze([
    Object.freeze({
      role: "ltx-transformer" as const,
      locator:
        "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors",
      byteLength: 42_018_190_584,
      sha256: "31eb3cad89b9e54e99dd3baf286f70825ac4f6c660a70d9184d895be76d7bff4",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1002", classType: "UNETLoader", input: "unet_name" }),
      ]),
    }),
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[1],
    Object.freeze({
      role: "text-encoder" as const,
      locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
      byteLength: 26_263_858_182,
      sha256: "ef7243612fdae7a75cb4d5cee9433e81380675fb6c213bd98ae74a9cd16561d1",
      uses: Object.freeze([
        Object.freeze({ nodeId: "1005", classType: "CLIPLoader", input: "clip_name" }),
      ]),
    }),
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[3],
    LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[4],
  ]);

export const LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST_SHA256 =
  "fe3a01e4239f1b4fe3b7549cca301b36f7170b334dc0b47d54909eb362758433";

export const LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  Object.freeze({
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts: LTX25_I2V_TWO_STAGE_BF16_MODEL_DEPENDENCIES,
    manifestSha256: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST_SHA256,
  });

export const LTX25_I2V_TWO_STAGE_BF16_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] =
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS;

export const LTX25_I2V_TWO_STAGE_BF16_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS;

export const LTX25_I2V_TWO_STAGE_BF16_SOURCE_SLOT_VALUES = LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES;
export const LTX25_I2V_TWO_STAGE_BF16_SLOT_PATHS = LTX25_I2V_TWO_STAGE_SLOT_PATHS;
