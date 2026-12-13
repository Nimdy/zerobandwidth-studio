import "server-only";
import { canonicalForensicJson, forensicHash, forensicByteHash } from "./canonical";
import { ForensicError, forensicId, forensicSha, parseExperimentSpec, parseForensicReceipt, parseDerivation, type ArtifactRef } from "./contracts";
import { ORACLE_RECONCILIATION_CHECKS } from "./oracle-reconciliation-contracts";

export type OracleAssessmentVerdict = "ELIGIBLE IN PRINCIPLE" | "NOT ELIGIBLE" | "INSUFFICIENT EVIDENCE" | "CONFLICTED";
export type OracleProofStatus = "PASS" | "FAIL" | "UNKNOWN" | "CONFLICT";
export interface OracleAssessmentCheck { readonly name: string; readonly status: OracleProofStatus; readonly reason: string }
export function classifyOracleReconciliationChecks(checks: readonly OracleAssessmentCheck[]): OracleAssessmentVerdict {
  const required = new Set<string>(ORACLE_RECONCILIATION_CHECKS);
  requireProof(new Set(checks.map(c => c.name)).size === checks.length && checks.every(c => required.has(c.name) && ["PASS", "FAIL", "UNKNOWN", "CONFLICT"].includes(c.status)), "Unknown, duplicate or unsupported reconciliation check.");
  if (checks.some(c => c.status === "CONFLICT")) return "CONFLICTED";
  if (checks.some(c => c.status === "FAIL")) return "NOT ELIGIBLE";
  if (checks.length !== required.size || checks.some(c => c.status === "UNKNOWN")) return "INSUFFICIENT EVIDENCE";
  return "ELIGIBLE IN PRINCIPLE";
}
export interface OracleConflictSubject {
  readonly caseId: string; readonly scientificExperimentId: string;
  readonly originalAttemptId: string; readonly trainingSpecId: string;
}
export interface OracleConflictHistory {
  readonly experiments: readonly { readonly id: string; readonly caseId: string; readonly parameters: Record<string, unknown> }[];
  readonly attempts: readonly { readonly id: string; readonly experimentId: string; readonly jobId: string }[];
  readonly serviceRows: readonly { readonly attemptId: string; readonly request: { readonly parameters: Record<string, unknown> } }[];
  readonly jobs: readonly { readonly id: string; readonly resourceId: string; readonly payload: Record<string, unknown> }[];
}
function object(value: unknown): Record<string, unknown> {
  requireProof(!!value && typeof value === "object" && !Array.isArray(value), "Missing structured reconciliation evidence.");
  return value as Record<string, unknown>;
}

/** The conflict key is scientific experiment + train/oracle/repeat0, not a
 * generation or content hash. A cancelled or never-launched retry still counts. */
