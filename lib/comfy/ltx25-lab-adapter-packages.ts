import type {
  WorkflowAdapterSlot,
  WorkflowDeclaredSlot,
} from "./workflow-catalog-types";
import { LTX25_I2V_TWO_STAGE_MODEL_MANIFEST } from "./ltx25-i2v-two-stage-package";
import { LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST } from "./ltx25-i2v-two-stage-bf16-package";
import { LTX25_A2V_DECLARED_ARTIFACTS, LTX25_A2V_DECLARED_SLOTS, LTX25_A2V_MODEL_MANIFEST, LTX25_A2V_PACKAGE_ID } from "./ltx25-a2v-package";
import {
  LTX25_LAB_DEV_MODEL_MANIFEST,
  LTX25_LAB_DEV_T2V_DECLARED_ARTIFACTS,
  LTX25_LAB_DEV_T2V_DECLARED_SLOTS,
  LTX25_LAB_DEV_T2V_PACKAGE_ID,
  LTX25_LAB_I2V_BF16_PACKAGE_ID,
  LTX25_LAB_I2V_DECLARED_ARTIFACTS,
  LTX25_LAB_I2V_DECLARED_SLOTS,
  LTX25_LAB_I2V_PACKAGE_ID,
  LTX25_LAB_T2V_BF16_PACKAGE_ID,
  LTX25_LAB_T2V_DECLARED_ARTIFACTS,
  LTX25_LAB_T2V_DECLARED_SLOTS,
  LTX25_LAB_T2V_PACKAGE_ID,
  type Ltx25LabPackage,
} from "./ltx25-lab-packages";

