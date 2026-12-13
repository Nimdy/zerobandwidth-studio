import type {
  WorkflowAdapterSlot,
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-adapter-package";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";
import {
  LTX25_I2V_BRIDGE_DECLARED_ARTIFACTS,
  LTX25_I2V_BRIDGE_DECLARED_SLOTS,
  LTX25_I2V_BRIDGE_MODEL_MANIFEST,
  LTX25_I2V_BRIDGE_SLOT_PATHS,
  LTX25_I2V_BRIDGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-bridge-package";
import {
  LTX25_I2V_SPEED_DECLARED_ARTIFACTS,
  LTX25_I2V_SPEED_DECLARED_SLOTS,
  LTX25_I2V_SPEED_MODEL_MANIFEST,
  LTX25_I2V_SPEED_SLOT_PATHS,
  LTX25_I2V_SPEED_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-speed-package";
import {
  LTX25_A2V_DECLARED_ARTIFACTS,
  LTX25_A2V_DECLARED_SLOTS,
  LTX25_A2V_MODEL_MANIFEST,
  LTX25_A2V_SLOT_PATHS,
  LTX25_A2V_SOURCE_SLOT_VALUES,
} from "./ltx25-a2v-package";
import {
  LTX25_I2V_CINEMAGRAPH_DECLARED_ARTIFACTS,
  LTX25_I2V_CINEMAGRAPH_DECLARED_SLOTS,
  LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST,
  LTX25_I2V_CINEMAGRAPH_SLOT_PATHS,
  LTX25_I2V_CINEMAGRAPH_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-cinemagraph-package";
import {
  LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-temporal-package";
import {
  LTX_A2V_CRF12_PACKAGE_ID,
  LTX_A2V_PACKAGE_ID,
  LTX_BRIDGE_CRF12_PACKAGE_ID,
  LTX_BRIDGE_PACKAGE_ID,
  LTX_CINEMAGRAPH_CRF12_PACKAGE_ID,
  LTX_CINEMAGRAPH_PACKAGE_ID,
  LTX_SPEED_CRF12_PACKAGE_ID,
  LTX_SPEED_PACKAGE_ID,
  LTX_TWO_STAGE_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID,
  LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_ADAPTER_PACKAGE_ID,
  type LtxMasterEncodeLaneId,
  type LtxMasterEncodeRevisionId,
} from "./ltx-package-selection";

/**
 * THE SPARK MASTER ENCODE (2026-09-26, DGX unlock audit rank 1).
 *
 * Every clip template here ends in `CreateVideo(bit_depth 8) -> SaveVideo` with
 * `codec: "auto"`, which ComfyUI v0.34.0 turns into NO encoder options at all
 * (`video_encoder_options` returns {} when crf is None), so libx264 falls back
 * to its own CRF 23 at preset medium. Verified in the x264 SEI of real Spark
 * masters ("rc=crf mbtree=1 crf=23.0"), and again offline on 2026-09-26 by
 * running ComfyUI 0.34.0's own SaveVideo over a synthetic clip on the CPU.
 * That is the FIRST lossy generation: every clip the artist reviews, every
 * Creative Lab window, the continuity last-frame hand-off and every QA
 * instrument read it, and export re-encodes on top of it.
 *
 * Each revision below is its parent's template with ONE change, the SaveVideo
 * codec, written in the API-prompt form ComfyUI's DynamicCombo expands
 * (`finalize_prefix` joins the nested ids with dots):
 *
 *   "codec": "h264", "codec.encoding": "re-encode", "codec.encoding.crf": 12
 *
 * CreateVideo keeps bit_depth 8 and ComfyUI keeps pix_fmt yuv420p, so the file
 * stays H.264 HIGH 8-bit 4:2:0 and the browser still plays it. CRF 0 is NOT a
 * drop-in: x264 lossless switches to High 4:4:4 Predictive, which browsers do
 * not decode (the same offline run produced exactly that profile). SaveVideo
 * exposes no preset, so medium stays the preset.
 *
 * Same slots, same node ids, same weights, same manifest: a Run pinned to a
 * revision binds exactly what its parent binds. Only the raw and structural
 * hashes differ, and each revision is its own evidence epoch because its
 * output bytes are not its parent's. The parents stay pinned for every Run and
 * receipt that already names them, and the RTX 5090 never selects a revision
 * (lib/system/hardware/workflow-hosts.json scopes all seven to the DGX Spark).
 *
 * THE SEVENTH (2026-11-20, #181 Phase 9): `ltx25-i2v-two-stage-adapter-crf12`,
 * the trained-adapter shot lane's revision, so an adapter shot on the opted-in
 * Spark saves at CRF 12 like the two-stage shots of its film instead of x264's
 * CRF 23 beside them. Derived from the adapter fork by
 * `scripts/derive-lab-adapter-templates.mjs` (that fork is itself derived), and
 * it carries the fork's declared adapter slot, so each of its Runs composes its
 * adapter's row onto the same base manifest exactly as the lane's Runs do.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-i2v-two-stage-crf12
 */

export const LTX25_MASTER_ENCODE_CRF = 12;

/** The SaveVideo inputs that replace `codec: "auto"`, in API-prompt form. */
export const LTX25_MASTER_ENCODE_SAVE_VIDEO_INPUTS = Object.freeze({
  codec: "h264",
  "codec.encoding": "re-encode",
  "codec.encoding.crf": LTX25_MASTER_ENCODE_CRF,
});

export const LTX25_I2V_TWO_STAGE_CRF12_SOURCE_SHA256 =
  "30c0085c2614c9062012a5335f1ef93a085c448491f062c59dcc78f792bbefe0";
export const LTX25_I2V_TWO_STAGE_CRF12_SOURCE_GRAPH_SHA256 =
  "28f59a9627bb9c48e5fd44f5a4ed833217c6224e54cffca5dd6a064bd702b4bd";

export const LTX25_I2V_BRIDGE_CRF12_SOURCE_SHA256 =
  "0bfe2601396f2dec94cf116aa75b3a46624330dad3276ba4e280f6837e5fecf7";
export const LTX25_I2V_BRIDGE_CRF12_SOURCE_GRAPH_SHA256 =
  "059ce1bc2e680d7d3f27a2f62077b816bdc939fc94a66c39d8a4630d69c6d77c";

export const LTX25_I2V_SPEED_CRF12_SOURCE_SHA256 =
  "6a1a134d6089cccc0a94b27a69537938fdd9c1fdf50aed47f80f436ccbc2d739";
export const LTX25_I2V_SPEED_CRF12_SOURCE_GRAPH_SHA256 =
  "d5ce993e2c56de60c67d700e4c5e0b30fbf38a81018f5aeddf1e1200ab5f8792";

export const LTX25_A2V_CRF12_SOURCE_SHA256 =
  "74557e3062bb140cca7e31662c090f5f72f1d5006554b511022d9bfa18d89045";
export const LTX25_A2V_CRF12_SOURCE_GRAPH_SHA256 =
  "344ca4f99ff6d76276fb349da8db3ac053a643f3fe92a6f91e4f196252246dc8";

export const LTX25_I2V_CINEMAGRAPH_CRF12_SOURCE_SHA256 =
  "fd3697da2399d5992f6ee983713b0cdd52b16a2fdc18d1ee2238dbfb92a90c54";
export const LTX25_I2V_CINEMAGRAPH_CRF12_SOURCE_GRAPH_SHA256 =
  "07a475346227837490dce8bf549fdd3a8a440e7f8d3c7c605764da7213f39feb";

export const LTX25_I2V_TWO_STAGE_TEMPORAL_CRF12_SOURCE_SHA256 =
  "b1d29dace1412277a5c6a0ebde75850db1cea15cff525862e7755c447a937da4";
export const LTX25_I2V_TWO_STAGE_TEMPORAL_CRF12_SOURCE_GRAPH_SHA256 =
  "2064a1fb7d3a3852933b4e85722cc622675c85bcf16e771a77cca274a667c0ad";

export const LTX25_I2V_TWO_STAGE_ADAPTER_CRF12_SOURCE_SHA256 =
  "8fac4ead7c53cf4b1abb8d191e765b8a6b75fea8ff664dafec398e55a690acab";
export const LTX25_I2V_TWO_STAGE_ADAPTER_CRF12_SOURCE_GRAPH_SHA256 =
  "f174aeae338f22f7ad026666bb6b181fcfb5cae9916a2731ca6c5301c6a90716";

export interface Ltx25MasterEncodeRevision {
  readonly packageId: LtxMasterEncodeRevisionId;
  readonly parentPackageId: LtxMasterEncodeLaneId;
  readonly displayName: string;
  readonly relativePath: string;
  readonly sourceSha256: string;
  readonly sourceGraphSha256: string;
  /** The one node whose inputs differ from the parent's. */
  readonly saveVideoNodeId: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
  readonly declaredSlots: readonly WorkflowDeclaredSlot[];
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  readonly slotPaths: Readonly<Record<string, readonly (string | number)[]>>;
  readonly slotValues: Readonly<Record<string, unknown>>;
  /** Its own epoch: a CRF-12 take's bytes are not evidence about a CRF-23 take's. */
  readonly evidenceEpoch: string;
  readonly recipeId: string;
  /** The parent's declared adapter slot, on the revision of a lane that loads a trained adapter; absent on every other. */
  readonly adapterSlots?: readonly WorkflowAdapterSlot[];
}

function revision(input: Omit<Ltx25MasterEncodeRevision, "relativePath" | "saveVideoNodeId" | "evidenceEpoch" | "recipeId"> & {
  readonly epochStem: string;
}): Ltx25MasterEncodeRevision {
  const { epochStem, ...rest } = input;
  return Object.freeze({
    ...rest,
    relativePath: `${input.packageId}.json`,
    saveVideoNodeId: "1001",
    evidenceEpoch: `${epochStem}-crf12-candidate`,
    recipeId: `${input.packageId}-reference`,
  });
}

/** One revision per lane, in LTX_PACKAGE_IDS order. */
export const LTX25_MASTER_ENCODE_REVISIONS: readonly Ltx25MasterEncodeRevision[] = Object.freeze([
  revision({
    packageId: LTX_TWO_STAGE_CRF12_PACKAGE_ID,
    parentPackageId: LTX_TWO_STAGE_PACKAGE_ID,
    displayName: "LTX 2.5 I2V two-stage, CRF 12 master (Spark)",
    sourceSha256: LTX25_I2V_TWO_STAGE_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
    declaredArtifacts: LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
    slotPaths: LTX25_I2V_TWO_STAGE_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-i2v-two-stage",
  }),
  revision({
    packageId: LTX_BRIDGE_CRF12_PACKAGE_ID,
    parentPackageId: LTX_BRIDGE_PACKAGE_ID,
    displayName: "LTX 2.5 bridge: first-and-last frame, CRF 12 master (Spark)",
    sourceSha256: LTX25_I2V_BRIDGE_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_BRIDGE_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_BRIDGE_MODEL_MANIFEST,
    declaredSlots: LTX25_I2V_BRIDGE_DECLARED_SLOTS,
    declaredArtifacts: LTX25_I2V_BRIDGE_DECLARED_ARTIFACTS,
    slotPaths: LTX25_I2V_BRIDGE_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_I2V_BRIDGE_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-i2v-bridge",
  }),
  revision({
    packageId: LTX_SPEED_CRF12_PACKAGE_ID,
    parentPackageId: LTX_SPEED_PACKAGE_ID,
    displayName: "LTX 2.5 I2V Slow Motion Control, CRF 12 master (Spark)",
    sourceSha256: LTX25_I2V_SPEED_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_SPEED_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_SPEED_MODEL_MANIFEST,
    declaredSlots: LTX25_I2V_SPEED_DECLARED_SLOTS,
    declaredArtifacts: LTX25_I2V_SPEED_DECLARED_ARTIFACTS,
    slotPaths: LTX25_I2V_SPEED_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_I2V_SPEED_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-i2v-speed",
  }),
  revision({
    packageId: LTX_A2V_CRF12_PACKAGE_ID,
    parentPackageId: LTX_A2V_PACKAGE_ID,
    displayName: "LTX 2.5 audio-to-video: cut to the song, CRF 12 master (Spark)",
    sourceSha256: LTX25_A2V_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_A2V_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_A2V_MODEL_MANIFEST,
    declaredSlots: LTX25_A2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_A2V_DECLARED_ARTIFACTS,
    slotPaths: LTX25_A2V_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_A2V_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-a2v",
  }),
  revision({
    packageId: LTX_CINEMAGRAPH_CRF12_PACKAGE_ID,
    parentPackageId: LTX_CINEMAGRAPH_PACKAGE_ID,
    displayName: "LTX 2.5 I2V Cinemagraph, CRF 12 master (Spark)",
    sourceSha256: LTX25_I2V_CINEMAGRAPH_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_CINEMAGRAPH_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST,
    declaredSlots: LTX25_I2V_CINEMAGRAPH_DECLARED_SLOTS,
    declaredArtifacts: LTX25_I2V_CINEMAGRAPH_DECLARED_ARTIFACTS,
    slotPaths: LTX25_I2V_CINEMAGRAPH_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_I2V_CINEMAGRAPH_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-i2v-cinemagraph",
  }),
  revision({
    packageId: LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID,
    parentPackageId: LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID,
    displayName: "LTX 2.5 I2V two-stage + temporal 2x, CRF 12 master (Spark)",
    sourceSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST,
    declaredSlots: LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_SLOTS,
    declaredArtifacts: LTX25_I2V_TWO_STAGE_TEMPORAL_DECLARED_ARTIFACTS,
    slotPaths: LTX25_I2V_TWO_STAGE_TEMPORAL_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-i2v-two-stage-temporal",
  }),
  revision({
    packageId: LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID,
    parentPackageId: LTX_TWO_STAGE_ADAPTER_PACKAGE_ID,
    displayName: "LTX 2.5 I2V two-stage with a trained adapter, CRF 12 master (Spark)",
    sourceSha256: LTX25_I2V_TWO_STAGE_ADAPTER_CRF12_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_ADAPTER_CRF12_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST,
    declaredSlots: LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_SLOTS,
    declaredArtifacts: LTX25_I2V_TWO_STAGE_ADAPTER_DECLARED_ARTIFACTS,
    slotPaths: LTX25_I2V_TWO_STAGE_ADAPTER_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    slotValues: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    epochStem: "ltx-2.5-i2v-two-stage-adapter",
    adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
  }),
]);

export function ltx25MasterEncodeRevision(packageId: unknown): Ltx25MasterEncodeRevision | null {
  return LTX25_MASTER_ENCODE_REVISIONS.find((entry) => entry.packageId === packageId) ?? null;
}

/** The revision record for a revision id the type system already knows is one. */
export function ltx25MasterEncodeRevisionFor(packageId: LtxMasterEncodeRevisionId): Ltx25MasterEncodeRevision {
  const entry = ltx25MasterEncodeRevision(packageId);
  if (!entry) throw new Error(`No master-encode revision is registered for "${packageId}".`);
  return entry;
}