export function inspectOracleReconciliationConflicts(subject: OracleConflictSubject, history: OracleConflictHistory) {
  const conflicts: string[] = [], missing: string[] = [];
  Object.values(subject).forEach(forensicId);
  canonicalForensicJson(history);
  const h = object(history);
  requireProof(Object.keys(h).length === 4 && ["experiments", "attempts", "serviceRows", "jobs"].every(k => Array.isArray(h[k])), "Missing or unsupported conflict-history collections.");
  const typedParameters = (parameters: unknown): Record<string, unknown> => {
    const p = object(parameters);
    if (!Object.prototype.hasOwnProperty.call(p, "oracleInit")) return p;
    const b = object(p.oracleInit), stage = b.stage;
    requireProof(["preflight", "train", "render", "evaluate", "consistency"].includes(String(stage)) && ["baseline", "oracle"].includes(String(b.arm)) && (b.repeatIndex === 0 || b.repeatIndex === 1), "Malformed oracle history stage/arm/repeat.");
    const expectedKeys = ["experimentId", "freezeSha256", "stage", "arm", "repeatIndex", ...(["train", "preflight"].includes(String(stage)) ? [] : ["checkpoint"])];
    requireProof(Object.keys(b).length === expectedKeys.length && expectedKeys.every(k => Object.prototype.hasOwnProperty.call(b, k)), "Malformed closed oracle history binding.");
    forensicId(b.experimentId); forensicSha(b.freezeSha256);
    requireProof((b.arm !== "baseline" || b.repeatIndex === 0) && (stage !== "preflight" || b.arm === "oracle") && (["preflight", "train"].includes(String(stage)) || b.checkpoint === 1000), "Unsupported oracle history execution tuple.");
    return p;
  };
  const identities = (rows: readonly unknown[], key: string) => {
    const ids = rows.map(value => { const r = object(value); forensicId(r[key]); return r[key]; });
    requireProof(new Set(ids).size === ids.length, `Duplicate conflict-history ${key}.`);
  };
  identities(history.experiments, "id"); identities(history.attempts, "id"); identities(history.serviceRows, "attemptId"); identities(history.jobs, "id");
  for (const value of history.experiments) { const e = object(value); forensicId(e.caseId); typedParameters(e.parameters); }
  for (const value of history.attempts) { const a = object(value); forensicId(a.experimentId); forensicId(a.jobId); if ("caseId" in a) forensicId(a.caseId); }
  for (const value of history.serviceRows) { const r = object(value), request = object(r.request); typedParameters(request.parameters); if ("attemptId" in request) requireProof(request.attemptId === r.attemptId, "Raw conflict-history attempt mismatch."); }
  for (const value of history.jobs) { const j = object(value), payload = object(j.payload); forensicId(j.resourceId); forensicId(payload.experimentId); forensicId(payload.attemptId); if ("parameters" in payload) typedParameters(payload.parameters); }
  // A capture with orphan controller rows cannot establish absence of a retry.
  // Queued/cancelled jobs need no raw Service row, but their spec/attempt joins
  // must still be available before the protected tuple can be classified.
  const capturedSpecs = new Map(history.experiments.map(s => [s.id, s]));
  const capturedAttempts = new Map(history.attempts.map(a => [a.id, a]));
  const capturedJobs = new Map(history.jobs.map(j => [j.id, j]));
  for (const a of history.attempts) {
    if (!capturedSpecs.has(a.experimentId)) missing.push(`attempt-spec-not-in-history:${a.id}`);
    if (!capturedJobs.has(a.jobId)) missing.push(`attempt-job-not-in-history:${a.id}`);
  }
  for (const j of history.jobs) {
    const s = capturedSpecs.get(String(j.payload.experimentId)), a = capturedAttempts.get(String(j.payload.attemptId));
    if (!s) missing.push(`job-spec-not-in-history:${j.id}`);
    if (!a) missing.push(`job-attempt-not-in-history:${j.id}`);
    if (a) requireProof(a.jobId === j.id && j.resourceId === a.id && a.experimentId === j.payload.experimentId, "Captured job/attempt ownership differs.");
    if (s && a && "caseId" in a) requireProof(a.caseId === s.caseId, "Captured attempt/specification case differs.");
    if (s && "caseId" in j.payload) requireProof(j.payload.caseId === s.caseId, "Captured job/specification case differs.");
    if (s && "parameters" in j.payload) requireProof(same(j.payload.parameters, s.parameters), "Captured job/specification parameters differ.");
  }
  const sameTuple = (parameters: Record<string, unknown>) => {
    const b = parameters.oracleInit;
    if (!b) return false; // Every present binding has already passed the closed validator.
    const r = b as Record<string, unknown>;
    return r.experimentId === subject.scientificExperimentId && r.stage === "train" && r.arm === "oracle" && r.repeatIndex === 0;
  };
  const specs = history.experiments.filter(e => sameTuple(e.parameters));
  if (!specs.some(e => e.id === subject.trainingSpecId && e.caseId === subject.caseId)) missing.push("original-training-spec-not-in-history");
  for (const s of specs) if (s.id !== subject.trainingSpecId || s.caseId !== subject.caseId) conflicts.push(`training-spec:${s.id}`);
  const specIds = new Set(specs.map(s => s.id));
  const attempts = history.attempts.filter(a => specIds.has(a.experimentId));
  if (!attempts.some(a => a.id === subject.originalAttemptId && a.experimentId === subject.trainingSpecId)) missing.push("original-attempt-not-in-history");
  for (const a of attempts) if (a.id !== subject.originalAttemptId || a.experimentId !== subject.trainingSpecId || ("caseId" in a && a.caseId !== subject.caseId)) conflicts.push(`attempt:${a.id}`);
  const raw = history.serviceRows.filter(r => sameTuple(r.request.parameters));
  if (!raw.some(r => r.attemptId === subject.originalAttemptId)) missing.push("original-service-row-not-in-history");
  for (const r of raw) if (r.attemptId !== subject.originalAttemptId) conflicts.push(`service-attempt:${r.attemptId}`);
  const jobs = history.jobs.filter(j => specIds.has(String(j.payload.experimentId)) || j.resourceId === subject.originalAttemptId || j.payload.attemptId === subject.originalAttemptId);
  const original = attempts.find(a => a.id === subject.originalAttemptId);
  if (!original || !jobs.some(j => j.id === original.jobId && j.resourceId === original.id && j.payload.attemptId === original.id && j.payload.experimentId === subject.trainingSpecId)) missing.push("original-job-not-in-history");
  for (const j of jobs) if (j.id !== original?.jobId || j.resourceId !== subject.originalAttemptId || j.payload.attemptId !== subject.originalAttemptId || j.payload.experimentId !== subject.trainingSpecId) conflicts.push(`job:${j.id}`);
  return { status: conflicts.length ? "CONFLICT" : missing.length ? "UNKNOWN" : "PASS", conflicts, missing,
    historySha256: forensicHash(history), scope: "Captured O0 logical retry conflicts only; the separate original-prefix proof governs other stage progress. No claim about future admissions." };
}

