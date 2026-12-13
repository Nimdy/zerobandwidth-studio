import type { WorkflowCatalogArtifact, WorkflowModelDependencyArtifact, WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import type { ExecutionMemoryPayload } from "@/lib/receipts/execution-memory";
import type { ExecutionMemoryObservationRow } from "@/lib/receipts/execution-memory-observations";
import { canonicalReceiptJson, type JsonValue } from "@/lib/receipts/types";

type Geometry = ExecutionMemoryPayload["workload"]["bound"];
type Rig = ExecutionMemoryPayload["rig"];
export type CapabilityStatus = "measured" | "allowed-untested" | "missing-files" | "disabled";

/** Reviewed capacity requirement, NOT a sampled peak or the guardian's free-memory floor. */
export interface CapabilityCapacityRequirement {
  readonly revisionId: string;
  readonly modelManifestSha256: string;
  readonly geometry: Geometry;
  /** Capacity portability is explicit: keep class, versions and actual args, while comparing RAM/VRAM to the minima below. */
  readonly rig: Omit<Rig, "source" | "observedAtMs" | "deviceTotalBytes" | "hostTotalBytes" | "swapTotalBytes">;
  /** Null means unknown. An explicit zero is permitted only when supported by the cited declaration. */
  readonly deviceCapacityBytes: number | null;
  readonly hostCapacityBytes: number | null;
  readonly evidenceRef: string;
}
export interface WorkflowCapabilityRequirements {
  readonly package: Pick<WorkflowCatalogArtifact, "id" | "revisionId" | "modelManifest" | "adapterSlots" | "artifactRole" | "operationalStatus" | "revisionVerified">;
  readonly modelManifestSha256: string | null;
  /** Non-null only after the receipt/compiled-manifest owner verifies the selected Run's overlay. */
  readonly selectedRunId: string | null;
  /** Exact dependencies remain owned by the catalog or the selected Run composed manifest. */
  readonly files: readonly WorkflowModelDependencyArtifact[] | null;
  readonly dynamicAdapterSlots: readonly string[];
  readonly capacity: CapabilityCapacityRequirement | null;
}
/** No package registry, model pins or memory numbers are invented by this projection. */
export function declareWorkflowCapability(
  artifact: WorkflowCapabilityRequirements["package"],
  capacity: CapabilityCapacityRequirement | null = null,
  selected?: { readonly runId: string; readonly modelManifest: WorkflowModelDependencyManifest },
): WorkflowCapabilityRequirements {
  return {
    package: artifact,
    files: (selected?.modelManifest ?? artifact.modelManifest)?.artifacts ?? null,
    modelManifestSha256: (selected?.modelManifest ?? artifact.modelManifest)?.manifestSha256 ?? null,
    selectedRunId: selected?.runId ?? null,
    dynamicAdapterSlots: (artifact.adapterSlots ?? []).map(slot => slot.locatorSlotId),
    capacity,
  };
}
export interface CapabilityFileObservation {
  readonly locator: string;
  /** Supplied by the existing file/hash owner. Filename listings must use unknown. */
  readonly state: "verified" | "missing" | "conflict" | "unknown";
  readonly sha256: string | null;
  readonly byteLength: number | null;
}
export interface CapabilityInstallHint {
  readonly locator: string;
  readonly sha256: string;
  readonly byteLength: number;
  /** Existing installer lock owner supplies this row; no guessed filename-to-group mapping. */
  readonly source: "spark-models-tsv";
  readonly group: string;
}
export interface WorkflowCapabilityInput {
  readonly requirements: WorkflowCapabilityRequirements;
  readonly rig: Rig;
  readonly geometry: Geometry;
  /** Existing host and generic-generation policies, never computed from RAM or installed files here. */
  readonly policy: { readonly packageAllowed: boolean; readonly generationAllowed: boolean; readonly reason: string | null };
  readonly files: readonly CapabilityFileObservation[];
  /** Full graph/node/runtime check by its existing owner; model files alone cannot answer it. */
  readonly runtime: { readonly revisionId: string | null; readonly state: "verified" | "missing" | "unknown"; readonly reason: string | null };
  /** Only rows admitted by readPackageExecutionMemory / readGenerationReceipt. Never raw SQL payloads. */
  readonly evidence: readonly ExecutionMemoryObservationRow[];
  readonly installHints?: readonly CapabilityInstallHint[];
}
export interface CapabilityReason { readonly code: string; readonly message: string }
export interface WorkflowCapabilityEvaluation {
  readonly status: CapabilityStatus | null;
  readonly assessment: "resolved" | "unresolved";
  readonly permission: WorkflowCapabilityInput["policy"];
  readonly reasons: readonly CapabilityReason[];
  readonly requirementsMet: boolean;
  /** Diagnostic only: this projection never grants an opt-in or changes an admission gate. */
  readonly changesAdmission: false;
  readonly optInRequired: boolean;
  readonly missingFiles: readonly { readonly artifact: WorkflowModelDependencyArtifact; readonly installCommand: readonly string[] | null }[];
  readonly evidence: { readonly witnesses: readonly CapabilityExecutionWitness[]; readonly succeeded: readonly string[]; readonly otherOutcomes: readonly string[]; readonly notComparable: readonly ExecutionMemoryObservationRow[] };
}
export interface CapabilityExecutionWitness {
  readonly row: ExecutionMemoryObservationRow;
  /** Each witness stands alone. Equal missing fields never group two configurations. */
  readonly scope: "recorded-fields-only";
  readonly matchedFields: readonly string[];
  readonly unknownFields: readonly string[];
  readonly unavailableMetrics: readonly string[];
  readonly memoryCoverage: "complete-sampled-window" | "partial";
}
const GEOMETRY = ["width", "height", "fps", "frameCount", "durationSeconds"] as const;
const RIG = ["profileId", "memoryArchitecture", "gpuName", "deviceTotalBytes", "hostTotalBytes", "swapTotalBytes", "comfyArgs", "memoryPolicy", "comfyuiVersion", "pythonVersion", "pytorchVersion", "driverVersion"] as const;
const canonical = (value: unknown) => canonicalReceiptJson(value as JsonValue);
function completeGeometry(value: Geometry): boolean {
  return GEOMETRY.every(key => typeof value[key] === "number" && Number.isFinite(value[key]) && value[key]! > 0
    && (!["width", "height", "frameCount"].includes(key) || Number.isSafeInteger(value[key])));
}
function sameGeometry(a: Geometry, b: Geometry): boolean {
  return completeGeometry(a) && completeGeometry(b) && GEOMETRY.every(key => a[key] === b[key]);
}
/** Compare known scope, retaining missing fields as missing rather than asserting null equality. */
function executionWitness(input: WorkflowCapabilityInput, row: ExecutionMemoryObservationRow): CapabilityExecutionWitness | null {
  const pkg = input.requirements.package, p = row.observation;
  if (input.requirements.dynamicAdapterSlots.length && input.requirements.selectedRunId === null) return null;
  if (row.runId !== p.runId || p.workload.source !== "receipt-bindings" || p.rig.source !== "sample" || input.rig.source !== "sample"
    || p.workload.packageId !== pkg.id || p.workload.revisionId !== pkg.revisionId
    || p.workload.modelManifestSha256 === null || p.workload.modelManifestSha256 !== input.requirements.modelManifestSha256
    || p.executedGraphSha256 === null || p.executedGraphSha256 !== p.submittedGraphSha256
    || p.window.source !== "comfy-history" || p.window.startMs === null || p.window.endMs === null) return null;
  const matchedFields = ["packageId", "revisionId", "modelManifestSha256", "submitted/executed graph parity"];
  const unknownFields: string[] = [];
  const compare = (field: string, target: unknown, recorded: unknown, required = false) => {
    const targetUnknown = target === null || target === "unknown";
    const recordedUnknown = recorded === null || recorded === "unknown";
    if (targetUnknown || recordedUnknown) {
      if (required || targetUnknown !== recordedUnknown) return false;
      unknownFields.push(field); return true; // No claim about this field is made.
    }
    if (canonical(target) !== canonical(recorded)) return false;
    matchedFields.push(field); return true;
  };
  for (const key of GEOMETRY) {
    if (!compare(`bound.${key}`, input.geometry[key], p.workload.bound[key], key === "width" || key === "height")) return null;
  }
  const classFields = new Set(["profileId", "gpuName", "memoryArchitecture", "deviceTotalBytes", "hostTotalBytes", "memoryPolicy", "comfyArgs"]);
  for (const key of RIG) if (!compare(`rig.${key}`, input.rig[key], p.rig[key], classFields.has(key))) return null;
  const memoryCoverage = p.coverage.attribution === "execution-window" && p.coverage.clockAlignment === "same-host"
    && p.coverage.continuity === "uninterrupted" && p.coverage.restartGaps === 0
    && p.coverage.failedSamples === 0 && p.coverage.truncatedSamples === 0 ? "complete-sampled-window" : "partial";
  return { row, scope: "recorded-fields-only", matchedFields, unknownFields, memoryCoverage,
    unavailableMetrics: Object.entries(p.metrics).filter(([, metric]) => metric.valueBytes === null || metric.samples === 0).map(([key]) => key) };
}
function bytes(value: number | null): string { return value === null ? "unknown" : `${value} bytes (${(value / 2 ** 30).toFixed(2)} GiB)`; }
function knownBytes(value: number | null): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }

