import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_DECLARED_ARTIFACTS,
  LTX25_I2V_DECLARED_SLOTS,
  LTX25_I2V_MODEL_DEPENDENCIES,
  LTX25_I2V_SLOT_PATHS,
  LTX25_I2V_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-package";

/**
 * LTX 2.5 CINEMAGRAPH (2026-09-14): the Creative Lab I2V LoRA, DGX Spark only.
 *
 * The model card names Lightricks' `LTX-2.5_T2V_I2V_Single_Stage_Distilled`
 * workflow as the ComfyUI route, which is the workflow `ltx25-i2v` is already
 * the API fork of. This graph is `ltx25-i2v` with one node added: a
 * `LoraLoaderModelOnly` (2101) between the transformer (1002) and the guider
 * (1022), loading `ltx-2.5-22b-lora-cinemagraph-0.9` at strength 1.0, the start
 * of the card's 1.0-1.2 sweet spot. Every other node, literal and id is
 * `ltx25-i2v`'s, so the slots, their paths and the backward-substitution
 * literals are that package's own, and the clip lane binds it the same way.
 *
 * What the card asks of the words is the artist's, not the graph's: the
 * trigger `CINEMAGRAPH_MOTION`, a locked-off static camera, and what moves and
 * what stays still. Nothing is appended at queue time; clip admission refuses
 * a Cinemagraph render whose motion words lack the trigger.
 *
 * The LoRA exists only on the DGX Spark, declared in
 * `lib/system/hardware/workflow-hosts.json`.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-cinemagraph
 */

export const LTX25_I2V_CINEMAGRAPH_PACKAGE_ID = "ltx25-i2v-cinemagraph" as const;

/** The trigger the LoRA was trained on; the motion words must carry it. */
export const LTX25_CINEMAGRAPH_TRIGGER = "CINEMAGRAPH_MOTION";

export const LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256 =
  "8957eb6674cc4944d07a7ff3d75d81adb82395136891c0e9d3b9af761be6bc8e";

export const LTX25_I2V_CINEMAGRAPH_SOURCE_GRAPH_SHA256 =
  "5b4165f1038041fab949baca6e434ac42cd4ddca2842352ce4c9f5af6c5971c4";

export const LTX25_I2V_CINEMAGRAPH_MODEL_DEPENDENCIES: readonly WorkflowModelDependencyArtifact[] = Object.freeze([
  LTX25_I2V_MODEL_DEPENDENCIES[0],
  Object.freeze({
    role: "lora" as const,
    locator: "loras/ltx-2.5-22b-lora-cinemagraph-0.9.safetensors",
    byteLength: 201_462_650,
    sha256: "fcd06225e1646080cbb21958a25c9f339ee484519e798bfb00c9b91022cfccfa",
    uses: Object.freeze([Object.freeze({ nodeId: "2101", classType: "LoraLoaderModelOnly", input: "lora_name" })]),
  }),
  LTX25_I2V_MODEL_DEPENDENCIES[1],
  LTX25_I2V_MODEL_DEPENDENCIES[2],
  LTX25_I2V_MODEL_DEPENDENCIES[3],
]);

export const LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST_SHA256 =
  "0b849b49ac822af8691b62a131333d5c2fc402e88e46ab828a31335dcf966bb4";

export const LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST: WorkflowModelDependencyManifest = Object.freeze({
  version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  artifacts: LTX25_I2V_CINEMAGRAPH_MODEL_DEPENDENCIES,
  manifestSha256: LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST_SHA256,
});

export const LTX25_I2V_CINEMAGRAPH_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = LTX25_I2V_DECLARED_SLOTS;
export const LTX25_I2V_CINEMAGRAPH_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = LTX25_I2V_DECLARED_ARTIFACTS;
export const LTX25_I2V_CINEMAGRAPH_SLOT_PATHS = LTX25_I2V_SLOT_PATHS;
export const LTX25_I2V_CINEMAGRAPH_SOURCE_SLOT_VALUES = LTX25_I2V_SOURCE_SLOT_VALUES;
