import "server-only";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import { canonicalForensicJson, forensicHash, type ForensicJsonObject } from "./canonical";
import {
  ForensicError, forensicId, forensicSha, forensicJsonObject,
  parseAcquisitionRequest, parseArtifactRef, parseForensicCase, parseEvidenceItem,
  parseExperimentSpec, parseExperimentAttempt, parseForensicReceipt, parseDerivation, parseForensicAudit,
  type AcquisitionRequest, type ArtifactRef, type ArtifactRole, type AnalyzerRevision,
  type AttemptStatus, type Derivation, type EvidenceItem, type ExperimentAttempt,
  type ExperimentSpec, type ForensicAuditEvent, type ForensicCase, type ForensicReceipt,
  type ForensicReceiptMaterial,
} from "./contracts";
import { receiveOpaqueBytes, installOriginal, installDerivedOutput, verifyArtifact, type OpaqueBody, type FileIdentity } from "./storage";
import { parseVideoInspectionParameters } from "./video-inspection-types";
import { parseAudioInspectionParameters } from "./audio-types";
import { AUDIO_WINDOW_LIMITS, parseAudioWindowParameters } from "./audio-window-types";
import { parseVideoWindowParameters } from "./video-window-types";

type Table = "forensic_cases" | "forensic_evidence" | "forensic_experiments" | "forensic_attempts" | "forensic_derivations" | "forensic_receipts" | "forensic_audit";
interface RecordRow { id: string; case_id: string; created_at: string; payload_json: string; payload_sha256: string }
const parsers = { forensic_cases: parseForensicCase, forensic_evidence: parseEvidenceItem, forensic_experiments: parseExperimentSpec, forensic_attempts: parseExperimentAttempt, forensic_derivations: parseDerivation, forensic_receipts: parseForensicReceipt, forensic_audit: parseForensicAudit };

function project<T>(table: Table, row: RecordRow): T {
  const value = JSON.parse(row.payload_json);
  parsers[table](value);
  if (forensicHash(value) !== row.payload_sha256 || value.id !== row.id || (table === "forensic_cases" ? value.id : value.caseId) !== row.case_id) throw new ForensicError("Forensic stored record integrity failed.", 409, "record-integrity");
  return value as T;
}
function read<T>(query: (db: ReadOnlySqliteDatabase) => T, empty: T): T {
  try { return readExistingCockpitDb(query) ?? empty; } catch (error) {
    if (/no such table: forensic_/.test(String(error))) return empty;
    throw error;
  }
}
function get<T>(table: Table, id: string): T | null {
  forensicId(id);
  return read((db) => { const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as RecordRow | undefined; return row ? project<T>(table, row) : null; }, null);
}
function list<T>(table: Table, caseId?: string): readonly T[] {
  if (caseId) forensicId(caseId);
  return read((db) => {
    const rows = db.prepare(`SELECT * FROM ${table}${caseId ? " WHERE case_id = ?" : ""} ORDER BY ${table === "forensic_audit" ? "rowid" : "created_at, id"} LIMIT 10001`).all(...(caseId ? [caseId] : [])) as RecordRow[];
    if (rows.length > 10000) throw new ForensicError("Forensic listing exceeds the qualified 10,000-record limit; narrow the case before reading it.", 413, "listing-limit");
    return rows.map((row) => project<T>(table, row));
  }, []);
}