/** Exact frozen producer closure, including evidence logs; no selected-checkpoint shortcut. */
export const ORACLE_RECONCILIATION_OUTPUTS = [
  "candidate-analyzer-config.json", "candidate-bootstrap.stderr", "candidate-bootstrap.stdout",
  "candidate-connect-syscalls.strace", "candidate-helper.stderr", "candidate-helper.stdout",
  "candidate-resources.jsonl", "candidate-runtime.json", "candidate-stdio-origin.json",
  "candidate-terminal-status.json", "candidate-trace.stderr", "candidate-trace.stdout",
  "checkpoint-000500.json", "checkpoint-001000.json", "command-01.stderr", "command-01.stdout",
  "gaussians-000500.npz", "gaussians-001000.npz", "initial.npz", "optimizer-000500.npz", "optimizer-001000.npz",
  "oracle-init-arrays.npz", ...Array.from({ length: 10 }, (_, i) => `oracle-init-observations-${String(i).padStart(2, "0")}.json`),
  "oracle-init-training.json", "oracle-init-witness.json", "preview-000500.json", "preview-001000.json",
  "rng-000500.npz", "rng-001000.npz", "spatial-observations.jsonl", "spatial-request.json",
  "spatial-workload-binding.json", "spatial-workload-proof.json", "state-000500.json", "state-001000.json",
  "state.json", "training-history.json",
] as const;

export interface OracleOutputEvidence {
  readonly spec: unknown; readonly receipt: unknown; readonly derivations: readonly unknown[];
  readonly manifest: { readonly attemptId: string; readonly specSha256: string; readonly completion: string;
    readonly outputs: readonly { readonly basename: string; readonly role: string; readonly sha256: string; readonly byteLength: number }[] };
}
export interface OracleOutputReaders {
  readonly readRaw: (basename: string, expected: { readonly sha256: string; readonly byteLength: number }) => Promise<Uint8Array>;
  readonly readAdopted: (artifact: ArtifactRef) => Promise<Uint8Array>;
}
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function requireProof(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ForensicError(message, 409, "oracle-reconciliation-proof");
}

