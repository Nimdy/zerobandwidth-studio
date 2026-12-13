import {
  LTX25_I2V_SOURCE_GRAPH_SHA256,
  LTX25_I2V_MODEL_MANIFEST,
  LTX25_I2V_MODEL_MANIFEST_SHA256,
  LTX25_I2V_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-package";
import {
  LTX25_INGREDIENTS_MODEL_MANIFEST,
  LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256,
  LTX25_INGREDIENTS_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-ingredients-package";
import {
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-two-stage-package";
import {
  LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST,
  LTX25_I2V_CINEMAGRAPH_SOURCE_GRAPH_SHA256,
  LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-cinemagraph-package";
import {
  LTX25_I2V_SPEED_MODEL_MANIFEST,
  LTX25_I2V_SPEED_SOURCE_GRAPH_SHA256,
  LTX25_I2V_SPEED_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-speed-package";
import {
  LTX25_A2V_MODEL_MANIFEST,
  LTX25_A2V_SOURCE_GRAPH_SHA256,
  LTX25_A2V_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-a2v-package";
import {
  LTX25_I2V_BRIDGE_MODEL_MANIFEST,
  LTX25_I2V_BRIDGE_SOURCE_GRAPH_SHA256,
  LTX25_I2V_BRIDGE_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-bridge-package";
import {
  LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-two-stage-bf16-package";
import {
  LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
  LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-ingredients-reference-only-package";
import {
  LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-two-stage-temporal-package";
import {
  LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID,
  LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-two-stage-adapter-package";
import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowAdapterSlot,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
} from "@/lib/comfy/workflow-catalog-types";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { LTX25_MASTER_ENCODE_REVISIONS } from "@/lib/comfy/ltx25-master-encode-packages";
import {
  LTX25_MSR_MODEL_MANIFEST,
  LTX25_MSR_SOURCE_GRAPH_SHA256,
  LTX25_MSR_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-msr-package";
import {
  LTX25_MSR_TWO_STAGE_MODEL_MANIFEST,
  LTX25_MSR_TWO_STAGE_SOURCE_GRAPH_SHA256,
  LTX25_MSR_TWO_STAGE_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-msr-two-stage-package";

/**
 * The LTX Workflow Packages the guarded receipt path will accept, and the exact
 * identity each one must present.
 *
 * WHY A SET AND NOT A PARAMETER
 *
 * It holds ONE package now — LTX 2.3 was removed as superseded — but the set
 * shape is kept deliberately. The alternative is a bare constant, and the moment
 * a check reads a constant instead of looking a package up, the question "is this
 * package accepted?" stops being asked at all.
 *
 * These checks used to be `packageId !== "ltx-i2v"`. Widening them by taking the
 * package id as an argument would have been the obvious refactor and the wrong
 * one: a receipt would then validate against whatever package the caller happened
 * to select, which is not a check at all. A 2.5 render could satisfy a rule
 * written for 2.3 simply by asking to.
 *
 * A registry keeps the property that matters. Each entry pins its own raw-source
 * SHA and its own structural SHA, so admitting a second package widens WHICH
 * packages may run without weakening WHAT each must prove. Evidence still cannot
 * cross between them.
 *
 * Adding an entry here is a deliberate act: it says this package's bytes are
 * pinned and its identity is known. It says nothing about output quality — that
 * is what a control Run, a receipt and a Human Review are for.
 */
export interface AcceptedLtxPackage {
  readonly packageId: string;
  readonly rawSourceSha256: string;
  readonly sourceGraphSha256: string;
  /** The package's pinned model dependency manifest hash. */
  readonly modelManifestSha256: string;
  /** The full pinned manifest, for checks that must compare artifact-by-artifact. */
  readonly modelManifest: WorkflowModelDependencyManifest;
  /**
   * The evidence epoch this package's receipts belong to. Receipts from different
   * epochs describe different models and must never be compared as like-for-like;
   * stamping it here keeps that distinction in the record rather than in memory.
   */
  readonly evidenceEpoch: string;
  /**
   * The adapter each Run of this package composes onto `modelManifest` (2026-11-20, the shot adapter lane). Present
   * only on a package that binds one: its Runs' manifests are this package's pinned rows plus exactly one row per
   * slot (`isAcceptedLtxRunModelManifest`), and its pinned rows alone are never a Run's manifest.
   */
  readonly adapterSlots?: readonly WorkflowAdapterSlot[];
}

const ACCEPTED: readonly AcceptedLtxPackage[] = Object.freeze([
  Object.freeze({
    packageId: LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
    rawSourceSha256: LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256,
    sourceGraphSha256: LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-ingredients-reference-only-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-i2v",
    rawSourceSha256: LTX25_I2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_MODEL_MANIFEST_SHA256,
    modelManifest: LTX25_I2V_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-i2v-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-ingredients",
    rawSourceSha256: LTX25_INGREDIENTS_SOURCE_SHA256,
    sourceGraphSha256: LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_INGREDIENTS_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_INGREDIENTS_MODEL_MANIFEST,
    // A DISTINCT epoch. This package loads the same 2.5 transformer but adds the
    // 2.3 Ingredients IC-LoRA, so its takes describe a different model stack.
    // Sharing the i2v epoch would let an Ingredients result read as evidence
    // about the plain 2.5 lane, which is exactly what an epoch prevents.
    evidenceEpoch: "ltx-2.5-ingredients-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-i2v-two-stage",
    rawSourceSha256: LTX25_I2V_TWO_STAGE_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    // A DISTINCT epoch again, and for a sharper reason than usual: this package
    // loads a FIFTH model the sovereign lane never touches (the latent spatial
    // upscaler) and samples a different number of steps at a different
    // resolution. A two-stage take is not a data point about the single-stage
    // lane — comparing them is the whole experiment, and an epoch is what keeps
    // that a deliberate comparison rather than an accidental merge.
    evidenceEpoch: "ltx-2.5-i2v-two-stage-candidate",
  }),
  /*
   * The Slow Motion Control lane. Its own evidence epoch, for the reason the
   * two-stage comment above gives: a five-times-slow take is not a data point
   * about the ordinary two-stage lane, and comparing the two IS the experiment.
   * Merging their evidence would quietly average the thing being measured.
   */
  /* First-and-last-frame, its own epoch: a two-endpoint take is not evidence
   * about a one-endpoint take. Its manifest is the PARENT'S, unchanged, because
   * LTXVImgToVideoInplaceKJ is a node and not a weight. */
  Object.freeze({
    packageId: "ltx25-i2v-bridge",
    rawSourceSha256: LTX25_I2V_BRIDGE_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_BRIDGE_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_BRIDGE_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_BRIDGE_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-i2v-bridge-candidate",
  }),
  /* Audio-to-video, its own epoch: a take generated against a fixed piece of
   * music is not evidence about a take that invented its own audio. Its
   * manifest is the PARENT'S, unchanged — the audio VAE was already node 1003,
   * and this lane encodes with the same loader instead of decoding from it. */
  Object.freeze({
    packageId: "ltx25-a2v",
    rawSourceSha256: LTX25_A2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_A2V_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_A2V_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_A2V_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-a2v-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-i2v-speed",
    rawSourceSha256: LTX25_I2V_SPEED_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_SPEED_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_SPEED_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_SPEED_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-i2v-speed-candidate",
  }),
  /*
   * The shot lane with a trained adapter (2026-11-20, #181 Phase 9), its own epoch: a take with her adapter on both
   * guiders is not evidence about the plain two-stage lane, and comparing them is the measurement. Its pinned manifest
   * is the parent's base bytes; each Run's manifest adds its adapter's row (`adapterSlots`).
   */
  Object.freeze({
    packageId: LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID,
    rawSourceSha256: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-i2v-two-stage-adapter-candidate",
    adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: "ltx25-i2v-cinemagraph",
    rawSourceSha256: LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_CINEMAGRAPH_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-i2v-cinemagraph-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-i2v-two-stage-bf16",
    rawSourceSha256: LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-i2v-two-stage-bf16-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-i2v-two-stage-temporal",
    rawSourceSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256,
    sourceGraphSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_I2V_TWO_STAGE_TEMPORAL_MODEL_MANIFEST,
    // A DISTINCT epoch: a SIXTH model and twice the decoded frames. A temporal
    // take is evidence about the temporal pass, not about its two-stage parent;
    // the comparison between them is the experiment (#75).
    evidenceEpoch: "ltx-2.5-i2v-two-stage-temporal-candidate",
  }),
  /*
   * The two MSR lanes, each with its OWN epoch for the reason the note above
   * gives: a take that conditions on two extra reference images held in the
   * latent for the whole shot is not a data point about a lane that conditions
   * frame 0 alone. Comparing them is the entire experiment, and the epoch is
   * what keeps that deliberate.
   *
   * They are separate from each other too, because the two-stage one loads the
   * latent upscaler and samples a different ladder.
   */
  Object.freeze({
    packageId: "ltx25-msr-i2v",
    rawSourceSha256: LTX25_MSR_SOURCE_SHA256,
    sourceGraphSha256: LTX25_MSR_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_MSR_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_MSR_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-msr-multi-subject-candidate",
  }),
  Object.freeze({
    packageId: "ltx25-msr-two-stage",
    rawSourceSha256: LTX25_MSR_TWO_STAGE_SOURCE_SHA256,
    sourceGraphSha256: LTX25_MSR_TWO_STAGE_SOURCE_GRAPH_SHA256,
    modelManifestSha256: LTX25_MSR_TWO_STAGE_MODEL_MANIFEST.manifestSha256,
    modelManifest: LTX25_MSR_TWO_STAGE_MODEL_MANIFEST,
    evidenceEpoch: "ltx-2.5-msr-two-stage-candidate",
  }),
  /*
   * THE SPARK MASTER-ENCODE REVISIONS (2026-09-26). Each pins its OWN bytes and
   * structural graph, and its OWN epoch, for the reason every lane above has
   * one: a CRF-12 take's bytes are not a CRF-23 take's. The manifest is the
   * parent's, unchanged, because a SaveVideo codec is not a weight.
   */
  ...LTX25_MASTER_ENCODE_REVISIONS.map((revision) => Object.freeze({
    packageId: revision.packageId,
    rawSourceSha256: revision.sourceSha256,
    sourceGraphSha256: revision.sourceGraphSha256,
    modelManifestSha256: revision.modelManifest.manifestSha256,
    modelManifest: revision.modelManifest,
    evidenceEpoch: revision.evidenceEpoch,
    /* The trained-adapter lane's revision composes its Run's adapter row exactly as its lane does. */
    ...(revision.adapterSlots ? { adapterSlots: revision.adapterSlots } : {}),
  })),
]);

export function acceptedLtxPackage(packageId: unknown): AcceptedLtxPackage | null {
  if (typeof packageId !== "string") return null;
  return ACCEPTED.find((entry) => entry.packageId === packageId) ?? null;
}

export function acceptedLtxRevisionId(entry: AcceptedLtxPackage): string {
  return `${entry.packageId}@sha256:${entry.rawSourceSha256}`;
}

export const ACCEPTED_LTX_PACKAGE_IDS: readonly string[] = Object.freeze(
  ACCEPTED.map((entry) => entry.packageId),
);

/** Is this source SHA one a registered package pins? */
export function isAcceptedLtxSourceSha256(sha256: unknown): boolean {
  return ACCEPTED.some((entry) => entry.rawSourceSha256 === sha256);
}

export function isAcceptedLtxSourceGraphSha256(sha256: unknown): boolean {
  return ACCEPTED.some((entry) => entry.sourceGraphSha256 === sha256);
}

/**
 * Is this model-manifest hash one a registered package pins?
 *
 * Several checks only ever see a hash, never a package id — they cannot ask
 * "which package is this?", only "is this any package we accept?". That is still
 * a real check: an unregistered manifest is rejected. What it deliberately does
 * NOT do is let a 2.5 manifest satisfy a 2.3-scoped claim, because the callers
 * that care about scope compare package identity separately.
 */
export function isAcceptedLtxModelManifestSha256(sha256: unknown): boolean {
  return ACCEPTED.some((entry) => entry.modelManifestSha256 === sha256);
}

/**
 * Resolve the pinned manifest a verification CLAIMS to be, so it can then be
 * validated against it. Looking the manifest up by the hash the payload presents
 * is not circular: the lookup only decides WHICH pinned manifest to compare
 * against, and the comparison still has to pass artifact-by-artifact. An
 * unregistered hash resolves to null and the caller rejects it.
 */
export function acceptedLtxModelManifestFor(
  sha256: unknown,
): WorkflowModelDependencyManifest | null {
  return ACCEPTED.find((entry) => entry.modelManifestSha256 === sha256)?.modelManifest ?? null;
}

/* -------------------------------------------------------------------------------------------------------------- *
 * A RUN'S MANIFEST ON AN ADAPTER PACKAGE (2026-11-20, #181 Phase 9).
 *
 * Every other accepted package's Run carries exactly its pinned manifest, so a hash lookup decides it. A Run on a
 * package that binds a trained adapter carries a COMPOSED manifest (lib/comfy/workflow-adapter-overlay.ts): the
 * pinned rows, then one row naming the adapter's own bytes, whose hash no registry can pin ahead of time, because a
 * new adapter is trained after the package ships. So it is accepted by SHAPE instead, and the shape is narrow: the
 * pinned rows unchanged and in order, then exactly one row per declared slot, at its node, with its role, naming a
 * content-addressed adapter file whose name is its digest, and the manifest's own hash recomputed. Which adapter, and
 * that the registry holds it in a state that may render, are the compile's and the Run evidence's checks; the worker
 * re-hashes the file before submission like every other model file.
 * -------------------------------------------------------------------------------------------------------------- */

const ADAPTER_LOCATOR = /^loras\/cockpit\/([a-f0-9]{64})\.safetensors$/;

function sameRow(left: Pick<WorkflowModelDependencyArtifact, "role" | "locator" | "byteLength" | "sha256">, right: typeof left): boolean {
  return left.role === right.role && left.locator === right.locator && left.byteLength === right.byteLength && left.sha256 === right.sha256;
}

function adapterRowProblem(row: WorkflowModelDependencyArtifact, slot: WorkflowAdapterSlot): boolean {
  const named = ADAPTER_LOCATOR.exec(row.locator)?.[1] ?? null;
  return row.role !== slot.role
    || named === null
    || named !== row.sha256
    || !Number.isSafeInteger(row.byteLength)
    || row.byteLength <= 0
    || row.uses.length !== 1
    || row.uses[0].nodeId !== slot.nodeId
    || row.uses[0].classType !== slot.classType
    || row.uses[0].input !== slot.input;
}

/** The pinned rows plus one adapter row per slot, hash recomputed: the only shape an adapter package's Run carries. */
function isComposedAdapterManifest(entry: AcceptedLtxPackage, manifest: WorkflowModelDependencyManifest): boolean {
  const slots = entry.adapterSlots ?? [];
  if (slots.length === 0) return false;
  const base = entry.modelManifest.artifacts;
  const rows = manifest.artifacts;
  if (manifest.version !== WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION || rows.length !== base.length + slots.length) return false;
  if (stableJsonSha256(rows.slice(0, base.length)) !== stableJsonSha256(base)) return false;
  if (slots.some((slot, index) => adapterRowProblem(rows[base.length + index], slot))) return false;
  return manifest.manifestSha256 === stableJsonSha256({ version: manifest.version, artifacts: rows });
}

/** The accepted package's adapter slots; empty for a package that binds none. */
export function acceptedLtxAdapterSlots(packageId: unknown): readonly WorkflowAdapterSlot[] {
  return acceptedLtxPackage(packageId)?.adapterSlots ?? [];
}

/**
 * Is this the manifest a Run of `packageId` may carry? For an adapter package, only its composed form (its pinned
 * rows alone would leave node 2201's file unpinned). For every other package, exactly the check it always had: a
 * hash some registered package pins.
 */
export function isAcceptedLtxRunModelManifest(packageId: unknown, manifest: WorkflowModelDependencyManifest): boolean {
  const entry = acceptedLtxPackage(packageId);
  if (entry?.adapterSlots?.length) return isComposedAdapterManifest(entry, manifest);
  return isAcceptedLtxModelManifestSha256(manifest.manifestSha256);
}

/**
 * The manifest a model verification claims, for the worker's checks that hold only the verification: a pinned one by
 * its hash, as before, else an adapter package's composed manifest rebuilt from the verification's own rows (the
 * pinned rows exactly, then the adapter's row with the slot's single use) when its hash is the one claimed. The
 * caller still compares the verification against the result row by row.
 */
export function acceptedLtxModelManifestForVerification(verification: unknown): WorkflowModelDependencyManifest | null {
  const claimed = (verification as { manifestSha256?: unknown } | null | undefined)?.manifestSha256;
  const pinned = acceptedLtxModelManifestFor(claimed);
  if (pinned) return pinned;
  const observed = (verification as { artifacts?: unknown } | null | undefined)?.artifacts;
  if (typeof claimed !== "string" || !Array.isArray(observed)) return null;
  for (const entry of ACCEPTED) {
    const slots = entry.adapterSlots ?? [];
    const base = entry.modelManifest.artifacts;
    if (slots.length === 0 || observed.length !== base.length + slots.length) continue;
    if (!base.every((row, index) => sameRow(row, observed[index] as WorkflowModelDependencyArtifact))) continue;
    const added = slots.map((slot, index) => {
      const row = observed[base.length + index] as Partial<WorkflowModelDependencyArtifact> | null;
      return Object.freeze({
        role: row?.role as string,
        locator: row?.locator as string,
        byteLength: row?.byteLength as number,
        sha256: row?.sha256 as string,
        uses: Object.freeze([Object.freeze({ nodeId: slot.nodeId, classType: slot.classType, input: slot.input })]),
      }) as WorkflowModelDependencyArtifact;
    });
    const artifacts = [...base, ...added];
    const content = { version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION, artifacts };
    const manifest = { ...content, manifestSha256: stableJsonSha256(content) } as WorkflowModelDependencyManifest;
    if (manifest.manifestSha256 === claimed && isComposedAdapterManifest(entry, manifest)) return manifest;
  }
  return null;
}
