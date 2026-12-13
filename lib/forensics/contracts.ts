import { canonicalForensicJson, forensicHash, type ForensicJson, type ForensicJsonObject } from "./canonical";
import { forensicGpuProfileFor, isForensicGpuAnalyzer, type ForensicGpuProfile } from "./gpu-profile";
import { parseSpatialQualificationBinding, type SpatialQualificationBinding, QUALIFIED_SPATIAL_ANALYZERS } from "./spatial-repeatability";
import { parseSpatialReplayBinding, type SpatialReplayBinding } from "./spatial-replay";
import { parseOracleReconciliationDisqualification } from "./oracle-reconciliation-contracts";

export type { ForensicJson, ForensicJsonObject } from "./canonical";
export class ForensicError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status = 400, code = "invalid-forensic-request") { super(message); this.name = "ForensicError"; this.status = status; this.code = code; }
}
export const FORENSIC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const FORENSIC_SHA256 = /^[0-9a-f]{64}$/;
export type ArtifactRole = "encoded-original" | "native-decoded" | "display-proxy" | "analysis-report" | "other";
export interface ArtifactRef {
  readonly id: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly role: ArtifactRole;
  readonly storage: "originals" | "derived";
  readonly objectKey: string;
}
export interface AnalyzerRevision {
  readonly id: string;
  readonly version: string;
  readonly implementationSha256: string;
  readonly environmentSha256: string;
}
export interface ForensicCase {
  readonly schema: "forensic-case/v1";
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: "open" | "closed" | "archived";
  readonly createdAt: string;
}
export interface AcquisitionRequest {
  readonly caseId: string;
  readonly originalFilename: string;
  readonly declaredMime: string | null;
  readonly sourceMethod: "upload" | "managed-local-import" | "cockpit-control";
  readonly buildSha: string;
  readonly buildIdentity: ForensicJsonObject;
  readonly hostQualification: ForensicJsonObject;
}
export interface EvidenceItem extends AcquisitionRequest {
  readonly schema: "forensic-evidence/v1";
  readonly id: string;
  readonly original: ArtifactRef;
  readonly receivedAt: string;
}
interface ForensicResourceBudget {
  readonly ramBytes: number;
  readonly scratchBytes: number;
  readonly threads: number;
  readonly timeoutSeconds: number;
}
export type ForensicResourceLimits = ForensicResourceBudget & (
  { readonly gpu: false } | { readonly gpu: true; readonly gpuProfile: ForensicGpuProfile }
);
export interface ExperimentSpec {
  readonly schema: "forensic-experiment/v1" | "forensic-experiment/v2";
  readonly id: string;
  readonly caseId: string;
  readonly inputs: readonly { readonly evidenceId: string; readonly artifact: ArtifactRef; readonly role: string; readonly ordinal: number }[];
  readonly analyzer: AnalyzerRevision;
  readonly parameters: ForensicJsonObject;
  readonly parametersSha256: string;
  readonly resources: ForensicResourceLimits;
  readonly createdAt: string;
  readonly specSha256: string;
  readonly qualification?: SpatialQualificationBinding;
  readonly qualificationAmendment?: SpatialReplayBinding;
}
export type AttemptStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "refused" | "interrupted";
export interface ExperimentAttempt {
  readonly schema: "forensic-attempt/v1";
  readonly id: string;
  readonly experimentId: string;
  readonly caseId: string;
  readonly jobId: string;
  readonly status: AttemptStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly details: ForensicJsonObject;
}
export type Finding = {
  readonly id: string;
  readonly kind: "observation" | "measurement" | "inference" | "hypothesis" | "unknown";
  readonly name: string;
  readonly value: ForensicJson;
  readonly unit: string | null;
  readonly method: string;
  readonly scope: ForensicJsonObject;
  readonly supportingEvidence: readonly string[];
  readonly contradictingEvidence: readonly string[];
  readonly limitations: readonly string[];
};
export interface Derivation {
  readonly schema: "forensic-derivation/v1";
  readonly id: string;
  readonly caseId: string;
  readonly evidenceId: string;
  readonly experimentId: string;
  readonly attemptId: string;
  readonly analyzer: AnalyzerRevision;
  readonly parametersSha256: string;
  readonly parents: readonly ArtifactRef[];
  readonly output: ArtifactRef;
  readonly outputName: string;
  readonly createdAt: string;
}
export interface ForensicReceiptMaterial {
  readonly schema: "forensic-receipt/v1";
  readonly id: string;
  readonly caseId: string;
  readonly experimentId: string;
  readonly attemptId: string;
  readonly specSha256: string;
  readonly inputs: readonly ArtifactRef[];
  readonly analyzer: AnalyzerRevision;
  readonly environmentSha256: string;
  readonly execution: ForensicJsonObject;
  readonly outputs: readonly ArtifactRef[];
  readonly findings: readonly Finding[];
  readonly limitations: readonly string[];
  readonly completion: "complete" | "partial" | "failed";
  readonly sealedAt: string;
}
export interface ForensicReceipt extends ForensicReceiptMaterial { readonly receiptSha256: string }
export interface ForensicAuditEvent {
  readonly id: string;
  readonly caseId: string;
  readonly kind: "case-created" | "evidence-acquired" | "experiment-created" | "experiment-admitted" | "experiment-refused" | "attempt-started" | "attempt-completed" | "attempt-failed" | "attempt-cancelled" | "output-adopted" | "receipt-sealed" | "export-created" | "human-note" | "supersession" | "acquisition-failed" | "camera-admitted" | "oracle-reconciliation-published" | "oracle-stage-authority-bound" | "oracle-reconciliation-disqualified";
  readonly actor: string;
  readonly at: string;
  readonly subjectId: string;
  readonly details: ForensicJsonObject;
}

