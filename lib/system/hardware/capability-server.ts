import "server-only";
import { getObjectInfo, readComfyMemoryStatsSnapshot } from "@/lib/comfy/client";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { assertCompiledModelManifest } from "@/lib/comfy/workflow-adapter-overlay";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { executionMemoryEventKey } from "@/lib/receipts/execution-memory";
import type { ExecutionMemoryObservationRow } from "@/lib/receipts/execution-memory-observations";
import { executionMemoryRig } from "@/lib/projects/workflow-execution-memory-server";
import { readLabEngines } from "@/lib/lab/lab-engines-server";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { declareWorkflowCapability, evaluateWorkflowCapability, type WorkflowCapabilityEvaluation, type WorkflowCapabilityRequirements } from "./capability-requirements";

export interface SelectedRunCapabilityReport {
  readonly version: 1;
  readonly packageId: string;
  readonly runId: string;
  readonly readAt: string;
  readonly status: "available" | "unavailable";
  readonly reason: string | null;
  readonly revisionId: string | null;
  readonly modelManifestSha256: string | null;
  readonly adapterFiles: readonly { readonly locator: string; readonly sha256: string; readonly byteLength: number }[];
  /** One independent evaluation per recorded memory event; never select a latest truth. */
  readonly observations: readonly { readonly eventId: string; readonly evaluation: WorkflowCapabilityEvaluation }[];
  readonly limits: readonly string[];
}
export interface SelectedRunCapabilityDependencies {
  source: typeof readWorkflowCatalogSource;
  receipt: typeof readGenerationReceipt;
  engines: typeof readLabEngines;
  stats: typeof readComfyMemoryStatsSnapshot;
  objectInfo: typeof getObjectInfo;
  policy: typeof currentRuntimePolicy;
  now: () => Date;
}
const DEFAULTS: SelectedRunCapabilityDependencies = {
  source: readWorkflowCatalogSource, receipt: readGenerationReceipt, engines: readLabEngines,
  stats: readComfyMemoryStatsSnapshot, objectInfo: getObjectInfo, policy: currentRuntimePolicy, now: () => new Date(),
};
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
/** A capability query the validator refuses; its message is written for the person asking. */
export class SelectedRunCapabilityQueryError extends Error {
  constructor(message: string) { super(message); this.name = "SelectedRunCapabilityQueryError"; }
}
export function validateSelectedRunCapabilityQuery(packageId: string, runId: string): void {
  if (!/^[a-z0-9][a-z0-9-]{0,255}$/.test(packageId) || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(runId)) throw new SelectedRunCapabilityQueryError("A package id and one exact Run UUID are required.");
}
/** Explicit read for Engines or Doctor. No model hash, install, compile/admission, registry write or worker call. */
export async function readSelectedRunCapability(packageId: string, runId: string, overrides: Partial<SelectedRunCapabilityDependencies> = {}): Promise<SelectedRunCapabilityReport> {
  validateSelectedRunCapabilityQuery(packageId, runId);
  const d = { ...DEFAULTS, ...overrides };
  const empty: SelectedRunCapabilityReport = { version: 1, packageId, runId, readAt: d.now().toISOString(), status: "unavailable", reason: null,
    revisionId: null, modelManifestSha256: null, adapterFiles: [], observations: [], limits: [
      "Historical successful execution is separate from current file integrity and admission.",
      "Current filename listings do not reverify SHA-256; the existing worker rechecks exact bytes and adapter state before execution.",
      "No minimum capacity is inferred, no configuration is grouped by missing facts, and current controls and host policy are unchanged.",
    ] };
  try {
    const source = await d.source(packageId);
    const receipt = d.receipt(runId);
    if (receipt.status !== "available" || receipt.runId !== runId || receipt.run?.id !== runId) throw new Error(receipt.message ?? "The selected Run has no verified receipt.");
    const revisionId = `${packageId}@sha256:${source.rawSha256}`;
    const packageEvents = receipt.history.filter(event => event.link === "workflow-package" && event.state === "present");
    const packagePayloads = packageEvents.map(event => object(event.payload)).filter(payload => payload?.packageId === packageId && payload?.revisionId === revisionId);
    if (!packagePayloads.length || packageEvents.length !== packagePayloads.length) throw new Error("The selected receipt package/revision differs from the current verified catalog revision.");
    const first = packagePayloads[0]!;
    if (packagePayloads.some(payload => stableJsonSha256(payload?.modelManifest) !== stableJsonSha256(first.modelManifest))) throw new Error("The selected receipt has conflicting model manifests.");
    const sourceGraph = object(object(source.parsed)?.workflow ?? source.parsed);
    const submitted = receipt.history.filter(event => event.link === "submitted-graph" && event.state === "present").map(event => object(event.payload));
    if (!sourceGraph || submitted.length !== 1 || !object(submitted[0]?.graph)) throw new Error("The selected receipt does not name one accepted submitted graph.");
    const modelManifest = assertCompiledModelManifest(first.modelManifest, {
      sourceWorkflow: sourceGraph, workflow: object(submitted[0]!.graph)!, adapterSlots: source.manifest.adapterSlots ?? [],
    });
    const adapterNodes = new Set((source.manifest.adapterSlots ?? []).map(slot => slot.nodeId));
    const baseArtifacts = modelManifest.artifacts.filter(artifact => !artifact.uses.some(use => adapterNodes.has(use.nodeId)));
    if (stableJsonSha256({ version: modelManifest.version, artifacts: baseArtifacts }) !== source.modelManifest?.manifestSha256) throw new Error("The selected Run's base model pins differ from the current catalog; no dependency is substituted.");
    const adapterFiles = modelManifest.artifacts.filter(artifact => artifact.uses.some(use => adapterNodes.has(use.nodeId))).map(({ locator, sha256, byteLength }) => ({ locator, sha256, byteLength }));
    const observations = receipt.memoryObservations ?? [];
    if (!observations.length) return { ...empty, status: "available", revisionId, modelManifestSha256: modelManifest.manifestSha256,
      adapterFiles, reason: "No recorded memory observation for this Run; nothing was backfilled." };
    const [engines, snapshot, nodeInfo] = await Promise.all([d.engines(), d.stats(), d.objectInfo()]);
    const policy = d.policy();
    if (engines.host.profileId !== policy.id) throw new Error("Hardware policy changed during this read; read again.");
    const entry = engines.packages.find(row => row.id === packageId);
    if (!entry) throw new Error("The current Engines inventory does not contain this package.");
    const rig = executionMemoryRig(snapshot, policy.id);
    const artifact: WorkflowCapabilityRequirements["package"] = { id: packageId, revisionId,
      artifactRole: source.manifest.artifactRole, operationalStatus: source.manifest.operationalStatus,
      revisionVerified: true, modelManifest: source.modelManifest, adapterSlots: source.manifest.adapterSlots };
    const requirements = declareWorkflowCapability(artifact, null, { runId, modelManifest });
    const listed = new Map(entry.weights.map(row => [row.locator, row.installed]));
    // A selected adapter is absent from static package weights. The Engines listing's complete model-folder map owns its presence too.
    for (const artifact of modelManifest.artifacts) {
      const slash = artifact.locator.indexOf("/"), folder = artifact.locator.slice(0, slash), filename = artifact.locator.slice(slash + 1);
      if (Object.hasOwn(engines.modelFolders, folder)) listed.set(artifact.locator, engines.modelFolders[folder].includes(filename));
    }
    const requiredClasses = [...new Set(Object.values(object(submitted[0]!.graph)!).flatMap(node => {
      const name = object(node)?.class_type; return typeof name === "string" ? [name] : [];
    }))];
    const missingNodes = nodeInfo ? requiredClasses.filter(name => !Object.hasOwn(nodeInfo, name)) : [];
    const runtime = { revisionId, state: missingNodes.length ? "missing" as const : "unknown" as const,
      reason: missingNodes.length ? `Current ComfyUI is missing node classes: ${missingNodes.join(", ")}.`
        : nodeInfo ? "Node names are reported present; this read does not execute the graph or certify its full runtime."
          : "ComfyUI node availability is unknown." };
    const rows: ExecutionMemoryObservationRow[] = observations.flatMap(observation => {
      const key = executionMemoryEventKey(observation);
      const event = receipt.history.find(candidate => candidate.link === "measurements" && candidate.state === "present" && candidate.eventKey === key);
      if (!event || observation.workload.modelManifestSha256 !== modelManifest.manifestSha256) return [];
      return [{ eventId: event.eventId, eventKey: event.eventKey, sequence: event.sequence, recordedAt: event.recordedAt,
        runId, runStatus: receipt.run?.status ?? null, recordedFactsForRun: observations.length, observation }];
    });
    if (rows.length !== observations.length) throw new Error("Memory observations do not share the verified selected Run manifest.");
    return { ...empty, status: "available", revisionId, modelManifestSha256: modelManifest.manifestSha256,
      adapterFiles,
      observations: rows.map(row => ({ eventId: row.eventId, evaluation: evaluateWorkflowCapability({
        requirements, rig, geometry: row.observation.workload.bound,
        policy: { packageAllowed: entry.offeredHere, generationAllowed: policy.generationQualified,
          reason: !entry.offeredHere ? entry.offHostReason ?? entry.hostPolicyReason : !policy.generationQualified ? "The current runtime policy does not qualify generation on this host." : null },
        files: modelManifest.artifacts.map(artifact => ({ locator: artifact.locator, state: listed.get(artifact.locator) === false ? "missing" : "unknown", sha256: null, byteLength: null })),
        runtime, evidence: [row], installHints: engines.modelsTsv.map(model => ({ source: "spark-models-tsv", locator: `${model.folder}/${model.filename}`,
          sha256: model.sha256, byteLength: model.byteLength, group: model.group })),
      }) })),
    };
  } catch (error) { return { ...empty, reason: error instanceof Error ? error.message : "Capability inspection is unavailable." }; }
}
