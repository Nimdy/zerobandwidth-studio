import type {
  WorkflowAdapterSlot,
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";
import {
  LTX25_LAB_ADAPTER_ENGINE_FAMILY,
  LTX25_LAB_ADAPTER_NODE_ID,
  LTX25_LAB_ADAPTER_ROLE,
  LTX25_LAB_ADAPTER_SLOT_ID,
  LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID,
} from "./ltx25-lab-adapter-packages";

/**
 * THE SHOT LANE WITH A TRAINED ADAPTER (2026-11-20, #181 Phase 9).
 *
 * The owner, 2026-11-20: "Bandwidth trained Lora only this is why we are using Lora training her trigger word is
 * bndwdth... its the whole point of Lora training". Until now a trained adapter reached a render only through the
 * Lab's adapter forks (lib/comfy/ltx25-lab-adapter-packages.ts), so every Film clip of her rendered without it. On the
 * Lab's distilled i2v fork at strength 1 her adapter held her face through a turn from behind (.59 and .56 against her
 * headshot), where strength 0 drew a stranger (MEASURED_REFERENCE §8cp).
 *
 *   ltx25-i2v-two-stage-adapter    ltx25-i2v-two-stage + one adapter
 *
 * It is the SHOT package (`ltx25-i2v-two-stage`, what every Film clip renders on) with the Lab forks' one splice: a
 * `LoraLoaderModelOnly` (node 2201) between the transformer (UNETLoader 1002) and BOTH guiders (CFGGuider 1022 and
 * 1110). Derived by `scripts/derive-lab-adapter-templates.mjs` (`SHOT_ADAPTER_TEMPLATES`), never hand-edited;
 * tests/shot-adapter-graph-parity.test.mjs holds its difference from the shot package to exactly that splice. Every
 * other node, literal and Declared Slot is the parent's, so every slot path the guarded lane binds on the parent
 * still resolves, and the parent's own model manifest pins the base bytes: the adapter's row is composed onto it per
 * Run (lib/comfy/workflow-adapter-overlay.ts), never pinned here.
 *
 * TWO DECLARED SLOTS MORE, as on the Lab forks: `adapter` binds 2201's `lora_name` to the Run's registered adapter
 * (`cockpit/<sha256>.safetensors`) and `adapterStrength` its `strength_model`. The template's own `lora_name`
 * (`cockpit/unbound.safetensors`) is no adapter's, so the package never compiles without one.
 *
 * WHICH SHOT RENDERS HERE is decided in ONE place, `filmShotAdapterLane` (lib/projects/film-adapter-lane.ts): a Film
 * shot whose single person in frame is a cast member with an adapter in state `available`, at strength 1, with the
 * adapter's trigger the subject of the motion words. Its composer records the adapter beside those words, and the
 * build pins this lane from that record. Nothing offers it in the motion menu: its capability triple is the
 * two-stage lane's and it is listed after it (`resolveLtxMotionConfiguration` picks the first match).
 *
 * DGX Spark only (workflow-hosts.json): adapters are trained and registered there, and the RTX 5090 swim lane is out
 * of scope (owner, 2026-09-22). Like every two-stage lane it has a CRF-12 master-encode revision,
 * `ltx25-i2v-two-stage-adapter-crf12` (lib/comfy/ltx25-master-encode-packages.ts), which the opted-in Spark executes
 * (`COCKPIT_ENCODE_PROFILE=spark-master`), so an adapter shot saves like the two-stage shots of its film.
 *
 * All hashes were produced by `scripts/hash-workflow-package.mjs` and must never be hand-edited:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-two-stage-adapter
 */

export const LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID = "ltx25-i2v-two-stage-adapter" as const;

/** SHA-256 of the exact templates/ltx25-i2v-two-stage-adapter.json source bytes. */
export const LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256 =
  "c107f56d95c0064b35ae88c4ade21172e52452048706617e716b8533709a8061";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_GRAPH_SHA256 =
  "66b46057e77eb717dfb1811c496e061ac6a2b1153782a7d0d8cc4357878371f1";

/**
 * The parent's manifest, unchanged: the base bytes are the shot package's. Each Run's manifest is this one plus ONE
 * `subject-adapter` row for the adapter it binds, composed at compile and re-hashed by the worker with every other
 * model file before submission.
 */
export const LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST;

/** Where the adapter loads: the same node, slot ids, manifest role and engine family as the Lab forks. */
export const LTX25_SHOT_ADAPTER_NODE_ID = LTX25_LAB_ADAPTER_NODE_ID;
export const LTX25_SHOT_ADAPTER_SLOT_ID = LTX25_LAB_ADAPTER_SLOT_ID;
export const LTX25_SHOT_ADAPTER_STRENGTH_SLOT_ID = LTX25_LAB_ADAPTER_STRENGTH_SLOT_ID;
export const LTX25_SHOT_ADAPTER_ROLE = LTX25_LAB_ADAPTER_ROLE;
export const LTX25_SHOT_ADAPTER_ENGINE_FAMILY = LTX25_LAB_ADAPTER_ENGINE_FAMILY;

/** The template's own `lora_name` and strength (scripts/derive-lab-adapter-templates.mjs). */
export const LTX25_SHOT_ADAPTER_UNBOUND_LORA_NAME = "cockpit/unbound.safetensors" as const;
export const LTX25_SHOT_ADAPTER_TEMPLATE_STRENGTH = 1 as const;

const ADAPTER_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: LTX25_SHOT_ADAPTER_SLOT_ID,
  label: "Trained adapter",
  path: Object.freeze([LTX25_SHOT_ADAPTER_NODE_ID, "inputs", "lora_name"]),
  valueKind: "text" as const,
  description: "LoraLoaderModelOnly#2201's lora_name, between UNETLoader 1002 and both guiders (1022, 1110): the registered adapter this Run was admitted with, cockpit/<sha256>.safetensors. Compile resolves it in the adapter registry and appends its bytes' row to this Run's model manifest; the template's own cockpit/unbound.safetensors is no adapter's, so nothing compiles without one. The adapter's trigger is the subject of the shot's composed motion words; nothing is added at queue time, and a Run whose words lack it is refused.",
});