/** Four display statuses over independent facts. No IO, policy changes, requirement inference or resource reservation. */
export function evaluateWorkflowCapability(input: WorkflowCapabilityInput): WorkflowCapabilityEvaluation {
  const r = input.requirements, pkg = r.package;
  const reasons: CapabilityReason[] = [];
  const add = (code: string, message: string) => reasons.push({ code, message });
  const seen = new Set<string>();
  const witnesses = input.evidence.flatMap(row => {
    if (seen.has(row.eventId)) return [];
    seen.add(row.eventId);
    const witness = executionWitness(input, row);
    return witness ? [witness] : [];
  });
  const succeeded = witnesses.filter(witness => witness.row.observation.outcome === "succeeded").map(witness => witness.row.eventId);
  const otherOutcomes = witnesses.filter(witness => witness.row.observation.outcome !== "succeeded").map(witness => witness.row.eventId);
  const missingFiles: { artifact: WorkflowModelDependencyArtifact; installCommand: readonly string[] | null }[] = [];
  const policyBlocked = !input.policy.packageAllowed || !input.policy.generationAllowed;
  if (policyBlocked) add("host-policy", input.policy.reason ?? "The current host policy does not permit this package; hardware size and installed files do not override it.");
  const catalogBlocked = pkg.artifactRole !== "execution" || pkg.operationalStatus !== "sovereign" || !pkg.revisionVerified || pkg.revisionId === null;
  if (catalogBlocked) add("catalog", `The package is ${pkg.operationalStatus}; its current execution revision must be verified by the catalog owner.`);
  if (r.files === null) add("files-unknown", "No exact model manifest is declared for this revision.");
  for (const artifact of r.files ?? []) {
    const rows = input.files.filter(row => row.locator === artifact.locator);
    const row = rows.length === 1 ? rows[0] : null;
    if (row?.state === "missing") {
      const hints = (input.installHints ?? []).filter(hint => hint.locator === artifact.locator && hint.sha256 === artifact.sha256
        && hint.byteLength === artifact.byteLength && hint.source === "spark-models-tsv" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(hint.group));
      const installCommand = !policyBlocked && !catalogBlocked && input.rig.profileId === "dgx-spark" && hints.length === 1
        ? ["./scripts/spark/fetch-models.sh", hints[0].group] : null;
      missingFiles.push({ artifact, installCommand });
      add("missing-file", `${artifact.locator} is absent (${artifact.byteLength} bytes).${installCommand ? " The command installs its entire locked group; model licence acceptance may be required." : " No matching host-specific installer command is established."}`);
    } else if (row?.state === "conflict" || (row?.state === "verified" && (row.sha256 !== artifact.sha256 || row.byteLength !== artifact.byteLength))) {
      add("file-conflict", `${artifact.locator} does not match this revision's pinned SHA-256 and length; an install command is not an overwrite instruction.`);
    } else if (row?.state !== "verified") add("files-unknown", `${artifact.locator}: exact current bytes are unverified${rows.length > 1 ? " (conflicting duplicate observations)" : ""}.`);
  }
  if (r.dynamicAdapterSlots.length && r.selectedRunId === null) add("adapter-unbound", `Adapter slots ${r.dynamicAdapterSlots.join(", ")} need the selected Run's registry-verified composed manifest; they are not missing static files.`);
  if (input.runtime.revisionId !== pkg.revisionId) add("runtime", "The runtime observation belongs to another or unknown revision; current runtime requirements remain unknown.");
  else if (input.runtime.state !== "verified") add("runtime", input.runtime.reason ?? "The graph's required nodes and runtime are not verified for this revision.");
  const capacity = r.capacity;
  if (!capacity || !capacity.evidenceRef.trim() || capacity.revisionId !== pkg.revisionId
    || capacity.modelManifestSha256 !== r.modelManifestSha256 || !sameGeometry(capacity.geometry, input.geometry)
    || Object.entries(capacity.rig).length !== RIG.length - 3
    || RIG.filter(key => !["deviceTotalBytes", "hostTotalBytes", "swapTotalBytes"].includes(key)).some(key => {
      const expected = capacity.rig[key as keyof typeof capacity.rig];
      return expected === null || expected === "unknown" || canonical(expected) !== canonical(input.rig[key]);
    })) {
    add("requirements-unknown", "No cited capacity requirement applies to this exact revision, model manifest, geometry and memory policy. Observed peaks and file sizes do not establish one.");
  } else {
    for (const [label, minimum, available] of [
      ["device capacity", capacity.deviceCapacityBytes, input.rig.deviceTotalBytes],
      ["host RAM capacity", capacity.hostCapacityBytes, input.rig.hostTotalBytes],
    ] as const) {
      if (!knownBytes(minimum) || !knownBytes(available)) add("requirements-unknown", `${label}: declared minimum ${bytes(minimum)}, this machine ${bytes(available)}.`);
      else if (available < minimum) add("capacity-shortfall", `${label}: requires ${bytes(minimum)}; this machine reports ${bytes(available)}. No offload policy is inferred.`);
    }
  }
  const requirementsMet = reasons.length === 0;
  const knownBlocker = policyBlocked || catalogBlocked || (input.runtime.state === "missing" && input.runtime.revisionId === pkg.revisionId)
    || reasons.some(reason => ["file-conflict", "capacity-shortfall"].includes(reason.code));
  // A successful witnessed execution does not need a fabricated minimum-capacity requirement.
  // Conversely, an absent declaration never invents a disabled state for an allowed feature.
  const status: CapabilityStatus | null = knownBlocker ? "disabled"
    : missingFiles.length > 0 ? "missing-files"
      : succeeded.length ? "measured"
        : requirementsMet && witnesses.length === 0 ? "allowed-untested" : null;
  if (succeeded.length) add("measured-evidence", `${succeeded.length} successful execution witness(es), each limited to its named recorded fields. Unknown facts remain explicit, witnesses are not grouped, and no minimum memory or artist pass is inferred.`);
  if (otherOutcomes.length) add("other-outcomes", `${otherOutcomes.length} matching failed, interrupted or unknown execution observation(s) remain visible beside successes.`);
  if (status === "allowed-untested") add("untested", "The declared checks are met, but no exact-scope execution witness is available. Off by default; an explicit opt-in owner is still required.");
  if (status === null) add("unresolved", "The current policy is unchanged. Available declarations and observations do not establish one of the four capability statuses.");
  return { status, assessment: status === null ? "unresolved" : "resolved", permission: input.policy,
    reasons, requirementsMet, changesAdmission: false, optInRequired: status === "allowed-untested", missingFiles,
    evidence: { witnesses, succeeded, otherOutcomes,
      notComparable: input.evidence.filter(row => !witnesses.some(witness => witness.row.eventId === row.eventId)) } };
}