/**
 * THE ADAPTER-CAPABLE LAB FORKS (2026-09-28, #181 Phase 3).
 *
 * The owner, 2026-09-27: "we need to bring back the lora trainer ... zero and
 * bandwidth and the wisp of them". A trained adapter (a LoRA the cockpit
 * registered, lib/adapters/) reaches a render through ONE fork per Lab base
 * lane, never a package per weight:
 *
 *   ltx25-lab-i2v-two-stage-adapter        ltx25-lab-i2v-two-stage + one adapter
 *   ltx25-lab-i2v-two-stage-bf16-adapter   its BF16 twin
 *   ltx25-lab-t2v-two-stage-adapter        ltx25-lab-t2v-two-stage + one adapter
 *   ltx25-lab-t2v-two-stage-bf16-adapter   its BF16 twin
 *
 * Each is its parent with one `LoraLoaderModelOnly` (node 2201) between the
 * transformer (UNETLoader 1002) and BOTH guiders (CFGGuider 1022 and 1110):
 * the slow-motion lane's proven splice (lib/comfy/ltx25-i2v-speed-package.ts,
 * the same node id) and the vendor's LoRA instruction. Derived by
 * `scripts/derive-lab-adapter-templates.mjs`, never hand-edited;
 * tests/lab-adapter-graph-parity.test.mjs holds each fork's difference from
 * its parent to exactly that splice.
 *
 * AND ONE ON THE DEV TRANSFORMER (2026-11-13), because an adapter is judged
 * on the model it was trained on. Both trainers here train on the dev
 * transformer (ltx-trainer on the dev BF16, ai-toolkit on the dev INT8), and
 * the Judge's takes of Bandwidth's two adapters on the distilled forks drew a
 * man in her clothes at both market seeds while the trainer's own dev
 * previews of the same words drew a woman. The vendor's trainer docs: "Match
 * the training base checkpoint ... a pipeline name alone does not make an
 * adapter compatible with a different base model".
 *
 *   ltx25-lab-dev-t2v-two-stage-adapter    ltx25-lab-dev-t2v-two-stage + one adapter
 *
 * The same node 2201 on UNETLoader 1002, which there feeds STG 1115 (stage 1,
 * into LTXVDualCFGGuider 1022) and the distilled LoRA 1114 (stage 2, into
 * CFGGuider 1110): the adapter is in both stages and the distilled LoRA adds
 * to it in stage 2, as the vendor's TI2VidTwoStagesPipeline loads them.
 *
 * AND ONE ON THE AUDIO-TO-VIDEO LANE (2026-11-23, lip-sync U5), so a supplied
 * line can be spoken by a character with a trained adapter, the owner's
 * "existing character LoRA identity where supported":
 *
 *   ltx25-lab-a2v-adapter                  ltx25-a2v + one adapter
 *
 * Its parent is the production a2v package (there is no plain Lab fork of
 * a2v), whose transformer feeds exactly CFGGuider 1022 and 1110, so the splice
 * is the i2v forks' own; the song stays frozen through both stages as on its
 * parent. Its trigger must be in the words like every adapter fork's. Built,
 * not rendered: whether an adapter changes how a mouth follows a line is
 * unmeasured.
 *
 * The BF16 twins exist because the precision ladder arm is free
 * (`LAB_PRECISION_TWINS`, lib/lab/lab-ladder-plan.ts): the same adapter at
 * the same strength on INT8 and on BF16 is one knob apart, which is how T0c
 * measures the INT8 requantization floor against its BF16 control.
 *
 * TWO NEW DECLARED SLOTS, and one declared ADAPTER SLOT tying them together
 * (`LTX25_LAB_ADAPTER_SLOTS`): `adapter` binds 2201's `lora_name` to a
 * registered adapter's content-addressed name (`cockpit/<sha256>.safetensors`)
 * and `adapterStrength` binds its `strength_model`. Compile resolves the
 * bound name in the adapter registry and appends that adapter's row to the
 * Run's model manifest (lib/comfy/workflow-adapter-overlay.ts); the template's
 * own name (`cockpit/unbound.safetensors`) is no adapter's, so a fork never
 * compiles without one.
 *
 * NOT A SHOT LANE, like every Lab package: none of these ids is in
 * `LTX_PACKAGE_IDS`, the shot resolver, `CANDIDATE_RECIPES` or
 * `ACCEPTED_LTX_PACKAGE_IDS` (tests/lab-package-not-shot-selectable.test.mjs).
 * Phase 9 (2026-11-20) gave shots their OWN fork of the shot package, with the
 * same splice and slot ids (`ltx25-i2v-two-stage-adapter`,
 * lib/comfy/ltx25-i2v-two-stage-adapter-package.ts); these Lab forks are
 * unchanged by it and stay Lab-only.
 * The three registries a Lab package needs are the catalog (`sovereign`,
 * lib/comfy/workflow-catalog-manifest.ts), the Lab's mode registry
 * (lib/lab/lab-modes.ts) and the host scope (workflow-hosts.json, DGX Spark
 * only).
 *
 * All hashes were produced by `scripts/hash-workflow-package.mjs` and must never
 * be hand-edited:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-lab-i2v-two-stage-adapter
 */

export const LTX25_LAB_I2V_ADAPTER_PACKAGE_ID = "ltx25-lab-i2v-two-stage-adapter" as const;
export const LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID = "ltx25-lab-i2v-two-stage-bf16-adapter" as const;
export const LTX25_LAB_T2V_ADAPTER_PACKAGE_ID = "ltx25-lab-t2v-two-stage-adapter" as const;
export const LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID = "ltx25-lab-t2v-two-stage-bf16-adapter" as const;
export const LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID = "ltx25-lab-dev-t2v-two-stage-adapter" as const;
export const LTX25_LAB_A2V_ADAPTER_PACKAGE_ID = "ltx25-lab-a2v-adapter" as const;

export const LTX25_LAB_I2V_ADAPTER_SOURCE_SHA256 =
  "4c59210117cacf4b0057190b4a72576e9e297f12076f9a9763dd73368b0db4b9";
export const LTX25_LAB_I2V_ADAPTER_SOURCE_GRAPH_SHA256 =
  "f46254fa3b5cef4ff122c16c47a2576947b09a239f721d72d99f5583e505d4a9";