export async function verifyOracleReconciliationOutputSet(input: OracleOutputEvidence, readers: OracleOutputReaders) {
  const spec = parseExperimentSpec(input.spec), receipt = parseForensicReceipt(input.receipt), manifest = input.manifest;
  requireProof(receipt.completion === "failed" && receipt.id === receipt.attemptId && receipt.caseId === spec.caseId && receipt.experimentId === spec.id && receipt.specSha256 === spec.specSha256, "Reconciliation requires the exact original failed receipt and specification.");
  requireProof(same(receipt.analyzer, spec.analyzer) && receipt.environmentSha256 === spec.analyzer.environmentSha256 && same(receipt.inputs, spec.inputs.map(i => i.artifact)), "Receipt inputs or computational identity differ from the original specification.");
  requireProof(manifest.attemptId === receipt.attemptId && manifest.specSha256 === spec.specSha256 && manifest.completion === "complete", "Raw completion does not bind the original computation.");
  requireProof(manifest.outputs.length === 46 && receipt.outputs.length === 46 && same(manifest.outputs.map(o => o.basename).sort(), [...ORACLE_RECONCILIATION_OUTPUTS].sort()), "Expected exactly the frozen 46-output producer closure.");
  const all = input.derivations.map(parseDerivation), owned = all.filter(d => d.attemptId === receipt.attemptId);
  requireProof(owned.length === 46 && new Set(receipt.outputs.map(o => o.id)).size === 46 && new Set(owned.map(d => d.id)).size === 46 && new Set(owned.map(d => d.outputName)).size === 46, "Output identity, adoption ownership or cardinality is ambiguous.");
  const inventory = [];
  for (const raw of [...manifest.outputs].sort((a, b) => a.basename.localeCompare(b.basename))) {
    const matches = owned.filter(d => d.outputName === raw.basename);
    requireProof(matches.length === 1, "Expected output has no unique original derivation.");
    const d = matches[0], artifact = d.output;
    requireProof(d.caseId === spec.caseId && d.experimentId === spec.id && d.parametersSha256 === spec.parametersSha256 && same(d.analyzer, spec.analyzer) && same(d.parents, receipt.inputs) && spec.inputs.some(i => i.evidenceId === d.evidenceId), "Output derivation belongs to foreign inputs, configuration or execution.");
    requireProof(receipt.outputs.filter(o => same(o, artifact)).length === 1 && all.filter(other => other.output.id === artifact.id).length === 1, "Output was omitted, substituted or adopted with competing ownership.");
    requireProof(raw.role === artifact.role && raw.sha256 === artifact.sha256 && raw.byteLength === artifact.byteLength && artifact.byteLength <= 64 * 1024 ** 2, "Raw output and adopted identity disagree or exceed the read bound.");
    for (const bytes of [await readers.readRaw(raw.basename, raw), await readers.readAdopted(artifact)]) {
      requireProof(bytes instanceof Uint8Array && bytes.byteLength === artifact.byteLength && forensicByteHash(bytes) === artifact.sha256, "Retained raw or adopted bytes differ from their immutable identity.");
    }
    requireProof(time(d.createdAt) <= time(receipt.sealedAt), "Adoption occurred after the original failed seal.");
    inventory.push({ basename: raw.basename, role: artifact.role, artifact, derivationId: d.id,
      derivationSha256: forensicHash(d), evidenceId: d.evidenceId, experimentId: d.experimentId,
      attemptId: d.attemptId, parentsSha256: forensicHash(d.parents) });
  }
  return { inventory, closureSha256: forensicHash(inventory), distinctContentHashes: new Set(inventory.map(i => i.artifact.sha256)).size };
}
export interface OracleFailureAssessmentInput {
  readonly originalReason: string;
  readonly originalException: unknown | null;
  readonly contemporaneousBoundary: unknown | null;
  readonly historicalSourceMapping: unknown | null;
  readonly replay: { readonly payloadSha256: string; readonly oldReaderRejected: boolean; readonly correctedReaderAccepted: boolean } | null;
}

function closed(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ForensicError("Reconciliation proof must be a record.");
  const r = value as Record<string, unknown>;
  if (Object.keys(r).length !== keys.length || keys.some(k => !(k in r))) throw new ForensicError("Reconciliation proof contains missing or unsupported fields.");
  return r;
}
function time(value: unknown): number {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new ForensicError("Reconciliation proof needs an exact UTC timestamp.");
  return Date.parse(value);
}