const ADAPTER_STRENGTH_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: LTX25_SHOT_ADAPTER_STRENGTH_SLOT_ID,
  label: "Adapter strength",
  path: Object.freeze([LTX25_SHOT_ADAPTER_NODE_ID, "inputs", "strength_model"]),
  valueKind: "number" as const,
  description: "LoraLoaderModelOnly#2201's strength_model, both stages. A Film shot binds 1, the strength her adapter was measured at (§8cp); not a per-shot dial.",
});

/** The parent's slots in the parent's order, then the two adapter slots (the Lab forks' order). */
export const LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  ADAPTER_SLOT,
  ADAPTER_STRENGTH_SLOT,
]);

export const LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS;

/** The one adapter this package declares (lib/comfy/workflow-adapter-overlay.ts). */
export const LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS: readonly WorkflowAdapterSlot[] = Object.freeze([
  Object.freeze({
    role: LTX25_SHOT_ADAPTER_ROLE,
    nodeId: LTX25_SHOT_ADAPTER_NODE_ID,
    classType: "LoraLoaderModelOnly" as const,
    input: "lora_name" as const,
    locatorSlotId: LTX25_SHOT_ADAPTER_SLOT_ID,
    strengthSlotId: LTX25_SHOT_ADAPTER_STRENGTH_SLOT_ID,
    engineFamily: LTX25_SHOT_ADAPTER_ENGINE_FAMILY,
  }),
]);

/**
 * The literal values the pinned template carries at each BOUND slot, used to run the substitution backwards: the
 * parent's, plus the template's own unbound adapter name and strength.
 */
export const LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SLOT_VALUES = Object.freeze({
  ...LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
  adapter: LTX25_SHOT_ADAPTER_UNBOUND_LORA_NAME,
  adapterStrength: LTX25_SHOT_ADAPTER_TEMPLATE_STRENGTH,
});

/** The parent's paths, every one at the same node, plus the adapter's two. */
export const LTX25_I2V_TWO_STAGE_ADAPTER_SLOT_PATHS = Object.freeze({
  ...LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  adapter: Object.freeze([LTX25_SHOT_ADAPTER_NODE_ID, "inputs", "lora_name"]),
  adapterStrength: Object.freeze([LTX25_SHOT_ADAPTER_NODE_ID, "inputs", "strength_model"]),
});