export const LTX25_LAB_I2V_BF16_ADAPTER_SOURCE_SHA256 =
  "29686e46c84dea854df2a1f54b796651300deabf37908f78f656088d05781d9f";
export const LTX25_LAB_I2V_BF16_ADAPTER_SOURCE_GRAPH_SHA256 =
  "8d5fc0fe3ee7f752851f76075616259fe909483edf36036b1ed1afa00a5214c0";
export const LTX25_LAB_T2V_ADAPTER_SOURCE_SHA256 =
  "c2e0d637ac161c6369667089afa522f3c2f588b659f6ca03d30402655428b510";
export const LTX25_LAB_T2V_ADAPTER_SOURCE_GRAPH_SHA256 =
  "fdc6e43bf0e4357a46858d0682f800a2270da87b510136d96bca398e59a8560e";
export const LTX25_LAB_T2V_BF16_ADAPTER_SOURCE_SHA256 =
  "bd63d90c6d91ada052898fd55e10028b39e6d155b5f47c1dc81111582c199c49";
export const LTX25_LAB_T2V_BF16_ADAPTER_SOURCE_GRAPH_SHA256 =
  "4756e9c53a4caaeee61af5e50cd475bbff913524ede79d787782fdd8a9ced7ef";
export const LTX25_LAB_DEV_T2V_ADAPTER_SOURCE_SHA256 =
  "41aba3fb9005daa44f7eba32af97e36066ea971840732171c251518df18c35ea";
export const LTX25_LAB_DEV_T2V_ADAPTER_SOURCE_GRAPH_SHA256 =
  "228257aa07d7268eeb0ce5e2aaac3451fced2e9693c3b99ef3925bdf257c9cc6";
export const LTX25_LAB_A2V_ADAPTER_SOURCE_SHA256 =
  "834929ffcde83b3ea94d313e5a59c3c15b55f360f0ce08af398a117486ca4bdb";
export const LTX25_LAB_A2V_ADAPTER_SOURCE_GRAPH_SHA256 =
  "7f66016901184671008ca05c2c66e52b87e64df356655dce570665a7b396cbac";

/** Where the adapter loads: the loader node, its two slots, the manifest role its row carries. */
export const LTX25_LAB_ADAPTER_NODE_ID = "2201" as const;
export const LTX25_LAB_ADAPTER_SLOT_ID = "adapter" as const;
export const LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID = "adapterStrength" as const;
export const LTX25_LAB_ADAPTER_ROLE = "subject-adapter" as const;
/** The adapter registry family these forks load (lib/adapters/adapter-registry.ts). */
export const LTX25_LAB_ADAPTER_ENGINE_FAMILY = "ltx25-22b" as const;

const ADAPTER_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: LTX25_LAB_ADAPTER_SLOT_ID,
  label: "Adapter (who's in it)",
  path: Object.freeze([LTX25_LAB_ADAPTER_NODE_ID, "inputs", "lora_name"]),
  valueKind: "text" as const,
  description: "LoraLoaderModelOnly#2201's lora_name, between UNETLoader 1002 and both guiders (1022, 1110): a registered adapter's content-addressed name, cockpit/<sha256>.safetensors. Compile resolves it in the adapter registry and appends its bytes' row to this Run's model manifest; the template's own cockpit/unbound.safetensors is no adapter's, so nothing compiles without one. The adapter's trigger is never added to the words: a Run whose words lack it is refused.",
});

const ADAPTER_STRENGTH_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID,
  label: "Adapter strength",
  path: Object.freeze([LTX25_LAB_ADAPTER_NODE_ID, "inputs", "strength_model"]),
  valueKind: "number" as const,
  description: "LoraLoaderModelOnly#2201's strength_model, both stages. At 0 ComfyUI returns the model untouched before opening the file (nodes.py:735-737, v0.34.0), so strength 0 is a passthrough, not a proof the adapter loads. On the INT8 transformer any other strength patches by dequantize, add and requantize (comfy/ops.py), so even a zero adapter can move the take; that floor is unmeasured (T0c).",
});