/** A sync transaction composes with the worker's own admission transaction. */
export function withForensicWriteFence<T>(assertLive: (() => void) | undefined, action: () => T): T {
  const db = cockpitDb(); const name = `forensic_${randomUUID().replaceAll("-", "")}`;
  const durability = db.prepare("PRAGMA synchronous").get() as { synchronous: number };
  if (durability.synchronous < 2) throw new ForensicError("Forensic writes require the shared SQLite owner's FULL durability policy.", 503, "durability-unavailable");
  db.exec(`SAVEPOINT ${name}`);
  try { assertLive?.(); const result = action(); if (result && typeof (result as { then?: unknown }).then === "function") throw new Error("Forensic SQL transaction callbacks must be synchronous."); assertLive?.(); db.exec(`RELEASE SAVEPOINT ${name}`); return result; }
  catch (error) { db.exec(`ROLLBACK TO SAVEPOINT ${name}`); db.exec(`RELEASE SAVEPOINT ${name}`); throw error; }
}
function insert<T extends { readonly id: string }>(table: Table, value: T, caseId: string, at: string): T {
  parsers[table](value); const json = canonicalForensicJson(value); const sha = forensicHash(value); const db = cockpitDb();
  const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(value.id) as RecordRow | undefined;
  if (existing) {
    project(table, existing);
    if (existing.payload_sha256 !== sha || existing.payload_json !== json) throw new ForensicError("The forensic identity already names different content.", 409, "immutable-conflict");
    return value;
  }
  db.prepare(`INSERT INTO ${table}(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)`).run(value.id, caseId, at, json, sha);
  return value;
}
function requireCase(caseId: string): ForensicCase {
  const row = cockpitDb().prepare("SELECT * FROM forensic_cases WHERE id = ?").get(caseId) as RecordRow | undefined;
  if (!row) throw new ForensicError("Forensic case not found.", 404, "case-missing");
  return project<ForensicCase>("forensic_cases", row);
}
function internalGet<T>(table: Table, id: string): T | null { const row = cockpitDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as RecordRow | undefined; return row ? project<T>(table, row) : null; }
function audit(kind: ForensicAuditEvent["kind"], caseId: string, subjectId: string, details: ForensicJsonObject, at: string, actor = "cockpit"): void {
  insert("forensic_audit", { id: randomUUID(), caseId, kind, actor, at, subjectId, details }, caseId, at);
}
export function appendForensicAudit(input: ForensicAuditEvent, assertLive?: () => void): ForensicAuditEvent {
  const value = parseForensicAudit(input);
  return withForensicWriteFence(assertLive, () => { requireCase(value.caseId); return insert("forensic_audit", value, value.caseId, value.at); });
}
export function createForensicCase(input: { title: string; description?: string }): ForensicCase {
  const value = parseForensicCase({ schema: "forensic-case/v1", id: randomUUID(), title: input.title, description: input.description ?? "", status: "open", createdAt: new Date().toISOString() });
  return withForensicWriteFence(undefined, () => { insert("forensic_cases", value, value.id, value.createdAt); audit("case-created", value.id, value.id, {}, value.createdAt); return value; });
}
export const getForensicCase = (id: string): ForensicCase | null => get("forensic_cases", id);
export const listForensicCases = (): readonly ForensicCase[] => list("forensic_cases");
export const getEvidence = (id: string): EvidenceItem | null => evidenceAvailable(id) ? get("forensic_evidence", id) : null;
export const listEvidence = (caseId: string): readonly EvidenceItem[] => list<EvidenceItem>("forensic_evidence", caseId).filter((e) => evidenceAvailable(e.id));
export const getExperimentSpec = (id: string): ExperimentSpec | null => get("forensic_experiments", id);
export const getAttempt = (id: string): ExperimentAttempt | null => get("forensic_attempts", id);
export const getForensicReceipt = (id: string): ForensicReceipt | null => get("forensic_receipts", id);
export const readForensicCase = getForensicCase;
export const readEvidenceItem = getEvidence;
export const readExperimentSpec = getExperimentSpec;
export const readExperimentAttempt = getAttempt;
export const listCaseExperiments = (caseId: string): readonly ExperimentSpec[] => list("forensic_experiments", caseId);
export const listCaseAttempts = (caseId: string): readonly ExperimentAttempt[] => list("forensic_attempts", caseId);
export const listCaseReceipts = (caseId: string): readonly ForensicReceipt[] => list("forensic_receipts", caseId);
export const listCaseAudit = (caseId: string): readonly ForensicAuditEvent[] => list("forensic_audit", caseId);
export const listCaseDerivations = (caseId: string): readonly Derivation[] => list("forensic_derivations", caseId);
export function getCaseDetail(id: string) {
  const forensicCase = getForensicCase(id);
  return forensicCase ? { case: forensicCase, evidence: listEvidence(id), acquisitions: readCaseAcquisitions(id), experiments: listCaseExperiments(id), attempts: listCaseAttempts(id), receipts: listCaseReceipts(id), derivations: listCaseDerivations(id), audit: listCaseAudit(id) } : null;
}
export function getCaseArtifact(caseId: string, artifactId: string): ArtifactRef | null {
  forensicId(caseId); forensicId(artifactId);
  return listEvidence(caseId).map((e) => e.original).find((a) => a.id === artifactId) ?? listCaseDerivations(caseId).map((d) => d.output).find((a) => a.id === artifactId) ?? null;
}