function fail(message: string): never { throw new ForensicError(message); }
export function forensicRecord(value: unknown, keys: readonly string[], what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${what} must be an object.`);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join("\0") !== [...keys].sort().join("\0")) fail(`${what} has missing or unknown fields.`);
  return record;
}
export function forensicId(value: unknown): asserts value is string { if (typeof value !== "string" || !FORENSIC_ID.test(value)) fail("Expected a canonical forensic UUID."); }
export function forensicSha(value: unknown): asserts value is string { if (typeof value !== "string" || !FORENSIC_SHA256.test(value)) fail("Expected a full SHA-256."); }
function text(value: unknown, maximum = 4096, empty = false): asserts value is string {
  if (typeof value !== "string" || (!empty && !value.trim()) || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail("Invalid forensic text.");
}
function time(value: unknown): asserts value is string { text(value, 40); if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail("Expected an ISO UTC timestamp."); }
function integer(value: unknown, maximum = Number.MAX_SAFE_INTEGER, minimum = 0): asserts value is number { if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) fail("Integer outside forensic limits."); }
function choice(value: unknown, choices: readonly unknown[]): void { if (!choices.includes(value)) fail("Unsupported forensic enum value."); }
function list(value: unknown, max = 4096): asserts value is unknown[] { if (!Array.isArray(value) || value.length > max) fail("Forensic list exceeds its limit."); }
function strings(value: unknown): void { list(value, 1024); value.forEach((entry) => text(entry)); }
export function forensicJsonObject(value: unknown): asserts value is ForensicJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected a forensic JSON object.");
  try { if (Buffer.byteLength(canonicalForensicJson(value)) > 4 * 1024 * 1024) fail("Forensic JSON exceeds 4 MiB."); } catch (error) { if (error instanceof ForensicError) throw error; fail(String(error)); }
}
export function parseArtifactRef(value: unknown): ArtifactRef {
  const r = forensicRecord(value, ["id", "sha256", "byteLength", "role", "storage", "objectKey"], "Artifact");
  forensicId(r.id); forensicSha(r.sha256); integer(r.byteLength); choice(r.role, ["encoded-original", "native-decoded", "display-proxy", "analysis-report", "other"]);
  choice(r.storage, ["originals", "derived"]); if (r.objectKey !== r.sha256 || (r.storage === "originals") !== (r.role === "encoded-original")) fail("Artifact storage identity disagrees with its role.");
  return structuredClone(value) as ArtifactRef;
}
export function parseAnalyzerRevision(value: unknown): AnalyzerRevision {
  const r = forensicRecord(value, ["id", "version", "implementationSha256", "environmentSha256"], "Analyzer");
  text(r.id, 100); if (!/^[a-z][a-z0-9-]*$/.test(r.id)) fail("Invalid analyzer identifier."); text(r.version, 100); forensicSha(r.implementationSha256); forensicSha(r.environmentSha256);
  return structuredClone(value) as AnalyzerRevision;
}
export function parseForensicCase(value: unknown): ForensicCase {
  const r = forensicRecord(value, ["schema", "id", "title", "description", "status", "createdAt"], "Case");
  choice(r.schema, ["forensic-case/v1"]); forensicId(r.id); text(r.title, 200); text(r.description, 16000, true); choice(r.status, ["open", "closed", "archived"]); time(r.createdAt);
  return structuredClone(value) as ForensicCase;
}
export function parseAcquisitionRequest(value: unknown): AcquisitionRequest {
  const r = forensicRecord(value, ["caseId", "originalFilename", "declaredMime", "sourceMethod", "buildSha", "buildIdentity", "hostQualification"], "Acquisition");
  forensicId(r.caseId); text(r.originalFilename, 1024); if (r.declaredMime !== null) text(r.declaredMime, 200); choice(r.sourceMethod, ["upload", "managed-local-import", "cockpit-control"]);
  forensicSha(r.buildSha); forensicJsonObject(r.buildIdentity); if (forensicHash(r.buildIdentity) !== r.buildSha) fail("Application build identity hash differs."); forensicJsonObject(r.hostQualification);
  return structuredClone(value) as AcquisitionRequest;
}
export function parseEvidenceItem(value: unknown): EvidenceItem {
  const r = forensicRecord(value, ["schema", "id", "original", "receivedAt", "caseId", "originalFilename", "declaredMime", "sourceMethod", "buildSha", "buildIdentity", "hostQualification"], "Evidence");
  choice(r.schema, ["forensic-evidence/v1"]); forensicId(r.id); time(r.receivedAt); const original = parseArtifactRef(r.original); if (original.storage !== "originals") fail("Evidence requires encoded original bytes.");
  const { schema: _schema, id: _id, original: _original, receivedAt: _receivedAt, ...request } = r; parseAcquisitionRequest(request);
  return structuredClone(value) as EvidenceItem;
}
export function parseExperimentSpec(value: unknown): ExperimentSpec {
  const qualified = !!value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, "qualification");
  const amended = !!value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, "qualificationAmendment");
  const r = forensicRecord(value, ["schema", "id", "caseId", "inputs", "analyzer", "parameters", "parametersSha256", "resources", "createdAt", "specSha256", ...(qualified ? ["qualification"] : []), ...(amended ? ["qualificationAmendment"] : [])], "Experiment");
  choice(r.schema, ["forensic-experiment/v1", "forensic-experiment/v2"]); forensicId(r.id); forensicId(r.caseId); time(r.createdAt); const analyzer = parseAnalyzerRevision(r.analyzer); forensicJsonObject(r.parameters); forensicSha(r.parametersSha256);
  if (qualified) {
    if (!(QUALIFIED_SPATIAL_ANALYZERS as readonly string[]).includes(analyzer.id)) fail("Qualification binding is only valid for a spatial experiment.");
    try { parseSpatialQualificationBinding(r.qualification); } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
  }
  if (amended) {
    if (!qualified || !["gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency"].includes(analyzer.id)) fail("Replay amendment requires the original scene qualification binding.");
    try { parseSpatialReplayBinding(r.qualificationAmendment); } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
  }
  if (forensicHash(r.parameters) !== r.parametersSha256) fail("Experiment parameter hash differs.");
  list(r.inputs, 256); if (!r.inputs.length) fail("An experiment requires evidence.");
  r.inputs.forEach((v, ordinal) => { const input = forensicRecord(v, ["evidenceId", "artifact", "role", "ordinal"], "Experiment input"); forensicId(input.evidenceId); parseArtifactRef(input.artifact); text(input.role, 100); if (input.ordinal !== ordinal) fail("Input order is not canonical."); });
  const gpu = r.schema === "forensic-experiment/v2";
  const resource = forensicRecord(r.resources, ["ramBytes", "scratchBytes", "threads", "timeoutSeconds", "gpu", ...(gpu ? ["gpuProfile"] : [])], "Resources");
  // The governed reconstruction (#18) alone has a three-hour, 1 GiB-scratch tuple; every other experiment keeps its bounds.
  const reconstruction = analyzer.id === "gaussian-reconstruction";
  // learned-geometry (DA3-BASE) has its own profile and a ten-minute, 512 MiB-scratch tuple (owner-approved caps).
  const learned = analyzer.id === "learned-geometry";
  integer(resource.ramBytes, 128 * 1024 ** 3, 1); integer(resource.scratchBytes, 64 * 1024 ** 3, 1); integer(resource.threads, 64, 1); integer(resource.timeoutSeconds, reconstruction ? 10800 : 3600, 1); choice(resource.gpu, [gpu]);
  if (gpu !== isForensicGpuAnalyzer(analyzer.id)) fail("GPU analyzer and experiment schema disagree.");
  if (gpu && (canonicalForensicJson(resource.gpuProfile) !== canonicalForensicJson(forensicGpuProfileFor(analyzer.id))
    || resource.ramBytes !== 17179869184 || resource.scratchBytes !== (reconstruction ? 1073741824 : learned ? 536870912 : 268435456) || resource.threads !== 2
    || resource.timeoutSeconds !== (reconstruction ? 10800 : learned ? 600 : analyzer.id === "gaussian-train" ? 1800 : analyzer.id === "spatial-render" ? 300 : 120))) fail("GPU resources differ from the closed spatial profile.");
  forensicSha(r.specSha256); const { specSha256, ...material } = r; if (forensicHash(material) !== specSha256) fail("Experiment specification hash differs.");
  return structuredClone(value) as ExperimentSpec;
}
export function parseExperimentAttempt(value: unknown): ExperimentAttempt {
  const r = forensicRecord(value, ["schema", "id", "experimentId", "caseId", "jobId", "status", "createdAt", "updatedAt", "details"], "Attempt");
  choice(r.schema, ["forensic-attempt/v1"]); [r.id, r.experimentId, r.caseId, r.jobId].forEach(forensicId); choice(r.status, ["queued", "running", "succeeded", "failed", "cancelled", "refused", "interrupted"]); time(r.createdAt); time(r.updatedAt); forensicJsonObject(r.details);
  return structuredClone(value) as ExperimentAttempt;
}
export function parseFinding(value: unknown): Finding {
  const r = forensicRecord(value, ["id", "kind", "name", "value", "unit", "method", "scope", "supportingEvidence", "contradictingEvidence", "limitations"], "Finding");
  text(r.id, 200); choice(r.kind, ["observation", "measurement", "inference", "hypothesis", "unknown"]); text(r.name, 300); canonicalForensicJson(r.value); if (r.unit !== null) text(r.unit, 100); text(r.method, 500); forensicJsonObject(r.scope); strings(r.supportingEvidence); strings(r.contradictingEvidence); strings(r.limitations);
  if (r.kind === "measurement") {
    if (r.unit === null || typeof r.value !== "number" || !Number.isFinite(r.value)) fail("Measurements require a finite scalar and explicit units (including count or ratio).");
  }
  if (r.kind === "unknown" && (typeof r.value !== "string" || !r.value.trim())) fail("Unknown findings require an explicit reason.");
  if (r.kind === "inference" || r.kind === "hypothesis") {
    strings(r.scope.assumptions);
    if (!(r.scope.assumptions as unknown[]).length) fail("Interpretations must state their assumptions.");
  }
  return structuredClone(value) as Finding;
}
export function parseDerivation(value: unknown): Derivation {
  const r = forensicRecord(value, ["schema", "id", "caseId", "evidenceId", "experimentId", "attemptId", "analyzer", "parametersSha256", "parents", "output", "outputName", "createdAt"], "Derivation");
  choice(r.schema, ["forensic-derivation/v1"]); [r.id, r.caseId, r.evidenceId, r.experimentId, r.attemptId].forEach(forensicId); parseAnalyzerRevision(r.analyzer); forensicSha(r.parametersSha256); list(r.parents, 256); if (!r.parents.length) fail("A derivation requires parents."); r.parents.forEach(parseArtifactRef); const output = parseArtifactRef(r.output); if (output.storage !== "derived") fail("Derived output cannot be an original."); time(r.createdAt);
  text(r.outputName, 181); if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(r.outputName) || r.outputName.includes("..")) fail("Invalid derived output name.");
  return structuredClone(value) as Derivation;
}
export function parseForensicReceipt(value: unknown): ForensicReceipt {
  const r = forensicRecord(value, ["schema", "id", "caseId", "experimentId", "attemptId", "specSha256", "inputs", "analyzer", "environmentSha256", "execution", "outputs", "findings", "limitations", "completion", "sealedAt", "receiptSha256"], "Receipt");
  choice(r.schema, ["forensic-receipt/v1"]); [r.id, r.caseId, r.experimentId, r.attemptId].forEach(forensicId); forensicSha(r.specSha256); parseAnalyzerRevision(r.analyzer); forensicSha(r.environmentSha256); forensicJsonObject(r.execution);
  list(r.inputs, 256); r.inputs.forEach(parseArtifactRef); list(r.outputs, 4096); r.outputs.forEach(parseArtifactRef); list(r.findings, 4096); r.findings.forEach(parseFinding); strings(r.limitations); choice(r.completion, ["complete", "partial", "failed"]); time(r.sealedAt); forensicSha(r.receiptSha256);
  const { receiptSha256, ...material } = r; if (forensicHash(material) !== receiptSha256) fail("Forensic receipt hash differs.");
  return structuredClone(value) as ForensicReceipt;
}
export function parseForensicAudit(value: unknown): ForensicAuditEvent {
  const r = forensicRecord(value, ["id", "caseId", "kind", "actor", "at", "subjectId", "details"], "Audit event");
  [r.id, r.caseId, r.subjectId].forEach(forensicId); text(r.actor, 200); time(r.at); forensicJsonObject(r.details);
  choice(r.kind, ["case-created", "evidence-acquired", "experiment-created", "experiment-admitted", "experiment-refused", "attempt-started", "attempt-completed", "attempt-failed", "attempt-cancelled", "output-adopted", "receipt-sealed", "export-created", "human-note", "supersession", "acquisition-failed", "camera-admitted", "oracle-reconciliation-published", "oracle-stage-authority-bound", "oracle-reconciliation-disqualified"]);
  if (r.kind === "oracle-reconciliation-disqualified") {
    const d = parseOracleReconciliationDisqualification(r.details);
    if (d.id !== r.id || d.caseId !== r.caseId || d.createdAt !== r.at || d.authority.id !== r.subjectId) fail("Oracle disqualification audit identity differs.");
  } else if (r.kind === "oracle-reconciliation-published" || r.kind === "oracle-stage-authority-bound") {
    const fields = r.kind === "oracle-reconciliation-published" ? ["authorityId", "authoritySha256", "intentSha256", "isolated"] : ["authorityId", "authoritySha256", "bindingId", "bindingSha256", "isolated"];
    const d = forensicRecord(r.details, fields, "Oracle authority audit");
    forensicId(d.authorityId); forensicSha(d.authoritySha256);
    if (d.isolated !== true) fail("This oracle store milestone is isolated only.");
    if (r.kind === "oracle-reconciliation-published") { forensicSha(d.intentSha256); if (r.subjectId !== d.authorityId) fail("Oracle publication audit subject differs."); }
    else { forensicId(d.bindingId); forensicSha(d.bindingSha256); if (r.subjectId !== d.bindingId) fail("Oracle child audit subject differs."); }
  }
  return structuredClone(value) as ForensicAuditEvent;
}