/** The one adapter each fork declares. */
export const LTX25_LAB_ADAPTER_SLOTS: readonly WorkflowAdapterSlot[] = Object.freeze([
  Object.freeze({
    role: LTX25_LAB_ADAPTER_ROLE,
    nodeId: LTX25_LAB_ADAPTER_NODE_ID,
    classType: "LoraLoaderModelOnly" as const,
    input: "lora_name" as const,
    locatorSlotId: LTX25_LAB_ADAPTER_SLOT_ID,
    strengthSlotId: LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID,
    engineFamily: LTX25_LAB_ADAPTER_ENGINE_FAMILY,
  }),
]);

const withAdapter = (slots: readonly WorkflowDeclaredSlot[]): readonly WorkflowDeclaredSlot[] =>
  Object.freeze([...slots, ADAPTER_SLOT, ADAPTER_STRENGTH_SLOT]);

export const LTX25_LAB_I2V_ADAPTER_DECLARED_SLOTS = withAdapter(LTX25_LAB_I2V_DECLARED_SLOTS);
export const LTX25_LAB_T2V_ADAPTER_DECLARED_SLOTS = withAdapter(LTX25_LAB_T2V_DECLARED_SLOTS);
/** The a2v lane's fourteen slots (the song and where it starts among them), then the two adapter slots. */
export const LTX25_LAB_A2V_ADAPTER_DECLARED_SLOTS = withAdapter(LTX25_A2V_DECLARED_SLOTS);

/** On the dev fork the same node sits between UNETLoader 1002 and what it feeds there: STG 1115 and the distilled LoRA 1114. */
const DEV_ADAPTER_SLOT: WorkflowDeclaredSlot = Object.freeze({
  ...ADAPTER_SLOT,
  description: "LoraLoaderModelOnly#2201's lora_name, between UNETLoader 1002 (the dev transformer) and both stages: STG 1115 into LTXVDualCFGGuider 1022 (stage 1) and the distilled LoRA 1114 into CFGGuider 1110 (stage 2), as the vendor's TI2VidTwoStagesPipeline loads an artist's LoRA. A registered adapter's content-addressed name, cockpit/<sha256>.safetensors; compile resolves it in the adapter registry and appends its bytes' row to this Run's model manifest; the template's own cockpit/unbound.safetensors is no adapter's, so nothing compiles without one. The adapter's trigger is never added to the words: a Run whose words lack it is refused.",
});
const DEV_ADAPTER_STRENGTH_SLOT: WorkflowDeclaredSlot = Object.freeze({
  ...ADAPTER_STRENGTH_SLOT,
  description: "LoraLoaderModelOnly#2201's strength_model, both stages; in stage 2 the distilled LoRA 1114 is added on top of it. At 0 ComfyUI returns the model untouched before opening the file, so strength 0 is a passthrough (the dev package itself), not a proof the adapter loads.",
});
export const LTX25_LAB_DEV_T2V_ADAPTER_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_LAB_DEV_T2V_DECLARED_SLOTS, DEV_ADAPTER_SLOT, DEV_ADAPTER_STRENGTH_SLOT,
]);

export interface Ltx25LabAdapterPackage extends Ltx25LabPackage {
  readonly adapterSlots: readonly WorkflowAdapterSlot[];
}

const ADAPTER_LABEL = (parentPackageId: string): string =>
  `Repository-pinned API Fork of ${parentPackageId} for the R&D Lab's adapters, derived by scripts/derive-lab-adapter-templates.mjs: one LoraLoaderModelOnly (node 2201) between UNETLoader 1002 and both CFGGuiders 1022 and 1110 (the slow-motion lane's splice), its lora_name bound per Run to a registered adapter (cockpit/<sha256>.safetensors, composed into that Run's model manifest) and its strength a Declared Slot; every other node, literal and slot is the parent's`;