export type AcquisitionState = "receiving" | "installed" | "recorded" | "available" | "failed";
interface JournalRow { id: string; case_id: string; request_json: string; received_at: string; state: AcquisitionState; progress_json: string }
interface Progress { complete: boolean; identity: FileIdentity | null; ownerPid: number; ownerStartTicks: string | null; history: { state: AcquisitionState; at: string }[]; error: string | null }
function processStartTicks(pid: number): string | null {
  try { const stat = readFileSync(`/proc/${pid}/stat`, "utf8"); return stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19] ?? null; } catch { return null; }
}
function acquisitionOwnerAlive(progress: Progress): boolean {
  try { process.kill(progress.ownerPid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
  const ticks = processStartTicks(progress.ownerPid);
  return progress.ownerStartTicks === null || ticks === null || progress.ownerStartTicks === ticks;
}
const activeAcquisitions = new Set<string>();
function journal(id: string): JournalRow { const value = cockpitDb().prepare("SELECT * FROM forensic_acquisitions WHERE id = ?").get(id) as JournalRow | undefined; if (!value) throw new ForensicError("Acquisition journal missing.", 409); return value; }
function progressOf(row: JournalRow): Progress {
  const value = JSON.parse(row.progress_json) as Progress;
  if (typeof value.complete !== "boolean" || !Array.isArray(value.history) || !Number.isSafeInteger(value.ownerPid)) throw new ForensicError("Acquisition journal corrupt.", 409);
  if (value.complete) parseArtifactRef({ id: row.id, ...value.identity, role: "encoded-original", storage: "originals", objectKey: value.identity?.sha256 });
  return value;
}
function advanceJournal(id: string, expected: AcquisitionState, state: AcquisitionState, update: Partial<Progress> = {}): void {
  withForensicWriteFence(undefined, () => {
    const current = journal(id); if (current.state !== expected) throw new ForensicError("Acquisition changed while advancing.", 409, "acquisition-conflict");
    const progress = { ...progressOf(current), ...update };
    if (state !== expected) progress.history = [...progress.history, { state, at: new Date().toISOString() }];
    cockpitDb().prepare("UPDATE forensic_acquisitions SET state = ?, progress_json = ? WHERE id = ? AND state = ?").run(state, canonicalForensicJson(progress), id, expected);
  });
}
async function finishAcquisition(id: string, onPhase?: (phase: AcquisitionState) => void | Promise<void>, onInstallBoundary?: (boundary: "linked") => void | Promise<void>): Promise<EvidenceItem> {
  let row = journal(id); const request = parseAcquisitionRequest(JSON.parse(row.request_json)); const progress = progressOf(row);
  if (!progress.complete || !progress.identity) throw new ForensicError("Acquisition has no durable end-of-stream identity.", 409);
  const original = parseArtifactRef({ id, ...progress.identity, storage: "originals", role: "encoded-original", objectKey: progress.identity.sha256 });
  if (row.state === "receiving") { await installOriginal(id, progress.identity, onInstallBoundary); advanceJournal(id, "receiving", "installed"); await onPhase?.("installed"); row = journal(id); }
  await verifyArtifact(original);
  const evidence = parseEvidenceItem({ schema: "forensic-evidence/v1", id, ...request, original, receivedAt: row.received_at });
  if (row.state === "installed") {
    withForensicWriteFence(undefined, () => { requireCase(row.case_id); insert("forensic_evidence", evidence, row.case_id, row.received_at); advanceJournal(id, "installed", "recorded"); });
    await onPhase?.("recorded"); row = journal(id);
  }
  if (row.state === "recorded") {
    await verifyArtifact(original);
    withForensicWriteFence(undefined, () => { advanceJournal(id, "recorded", "available"); audit("evidence-acquired", row.case_id, id, { sha256: original.sha256, byteLength: original.byteLength }, new Date().toISOString()); });
    await onPhase?.("available");
  } else if (row.state !== "available") throw new ForensicError("Acquisition is not available.", 409);
  return evidence;
}

export async function acquireEvidence(input: AcquisitionRequest, body: OpaqueBody, options: { maximumBytes?: number; timeoutMs?: number; onPhase?: (phase: AcquisitionState) => void | Promise<void>; onInstallBoundary?: (boundary: "linked") => void | Promise<void> } = {}): Promise<EvidenceItem> {
  const request = parseAcquisitionRequest(input); const id = randomUUID(); const receivedAt = new Date().toISOString();
  withForensicWriteFence(undefined, () => {
    requireCase(request.caseId);
    const progress: Progress = { complete: false, identity: null, ownerPid: process.pid, ownerStartTicks: processStartTicks(process.pid), history: [{ state: "receiving", at: receivedAt }], error: null };
    cockpitDb().prepare("INSERT INTO forensic_acquisitions(id,case_id,request_json,received_at,state,progress_json) VALUES(?,?,?,?,?,?)").run(id, request.caseId, canonicalForensicJson(request), receivedAt, "receiving", canonicalForensicJson(progress));
  });
  activeAcquisitions.add(id);
  try {
    await options.onPhase?.("receiving");
    const identity = await receiveOpaqueBytes(id, body, options.maximumBytes, options.timeoutMs);
    advanceJournal(id, "receiving", "receiving", { complete: true, identity });
    return await finishAcquisition(id, options.onPhase, options.onInstallBoundary);
  } catch (error) {
    const row = journal(id);
    if (row.state === "receiving" && !progressOf(row).complete) {
      advanceJournal(id, "receiving", "failed", { error: String(error) });
      audit("acquisition-failed", request.caseId, id, { reason: String(error) }, new Date().toISOString());
    }
    throw error;
  } finally { activeAcquisitions.delete(id); }
}

/** Explicit maintenance only; GET never invokes recovery. Completed streams can be replayed safely. */
export async function recoverAcquisitions(): Promise<readonly { id: string; state: AcquisitionState; error?: string }[]> {
  const rows = cockpitDb().prepare("SELECT * FROM forensic_acquisitions WHERE state NOT IN ('available','failed') ORDER BY received_at").all() as JournalRow[];
  const result: { id: string; state: AcquisitionState; error?: string }[] = [];
  for (const row of rows) {
    if (activeAcquisitions.has(row.id)) { result.push({ id: row.id, state: row.state, error: "Acquisition is currently receiving in this process." }); continue; }
    try {
      const progress = progressOf(row);
      if (progress.ownerPid !== process.pid && acquisitionOwnerAlive(progress)) { result.push({ id: row.id, state: row.state, error: "The acquisition's original process is still alive; recovery refused." }); continue; }
      if (!progress.complete) {
        const live = acquisitionOwnerAlive(progress);
        if (live) { result.push({ id: row.id, state: row.state, error: "Receiving owner may still be alive; no recovery action taken." }); continue; }
        advanceJournal(row.id, row.state, "failed", { error: "Interrupted before a durable end-of-stream identity." });
        audit("acquisition-failed", row.case_id, row.id, { reason: "Interrupted receiving stream." }, new Date().toISOString());
      } else await finishAcquisition(row.id);
      result.push({ id: row.id, state: journal(row.id).state });
    } catch (error) { result.push({ id: row.id, state: journal(row.id).state, error: String(error) }); }
  }
  return result;
}
export function evidenceAvailable(id: string): boolean {
  forensicId(id);
  return read((db) => (db.prepare("SELECT state FROM forensic_acquisitions WHERE id = ?").get(id) as { state: string } | undefined)?.state === "available", false);
}
export function readCaseAcquisitions(caseId: string): readonly { id: string; caseId: string; receivedAt: string; state: AcquisitionState; complete: boolean; identity: FileIdentity | null; error: string | null }[] {
  forensicId(caseId);
  return read((db) => (db.prepare("SELECT * FROM forensic_acquisitions WHERE case_id = ? ORDER BY received_at LIMIT 10001").all(caseId) as JournalRow[]).map((row, index) => {
    if (index === 10000) throw new ForensicError("Acquisition listing exceeds 10,000 records.", 413);
    const progress = progressOf(row); return { id: row.id, caseId, receivedAt: row.received_at, state: row.state, complete: progress.complete, identity: progress.identity, error: progress.error };
  }), []);
}

/** Generator spatial-dataset materialization is a sealed camera-dataset object,
 * not a prior experiment output. Bind it only to a frame sourceEvidenceId. */
function cameraDatasetInputMatches(caseId: string, evidenceId: string, artifact: ArtifactRef): boolean {
  if (artifact.storage !== "derived" || artifact.objectKey !== artifact.sha256) return false;
  const tables = cockpitDb().prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'forensic_camera_datasets'").get() as { ok: number } | undefined;
  if (!tables) return false;
  const row = cockpitDb().prepare("SELECT payload_json, payload_sha256 FROM forensic_camera_datasets WHERE id = ? AND case_id = ?").get(artifact.id, caseId) as { payload_json: string; payload_sha256: string } | undefined;
  if (!row || row.payload_sha256 !== artifact.sha256) return false;
  try {
    const payload = JSON.parse(row.payload_json) as { frames?: { sourceIdentity?: { sourceEvidenceId?: string } }[] };
    return Array.isArray(payload.frames) && payload.frames.some(frame => frame?.sourceIdentity?.sourceEvidenceId === evidenceId);
  } catch { return false; }
}

export function createExperimentSpec(input: ExperimentSpec, assertLive?: () => void): ExperimentSpec {
  const value = parseExperimentSpec(input);
  return withForensicWriteFence(assertLive, () => {
    requireCase(value.caseId);
    for (const input of value.inputs) {
      const evidence = internalGet<EvidenceItem>("forensic_evidence", input.evidenceId);
      if (!evidence || evidence.caseId !== value.caseId || journal(evidence.id).state !== "available") throw new ForensicError("Experiment evidence is not available in this case.", 409);
      if (input.artifact.storage === "originals") {
        if (forensicHash(evidence.original) !== forensicHash(input.artifact)) throw new ForensicError("Experiment input differs from its adopted artifact.", 409);
        continue;
      }
      const derivationRow = cockpitDb().prepare("SELECT * FROM forensic_derivations WHERE case_id = ? AND json_extract(payload_json, '$.output.id') = ?").get(value.caseId, input.artifact.id) as RecordRow | undefined;
      if (derivationRow) {
        const derivation = project<Derivation>("forensic_derivations", derivationRow);
        if (derivation.evidenceId !== input.evidenceId) throw new ForensicError("Derived input names a different source acquisition.", 409);
        if (forensicHash(derivation.output) !== forensicHash(input.artifact)) throw new ForensicError("Experiment input differs from its adopted artifact.", 409);
        continue;
      }
      if (!cameraDatasetInputMatches(value.caseId, input.evidenceId, input.artifact)) throw new ForensicError("Experiment input differs from its adopted artifact.", 409);
    }
    const existing = internalGet<ExperimentSpec>("forensic_experiments", value.id);
    insert("forensic_experiments", value, value.caseId, value.createdAt);
    if (!existing) audit("experiment-created", value.caseId, value.id, { specSha256: value.specSha256 }, value.createdAt);
    return value;
  });
}
export function createExperimentAttempt(input: ExperimentAttempt, assertLive?: () => void): ExperimentAttempt {
  const value = parseExperimentAttempt(input);
  return withForensicWriteFence(assertLive, () => {
    const spec = internalGet<ExperimentSpec>("forensic_experiments", value.experimentId);
    if (!spec || spec.caseId !== value.caseId || value.status !== "queued") throw new ForensicError("Attempt must begin queued against a frozen experiment in its case.", 409);
    const old = internalGet<ExperimentAttempt>("forensic_attempts", value.id);
    insert("forensic_attempts", value, value.caseId, value.createdAt);
    if (!old) audit("experiment-admitted", value.caseId, value.id, { experimentId: value.experimentId, jobId: value.jobId }, value.createdAt);
    return value;
  });
}
export function transitionAttempt(id: string, expectedStatus: AttemptStatus, nextStatus: AttemptStatus, details: ForensicJsonObject = {}, assertLive?: () => void): ExperimentAttempt {
  forensicId(id); forensicJsonObject(details);
  return withForensicWriteFence(assertLive, () => {
    const old = internalGet<ExperimentAttempt>("forensic_attempts", id);
    if (!old || old.status !== expectedStatus) throw new ForensicError("Attempt status changed or is unavailable.", 409, "attempt-conflict");
    const value = parseExperimentAttempt({ ...old, status: nextStatus, details, updatedAt: new Date().toISOString() });
    cockpitDb().prepare("UPDATE forensic_attempts SET payload_json = ?, payload_sha256 = ? WHERE id = ?").run(canonicalForensicJson(value), forensicHash(value), id);
    const kind: ForensicAuditEvent["kind"] = nextStatus === "running" ? "attempt-started" : nextStatus === "succeeded" ? "attempt-completed" : nextStatus === "cancelled" ? "attempt-cancelled" : nextStatus === "refused" ? "experiment-refused" : "attempt-failed";
    audit(kind, old.caseId, id, details, value.updatedAt);
    return value;
  });
}

export interface DerivedAdoptionInput {
  readonly caseId: string; readonly evidenceId: string; readonly experimentId: string; readonly attemptId: string;
  readonly analyzer: AnalyzerRevision; readonly parametersSha256: string; readonly parents: readonly ArtifactRef[];
  readonly role: Exclude<ArtifactRole, "encoded-original">;
  readonly expected?: { readonly sha256: string; readonly byteLength: number };
}
/** Only this versioned display conversion may derive from an already adopted
 * native frame. Its parent must belong to this exact running inspection and
 * selected index, and that native frame must retain every frozen source input.
 * Other artifacts keep the original ordered-experiment-input rule. */
export function isVideoInspectionDisplayParent(input: DerivedAdoptionInput, outputBasename: string, spec: ExperimentSpec, derivations: readonly Derivation[] = listCaseDerivations(spec.caseId)): boolean {
  if (spec.analyzer.id !== "video-inspection" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || input.role !== "display-proxy" || spec.inputs.length !== 1 || input.parents.length !== 1 || input.caseId !== spec.caseId
      || input.experimentId !== spec.id || input.parametersSha256 !== spec.parametersSha256 || forensicHash(input.analyzer) !== forensicHash(spec.analyzer)) return false;
  const source = spec.inputs[0], parent = input.parents[0], match = /^preview-(\d{3})\.png$/.exec(outputBasename);
  if (!match || source.evidenceId !== input.evidenceId || source.role !== "source" || source.artifact.role !== "encoded-original"
      || source.artifact.storage !== "originals" || parent.role !== "native-decoded" || parent.storage !== "derived" || parent.byteLength < 1) return false;
  let count: number;
  try { count = Number(parseVideoInspectionParameters(spec.parameters).frameCount); } catch { return false; }
  if (Number(match[1]) >= count) return false;
  const native = derivations.filter(d => d.attemptId === input.attemptId && d.outputName === `frame-${match[1]}.raw`);
  if (native.length !== 1) return false;
  const d = native[0];
  return d.caseId === spec.caseId && d.experimentId === spec.id && d.evidenceId === source.evidenceId
    && d.parametersSha256 === spec.parametersSha256 && forensicHash(d.analyzer) === forensicHash(spec.analyzer)
    && forensicHash(d.parents) === forensicHash(spec.inputs.map(i => i.artifact)) && forensicHash(d.output) === forensicHash(parent);
}
/** Only F8.1's two fixed display conversions may name these exact retained
 * F6.2 raws. This grants no arbitrary derived-artifact input authority. */
export function isCaptureResidualDisplayParent(input: DerivedAdoptionInput, outputBasename: string, spec: ExperimentSpec, derivations: readonly Derivation[] = listCaseDerivations(spec.caseId)): boolean {
  if (spec.analyzer.id !== "capture-residual" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || input.role !== "display-proxy" || input.parents.length !== 1 || input.caseId !== spec.caseId || input.experimentId !== spec.id
      || input.parametersSha256 !== spec.parametersSha256 || forensicHash(input.analyzer) !== forensicHash(spec.analyzer)) return false;
  const match = /^preview-00([01])\.png$/.exec(outputBasename), parameters = spec.parameters;
  if (!match || !parameters.policy || forensicHash(parameters.policy) !== forensicHash({ version: "capture-residual-repeatability/v1", inputKind: "CONTROLLED_DEMONSTRATION" })
      || !Array.isArray(parameters.sources) || parameters.sources.length !== 2) return false;
  const source = parameters.sources[Number(match[1])] as ForensicJsonObject;
  const pixel = source?.pixel as ForensicJsonObject | undefined, parent = input.parents[0];
  if (!source || !pixel || source.evidenceId !== input.evidenceId || parent.role !== "native-decoded" || parent.storage !== "derived"
      || forensicHash(source.nativeArtifact) !== forensicHash(parent)
      || !spec.inputs.some(i => i.evidenceId === source.evidenceId && i.role === "capture-native-frame" && forensicHash(i.artifact) === forensicHash(parent))) return false;
  const native = derivations.filter(d => d.output.id === parent.id);
  return native.length === 1 && native[0].caseId === spec.caseId && native[0].evidenceId === source.evidenceId
    && native[0].experimentId === pixel.specId && native[0].analyzer.id === "pixel-domain"
    && native[0].outputName === "frame-000.raw" && forensicHash(native[0].output) === forensicHash(parent);
}
/** Only this analyzer's same-attempt WAV may name its exact selected PCM.
 * Original acquisitions remain the sole inputs of the audio experiment. */
export function isAudioInspectionDisplayParent(input: DerivedAdoptionInput, outputBasename: string, spec: ExperimentSpec, derivations: readonly Derivation[] = listCaseDerivations(spec.caseId)): boolean {
  if (spec.analyzer.id !== "audio-inspection" || !["1", "2"].includes(spec.analyzer.version) || spec.resources.gpu !== false
      || input.role !== "display-proxy" || outputBasename !== "audio-03-preview.wav" || input.parents.length !== 1
      || input.caseId !== spec.caseId || input.experimentId !== spec.id || input.parametersSha256 !== spec.parametersSha256
      || forensicHash(input.analyzer) !== forensicHash(spec.analyzer) || spec.inputs.length !== 1) return false;
  const source = spec.inputs[0], parent = input.parents[0];
  if (source.evidenceId !== input.evidenceId || source.role !== "source" || source.artifact.role !== "encoded-original"
      || source.artifact.storage !== "originals" || parent.role !== "native-decoded" || parent.storage !== "derived"
      || parent.byteLength < 4 || parent.byteLength > 8388608 || spec.parameters.version !== "audio-inspection/v1") return false;
  let sampleCount: number;
  try { sampleCount = parseAudioInspectionParameters(spec.parameters).sampleCount; } catch { return false; }
  const stride = parent.byteLength / sampleCount;
  if (![2,4,6,8,10,12,14,16,20,24,28,32].includes(stride)) return false;
  const selected = derivations.filter(d => d.attemptId === input.attemptId && d.outputName === "audio-02-selected.raw");
  if (selected.length !== 1) return false;
  const d = selected[0];
  return d.caseId === spec.caseId && d.experimentId === spec.id && d.evidenceId === source.evidenceId
    && d.parametersSha256 === spec.parametersSha256 && forensicHash(d.analyzer) === forensicHash(spec.analyzer)
    && forensicHash(d.parents) === forensicHash(spec.inputs.map(i => i.artifact)) && forensicHash(d.output) === forensicHash(parent);
}
/** F10.2: only this analyzer's same-attempt WAV may name its exact selected PCM. */
export function isAudioWindowDisplayParent(input: DerivedAdoptionInput, outputBasename: string, spec: ExperimentSpec, derivations: readonly Derivation[] = listCaseDerivations(spec.caseId)): boolean {
  if (spec.analyzer.id !== "audio-window-inspection" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || input.role !== "display-proxy" || outputBasename !== "audio-04-preview.wav" || input.parents.length !== 1
      || input.caseId !== spec.caseId || input.experimentId !== spec.id || input.parametersSha256 !== spec.parametersSha256
      || forensicHash(input.analyzer) !== forensicHash(spec.analyzer) || spec.inputs.length !== 1) return false;
  const source = spec.inputs[0], parent = input.parents[0];
  if (source.evidenceId !== input.evidenceId || source.role !== "source" || source.artifact.role !== "encoded-original"
      || source.artifact.storage !== "originals" || parent.role !== "native-decoded" || parent.storage !== "derived"
      || parent.byteLength < 4 || parent.byteLength > AUDIO_WINDOW_LIMITS.maxSelectedBytes) return false;
  let sampleCount: number;
  try { sampleCount = parseAudioWindowParameters(spec.parameters).sampleCount; } catch { return false; }
  if (![2,4,6,8,10,12,14,16,20,24,28,32].includes(parent.byteLength / sampleCount)) return false;
  const selected = derivations.filter(d => d.attemptId === input.attemptId && d.outputName === "audio-03-selected.raw");
  if (selected.length !== 1) return false;
  const d = selected[0];
  return d.caseId === spec.caseId && d.experimentId === spec.id && d.evidenceId === source.evidenceId
    && d.parametersSha256 === spec.parametersSha256 && forensicHash(d.analyzer) === forensicHash(spec.analyzer)
    && forensicHash(d.parents) === forensicHash(spec.inputs.map(i => i.artifact)) && forensicHash(d.output) === forensicHash(parent);
}
/** F7.4: only this analyzer's same-attempt still preview-NNN.png may name its exact native frame-NNN.raw, as F7.2. */
export function isVideoWindowDisplayParent(input: DerivedAdoptionInput, outputBasename: string, spec: ExperimentSpec, derivations: readonly Derivation[] = listCaseDerivations(spec.caseId)): boolean {
  if (spec.analyzer.id !== "video-window-inspection" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || input.role !== "display-proxy" || spec.inputs.length !== 1 || input.parents.length !== 1 || input.caseId !== spec.caseId
      || input.experimentId !== spec.id || input.parametersSha256 !== spec.parametersSha256 || forensicHash(input.analyzer) !== forensicHash(spec.analyzer)) return false;
  const source = spec.inputs[0], parent = input.parents[0], match = /^preview-(\d{3})\.png$/.exec(outputBasename);
  if (!match || source.evidenceId !== input.evidenceId || source.role !== "source" || source.artifact.role !== "encoded-original"
      || source.artifact.storage !== "originals" || parent.role !== "native-decoded" || parent.storage !== "derived" || parent.byteLength < 1) return false;
  let count: number;
  try { count = parseVideoWindowParameters(spec.parameters).frameCount; } catch { return false; }
  if (Number(match[1]) >= count) return false;
  const native = derivations.filter(d => d.attemptId === input.attemptId && d.outputName === `frame-${match[1]}.raw`);
  if (native.length !== 1) return false;
  const d = native[0];
  return d.caseId === spec.caseId && d.experimentId === spec.id && d.evidenceId === source.evidenceId
    && d.parametersSha256 === spec.parametersSha256 && forensicHash(d.analyzer) === forensicHash(spec.analyzer)
    && forensicHash(d.parents) === forensicHash(spec.inputs.map(i => i.artifact)) && forensicHash(d.output) === forensicHash(parent);
}
export async function adoptDerivedArtifact(input: DerivedAdoptionInput, outputBasename: string, assertLive?: () => void): Promise<ArtifactRef> {
  const spec = getExperimentSpec(input.experimentId); const attempt = getAttempt(input.attemptId);
  if (!spec || !attempt || attempt.status !== "running" || attempt.experimentId !== spec.id || input.caseId !== spec.caseId || input.parametersSha256 !== spec.parametersSha256 || forensicHash(input.analyzer) !== forensicHash(spec.analyzer)) throw new ForensicError("Output adoption does not match the running frozen experiment.", 409);
  const parentsBound = spec.analyzer.id === "video-inspection" && input.role === "display-proxy"
    ? isVideoInspectionDisplayParent(input, outputBasename, spec)
    : spec.analyzer.id === "capture-residual" && input.role === "display-proxy"
      ? isCaptureResidualDisplayParent(input, outputBasename, spec)
    : spec.analyzer.id === "audio-inspection" && input.role === "display-proxy"
      ? isAudioInspectionDisplayParent(input, outputBasename, spec)
    : spec.analyzer.id === "audio-window-inspection" && input.role === "display-proxy"
      ? isAudioWindowDisplayParent(input, outputBasename, spec)
    : spec.analyzer.id === "video-window-inspection" && input.role === "display-proxy"
      ? isVideoWindowDisplayParent(input, outputBasename, spec)
    : forensicHash(input.parents) === forensicHash(spec.inputs.map(i => i.artifact));
  if (!spec.inputs.some(i => i.evidenceId === input.evidenceId) || !parentsBound) throw new ForensicError(spec.analyzer.id === "video-inspection" && input.role === "display-proxy" ? "Video inspection display ancestry must bind its exact native frame and frozen source." : "Derived parents must be every ordered input bound to the experiment.", 409);
  for (const parent of input.parents) await verifyArtifact(parent);
  assertLive?.();
  const output = await installDerivedOutput(input.attemptId, outputBasename, input.role, Math.min(spec.resources.scratchBytes, 512 * 1024 ** 2));
  if (input.expected && (output.sha256 !== input.expected.sha256 || output.byteLength !== input.expected.byteLength)) throw new ForensicError("Analyzer output differs from its untrusted result manifest; nothing was adopted.", 409, "output-manifest-mismatch");
  const { role: _role, expected: _expected, ...metadata } = input;
  const value = parseDerivation({ schema: "forensic-derivation/v1", id: randomUUID(), ...metadata, output, outputName: outputBasename, createdAt: new Date().toISOString() });
  return withForensicWriteFence(assertLive, () => {
    const current = internalGet<ExperimentAttempt>("forensic_attempts", attempt.id); if (current?.status !== "running") throw new ForensicError("Attempt stopped before output adoption.", 409);
    const row = cockpitDb().prepare("SELECT * FROM forensic_derivations WHERE json_extract(payload_json, '$.attemptId') = ? AND json_extract(payload_json, '$.outputName') = ?").get(attempt.id, outputBasename) as RecordRow | undefined;
    if (row) {
      const old = project<Derivation>("forensic_derivations", row);
      if (old.output.sha256 !== output.sha256 || old.output.byteLength !== output.byteLength || old.output.role !== output.role || forensicHash(old.parents) !== forensicHash(value.parents) || old.evidenceId !== value.evidenceId || old.parametersSha256 !== value.parametersSha256 || forensicHash(old.analyzer) !== forensicHash(value.analyzer)) throw new ForensicError("Analyzer output retry conflicts with adopted evidence.", 409, "immutable-conflict");
      return old.output;
    }
    insert("forensic_derivations", value, value.caseId, value.createdAt); audit("output-adopted", value.caseId, value.id, { artifactId: output.id, sha256: output.sha256 }, value.createdAt); return output;
  });
}

export async function sealForensicReceipt(input: ForensicReceiptMaterial, assertLive?: () => void, terminal?: { status: Exclude<AttemptStatus, "queued" | "running">; details: ForensicJsonObject }): Promise<ForensicReceipt> {
  const value = parseForensicReceipt({ ...input, receiptSha256: forensicHash(input) });
  const spec = getExperimentSpec(value.experimentId); const attempt = getAttempt(value.attemptId);
  if (!spec || !attempt || value.caseId !== spec.caseId || attempt.experimentId !== spec.id || attempt.caseId !== spec.caseId || value.specSha256 !== spec.specSha256 || forensicHash(value.analyzer) !== forensicHash(spec.analyzer) || value.environmentSha256 !== spec.analyzer.environmentSha256 || forensicHash(value.inputs) !== forensicHash(spec.inputs.map((i) => i.artifact))) throw new ForensicError("Receipt differs from frozen experiment authority.", 409, "receipt-binding");
  const finalStatus = terminal?.status ?? attempt.status;
  if (value.completion === "complete" && finalStatus !== "succeeded") throw new ForensicError("A complete receipt requires a succeeded attempt.", 409);
  if (["queued", "running"].includes(finalStatus)) throw new ForensicError("A receipt cannot seal an active attempt.", 409);
  const derivations = listCaseDerivations(value.caseId).filter((d) => d.attemptId === value.attemptId);
  if (new Set(value.outputs.map((a) => a.id)).size !== value.outputs.length || value.outputs.length !== derivations.length || value.outputs.some((a) => !derivations.some((d) => forensicHash(d.output) === forensicHash(a)))) throw new ForensicError("Receipt output lineage differs from this attempt's adopted artifacts.", 409, "receipt-lineage");
  for (const artifact of [...value.inputs, ...value.outputs]) await verifyArtifact(artifact);
  return withForensicWriteFence(assertLive, () => {
    const current = internalGet<ExperimentAttempt>("forensic_attempts", attempt.id);
    if (!current || current.status !== attempt.status) throw new ForensicError("Attempt changed before receipt seal.", 409, "attempt-conflict");
    if (terminal && current.status !== terminal.status) transitionAttempt(current.id, current.status, terminal.status, terminal.details, assertLive);
    const old = internalGet<ForensicReceipt>("forensic_receipts", value.id);
    insert("forensic_receipts", value, value.caseId, value.sealedAt);
    if (!old) audit("receipt-sealed", value.caseId, value.id, { receiptSha256: value.receiptSha256 }, value.sealedAt);
    return value;
  });
}

export interface ForensicAdmission { readonly caseId: string; readonly key: string; readonly requestSha256: string; readonly experimentId: string; readonly attemptId: string; readonly jobId: string }
export function findForensicAdmission(caseId: string, key: string): ForensicAdmission | null {
  forensicId(caseId); if (typeof key !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(key)) throw new ForensicError("Invalid forensic idempotency key.");
  return read((db) => { const row = db.prepare("SELECT * FROM forensic_admissions WHERE case_id = ? AND idempotency_key = ?").get(caseId, key) as Record<string, string> | undefined; return row ? { caseId: row.case_id, key: row.idempotency_key, requestSha256: row.request_sha256, experimentId: row.experiment_id, attemptId: row.attempt_id, jobId: row.job_id } : null; }, null);
}
export function recordForensicAdmission(value: ForensicAdmission): ForensicAdmission {
  [value.caseId, value.experimentId, value.attemptId, value.jobId].forEach(forensicId); forensicSha(value.requestSha256);
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(value.key)) throw new ForensicError("Invalid forensic idempotency key.");
  return withForensicWriteFence(undefined, () => {
    const spec = internalGet<ExperimentSpec>("forensic_experiments", value.experimentId);
    const attempt = internalGet<ExperimentAttempt>("forensic_attempts", value.attemptId);
    if (!spec || !attempt || spec.caseId !== value.caseId || attempt.caseId !== value.caseId || attempt.experimentId !== spec.id || attempt.jobId !== value.jobId) throw new ForensicError("Admission identity does not match its frozen experiment and attempt.", 409);
    const row = cockpitDb().prepare("SELECT * FROM forensic_admissions WHERE case_id = ? AND idempotency_key = ?").get(value.caseId, value.key) as Record<string, string> | undefined;
    if (row) { if (row.request_sha256 !== value.requestSha256 || row.experiment_id !== value.experimentId || row.attempt_id !== value.attemptId || row.job_id !== value.jobId) throw new ForensicError("Forensic idempotency key already names another admission.", 409, "idempotency-conflict"); return value; }
    cockpitDb().prepare("INSERT INTO forensic_admissions(case_id,idempotency_key,request_sha256,experiment_id,attempt_id,job_id) VALUES(?,?,?,?,?,?)").run(value.caseId, value.key, value.requestSha256, value.experimentId, value.attemptId, value.jobId); return value;
  });
}

/** Reuses the audit owner's FULL-durable write fence and immutable identity.
 * Reserve the existing SQLite writer before reading a competing append; no row
 * is updated. The caller validates its closed request and current revision. */
export function appendIdempotentForensicAudit(caseId: string, eventId: string, replay: (event: ForensicAuditEvent) => void, create: (audit: readonly ForensicAuditEvent[], at: string) => ForensicAuditEvent): ForensicAuditEvent {
    forensicId(caseId);
    forensicId(eventId);
    return withForensicWriteFence(undefined, () => {
        const db = cockpitDb();
        db.prepare("UPDATE forensic_audit SET created_at=created_at WHERE 0").run();
        const forensicCase = requireCase(caseId);
        const existing = internalGet<ForensicAuditEvent>("forensic_audit", eventId);
        if (existing) {
            if (existing.caseId !== caseId)
                throw new ForensicError("Audit request identity belongs to another case.", 409, "idempotency-conflict");
            replay(existing);
            return existing;
        }
        if (forensicCase.status !== "open")
            throw new ForensicError("New investigator records require an open case.", 409);
        const rows = db.prepare("SELECT * FROM forensic_audit WHERE case_id=? ORDER BY rowid LIMIT 10001").all(caseId) as RecordRow[];
        if (rows.length > 10000)
            throw new ForensicError("Case audit exceeds the existing bounded listing domain.", 413);
        const event = parseForensicAudit(create(rows.map(row => project<ForensicAuditEvent>("forensic_audit", row)), new Date().toISOString()));
        if (event.id !== eventId || event.caseId !== caseId)
            throw new ForensicError("Audit request identity changed before append.", 409);
        return insert("forensic_audit", event, caseId, event.at);
    });
}