function boundedFailure(input: OracleFailureAssessmentInput): void {
  const s = closed(input.historicalSourceMapping, ["buildSha256", "writerSha256", "originalReaderSha256", "correctedReaderSha256", "mappingEvidenceSha256"]);
  Object.values(s).forEach(forensicSha);
  const direct = input.originalException !== null;
  requireProof(!(direct && input.contemporaneousBoundary !== null), "Mixed direct and reconstructed failure records require separate evaluation.");
  const e = closed(direct ? input.originalException : input.contemporaneousBoundary, ["schema", "attemptId", "phase", "operation", "consumerSha256", "payloadSha256", "computeCompletedAt", "lastAdoptionAt", "recordedAt", ...(direct ? ["exception"] : [])]);
  forensicId(e.attemptId); forensicSha(e.consumerSha256); forensicSha(e.payloadSha256);
  if (e.schema !== (direct ? "forensic-consumer-failure-observation/v1" : "forensic-consumer-boundary-observation/v1") || e.phase !== "post-compute-consumer" || e.operation !== "history-reader" || e.consumerSha256 !== s.originalReaderSha256 || e.payloadSha256 !== input.replay?.payloadSha256) throw new ForensicError("Original failure does not identify the supported post-compute reader boundary.");
  if (!(time(e.computeCompletedAt) <= time(e.lastAdoptionAt) && time(e.lastAdoptionAt) <= time(e.recordedAt))) throw new ForensicError("Original failure chronology does not prove post-compute adoption.");
  if (direct) {
    const exception = closed(e.exception, ["name", "message"]);
    if (typeof exception.name !== "string" || !exception.name.length || typeof exception.message !== "string" || !exception.message.length) throw new ForensicError("Original exception evidence is empty.");
  }
}

/** A replay is an observation about the replay, never an original exception.
 * This assessment cannot publish, adopt, enqueue or change an existing receipt. */
export function assessOracleFailureEvidence(input: OracleFailureAssessmentInput) {
  canonicalForensicJson(input);
  closed(input, ["originalReason", "originalException", "contemporaneousBoundary", "historicalSourceMapping", "replay"]);
  if (typeof input.originalReason !== "string" || !input.originalReason.length) throw new ForensicError("The original recorded failure reason is required.");
  if (input.replay !== null) {
    const replay = closed(input.replay, ["payloadSha256", "oldReaderRejected", "correctedReaderAccepted"]);
    forensicSha(replay.payloadSha256);
    requireProof(typeof replay.oldReaderRejected === "boolean" && typeof replay.correctedReaderAccepted === "boolean", "Replay outcomes must be exact booleans.");
  }
  const missing: string[] = [];
  if (input.originalException === null && input.contemporaneousBoundary === null) missing.push("contemporaneous-failure-boundary-or-complete-independent-boundary-proof");
  if (input.historicalSourceMapping === null) missing.push("historical-consumer-build-to-source-proof");
  if (input.replay?.oldReaderRejected !== true || input.replay.correctedReaderAccepted !== true) missing.push("supported-original-and-corrected-consumer-replay");
  let status: OracleProofStatus = "UNKNOWN", classification = "RECONSTRUCTED_FAILURE_INCOMPLETE";
  let rejection: string | null = null;
  if (!missing.length) {
    try { boundedFailure(input); status = "PASS"; classification = input.originalException !== null ? "DIRECT_POST_COMPUTE_FAILURE" : "RECONSTRUCTED_BOUNDED_POST_COMPUTE_FAILURE"; }
    catch (error) { status = "FAIL"; classification = "UNSUPPORTED_OR_CONTRADICTORY_FAILURE"; rejection = error instanceof Error ? error.message : String(error); }
  }
  return {
    status, classification, rejection,
    originalExceptionPresent: input.originalException !== null,
    originalReason: input.originalReason,
    replayIsContemporaneous: false,
    publicationAuthorized: false,
    evidenceSha256: forensicHash(input), missing,
  };
}