export const LTX25_LAB_ADAPTER_PACKAGES: readonly Ltx25LabAdapterPackage[] = Object.freeze([
  Object.freeze({
    packageId: LTX25_LAB_I2V_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_LAB_I2V_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 image to video, two-stage INT8, with an adapter (Spark)",
    relativePath: `${LTX25_LAB_I2V_ADAPTER_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_I2V_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_I2V_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_I2V_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_I2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: ADAPTER_LABEL(LTX25_LAB_I2V_PACKAGE_ID),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_LAB_I2V_BF16_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 image to video, two-stage BF16, with an adapter (Spark)",
    relativePath: `${LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_I2V_BF16_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_I2V_BF16_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_I2V_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_I2V_DECLARED_ARTIFACTS,
    precision: "bf16" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: ADAPTER_LABEL(LTX25_LAB_I2V_BF16_PACKAGE_ID),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 text to video, two-stage INT8, with an adapter (Spark)",
    relativePath: `${LTX25_LAB_T2V_ADAPTER_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_T2V_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_T2V_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_T2V_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_T2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: ADAPTER_LABEL(LTX25_LAB_T2V_PACKAGE_ID),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_BF16_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 text to video, two-stage BF16, with an adapter (Spark)",
    relativePath: `${LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_T2V_BF16_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_T2V_BF16_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_T2V_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_T2V_DECLARED_ARTIFACTS,
    precision: "bf16" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: ADAPTER_LABEL(LTX25_LAB_T2V_BF16_PACKAGE_ID),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_LAB_DEV_T2V_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 text to video, dev (guided) two-stage INT8, with an adapter (Spark)",
    relativePath: `${LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_DEV_T2V_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_DEV_T2V_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_LAB_DEV_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_DEV_T2V_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_DEV_T2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: true,
    transformer: "dev" as const,
    provenanceLabel: `Repository-pinned API Fork of ${LTX25_LAB_DEV_T2V_PACKAGE_ID} for the R&D Lab's adapters, derived by scripts/derive-lab-adapter-templates.mjs: one LoraLoaderModelOnly (node 2201) on UNETLoader 1002 (the dev transformer), feeding STG 1115 (stage 1, LTXVDualCFGGuider 1022) and the distilled LoRA 1114 (stage 2, CFGGuider 1110), as the vendor's TI2VidTwoStagesPipeline loads an artist's LoRA; its lora_name bound per Run to a registered adapter (cockpit/<sha256>.safetensors, composed into that Run's model manifest) and its strength a Declared Slot; every other node, literal and slot is the parent's`,
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_A2V_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_A2V_PACKAGE_ID,
    displayName: "R&D Lab · LTX 2.5 audio to video, two-stage INT8, with an adapter (Spark)",
    relativePath: `${LTX25_LAB_A2V_ADAPTER_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_A2V_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_A2V_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_A2V_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_A2V_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_A2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: ADAPTER_LABEL(LTX25_A2V_PACKAGE_ID),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
]);

export const LTX25_LAB_ADAPTER_PACKAGE_IDS: readonly string[] = Object.freeze(LTX25_LAB_ADAPTER_PACKAGES.map((entry) => entry.packageId));

/**
 * The transformers an adapter of `engineFamily` would run on here: every
 * `ltx-transformer` row of an adapter-capable package that loads that family,
 * once each. The import's key-map check runs against the header of each one
 * present under the models directory.
 */
export function adapterKeyMapBaseLocators(engineFamily: string): readonly { readonly sha256: string; readonly locator: string; readonly byteLength: number }[] {
  const seen = new Map<string, { readonly sha256: string; readonly locator: string; readonly byteLength: number }>();
  for (const entry of LTX25_LAB_ADAPTER_PACKAGES) {
    if (!entry.adapterSlots.some((slot) => slot.engineFamily === engineFamily)) continue;
    for (const artifact of entry.modelManifest.artifacts) {
      if (artifact.role === "ltx-transformer" && !seen.has(artifact.sha256)) {
        seen.set(artifact.sha256, Object.freeze({ sha256: artifact.sha256, locator: artifact.locator, byteLength: artifact.byteLength }));
      }
    }
  }
  return Object.freeze([...seen.values()]);
}
