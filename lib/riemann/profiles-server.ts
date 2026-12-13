import "server-only";
import { randomUUID } from "node:crypto";

import { cockpitDb } from "@/lib/server/sqlite";
import { RiemannContractError, isCount, isUuid, toCount } from "./contracts";
import { H_CMP_2_RULE, evaluateHCmp2 } from "./benchmarks/h-cmp-2";
import type { TrialRecord } from "./benchmarks/trial";
import { verifiedRunReport } from "./experiment-server";
import {
  ADAPTIVE_PCM_PROFILE,
  ADAPTIVE_PCM_PROFILE_ID,
  PROFILE_CAVEAT_IDS,
  sourceEligibility,
  type SourceEligibility,
} from "./profiles/adaptive-pcm";
import { hashVerifiedFile, resolveLocator } from "./storage-server";
import {
  canonicalJson,
  canonicalSha256,
  findRequestKey,
  getArtifact,
  getExperimentRevision,
  getExperimentRun,
  getRun,
  insertRequestKey,
  riemannWrite,
  type ArtifactRecord,
} from "./store-server";

/**
 * OPERATOR PROFILE DECISIONS (docs/riemann/06 §5 `admit_profile` / `retire_profile`; format: docs/riemann/11).
 *
 * The only profile is `adaptive-pcm/v1`, code-allowlisted in lib/riemann/profiles/adaptive-pcm.ts. Nothing here can
 * install code, change a format, widen a resource policy or touch the v1 codec allowlist; a decision only makes that
 * pinned profile selectable (or not) for new exports on this installation.
 *
 *  - ADMISSION IS NEVER AUTOMATIC. Only POST /api/riemann/decisions writes a decision, and that route refuses every
 *    browser-marked request: the operator acts from the serving host (scripts/riemann/profile-decision.mjs). A
 *    benchmark, a results read or a page cannot admit anything.
 *  - ADMISSION REQUIRES VERIFIED EVIDENCE, now: the cited Run must be a completed H-CMP-2 v1 QUALIFICATION run whose
 *    stored report verifies now (verifiedRunReport: bytes re-hashed, trials re-checked) and whose frozen rule
 *    (evaluateHCmp2 over that report's held_out trials) says "supported". Anything else is refused with a named reason.
 *  - The scope is recorded with the decision: data class pcm-wav, maxInputBytes (≤ the profile ceiling), codec zstd/v1
 *    level 3 at the evidence run's chunk size, no envelope, and the four caveats the operator acknowledged by id.
 *  - Decisions form one append-only linear chain per profile; the request names the decision it follows
 *    (expectedCurrentDecisionId), so a stale writer is refused. Retirement ends one admission: new exports stop; every
 *    existing profile artifact still restores (decoding never consults a decision).
 *  - Operator and rationale are audit annotations under the single-operator trust model, not authenticated signatures.
 */

export const DECISIONS_SCOPE = "POST /api/riemann/decisions";
export const DECISION_FIELDS = ["decision", "profileId", "dataClass", "evidenceRunId", "scope", "acknowledgedCaveats", "operator", "rationale", "admissionId", "expectedCurrentDecisionId"] as const;
export type ProfileDecisionKind = "admit_profile" | "retire_profile";

const OPERATOR = /^[^\u0000-\u001f\u007f]{1,80}$/;
const RATIONALE = /^[^\u0000-\u0008\u000b-\u001f\u007f]{1,1000}$/;

const refuse = (code: ConstructorParameters<typeof RiemannContractError>[0], reason: string, message: string, extra: Record<string, string | number | boolean | null> = {}): never => {
  throw new RiemannContractError(code, message, { reason, ...extra });
};

export interface ProfileEvidence {
  readonly evidenceRunId: string;
  readonly hypothesisId: "H-CMP-2";
  readonly hypothesisVersion: 1;
  readonly experimentRevisionId: string;
  readonly experimentConfigSha256: string;
  readonly reportSha256: string;
  readonly reportArtifactId: string;
  readonly trialCount: number;
  readonly verdict: "supported";
  readonly basis: string;
  readonly split: string;
  readonly files: number;
  readonly aggregateRatio: number | null;
  readonly worstFileId: string | null;
  readonly worstExcessBytes: number | null;
  readonly chunkRawBytes: string;
  readonly verifiedAt: string;
}

/**
 * The evidence gate: refuses (SPEC_INVALID / NOT_FOUND with a named reason) unless `runId` is a completed H-CMP-2 v1
 * qualification run whose report verifies NOW and whose frozen rule decides "supported".
 */
export async function verifyProfileEvidence(runId: unknown): Promise<ProfileEvidence> {
  if (!isUuid(runId)) return refuse("INVALID_ID", "evidence_run_id", "evidenceRunId must be a canonical UUID v4 run ID.");
  const run = getRun(runId);
  if (!run) return refuse("NOT_FOUND", "evidence_run_unknown", "No run has that ID on this installation.");
  if (run.state !== "completed") return refuse("SPEC_INVALID", "evidence_not_completed", "The cited run did not complete.", { state: run.state });
  const experimentRun = getExperimentRun(runId);
  if (!experimentRun) return refuse("SPEC_INVALID", "evidence_not_experiment", "The cited run is not an experiment run.");
  const revision = getExperimentRevision(experimentRun.experimentRevisionId);
  if (!revision || revision.hypothesisId !== H_CMP_2_RULE.hypothesisId) {
    return refuse("SPEC_INVALID", "evidence_wrong_hypothesis", `The cited run does not test ${H_CMP_2_RULE.hypothesisId}.`);
  }
  if (revision.config.hypothesisVersion !== H_CMP_2_RULE.version) {
    return refuse("SPEC_INVALID", "evidence_hypothesis_version", `The cited run tests another version of ${H_CMP_2_RULE.hypothesisId}.`);
  }
  if (experimentRun.purpose !== "qualification") return refuse("SPEC_INVALID", "evidence_not_qualification", "The cited run is a development run; only a held-out qualification run decides.");
  let verified: Awaited<ReturnType<typeof verifiedRunReport>>;
  try { verified = await verifiedRunReport(runId); }
  catch (error) {
    if (!(error instanceof RiemannContractError)) throw error;
    return refuse("SPEC_INVALID", "evidence_report_unverified", "The cited run's report does not verify now; nothing can be admitted on it.",
      { problem: typeof error.details.problem === "string" ? error.details.problem : typeof error.details.reason === "string" ? error.details.reason : null });
  }
  const report = verified.report as Record<string, unknown>;
  if (report.schema !== "riemann-bench-report/v1" || !Array.isArray(report.trials)) {
    return refuse("SPEC_INVALID", "evidence_report_schema", "The cited run's report is not a benchmark report with trials.");
  }
  const evaluation = evaluateHCmp2(report.trials as TrialRecord[]);
  if (!evaluation.decides) return refuse("SPEC_INVALID", "evidence_rule_not_deciding", "The frozen rule decides only on held_out trials.");
  if (evaluation.verdict !== "supported") {
    return refuse("SPEC_INVALID", "evidence_not_supported", `The frozen H-CMP-2 rule says "${evaluation.verdict}" for the cited run.`, { verdict: evaluation.verdict });
  }
  const chunk = revision.config.chunkRawBytes;
  if (typeof chunk !== "number" || !Number.isSafeInteger(chunk) || chunk < 1) return refuse("SPEC_INVALID", "evidence_chunk", "The cited experiment records no chunk size.");
  return {
    evidenceRunId: runId, hypothesisId: "H-CMP-2", hypothesisVersion: 1, experimentRevisionId: revision.experimentRevisionId,
    experimentConfigSha256: revision.configSha256, reportSha256: verified.reportSha256, reportArtifactId: verified.artifactId,
    trialCount: verified.trialCount, verdict: "supported", basis: "frozen rule evaluateHCmp2 over the verified report's held_out trials",
    split: evaluation.split, files: evaluation.files.length, aggregateRatio: evaluation.aggregate.ratio,
    worstFileId: evaluation.worstCase.worstFileId, worstExcessBytes: evaluation.worstCase.worstExcessBytes,
    chunkRawBytes: toCount(chunk), verifiedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Records

export interface ProfileScope {
  readonly dataClass: string;
  readonly maxInputBytes: string;
  readonly codecId: "zstd/v1";
  readonly level: 3;
  readonly chunkRawBytes: string;
  readonly envelope: "not_offered";
  readonly formatContract: string;
  readonly formatVersion: number;
  readonly transformId: string;
  readonly caveats: readonly { id: string; text: string }[];
}

export interface ProfileDecision {
  readonly decisionId: string;
  readonly profileId: string;
  readonly decision: ProfileDecisionKind;
  readonly previousDecisionId: string | null;
  /** For a retirement, the admission it ends; null for an admission. */
  readonly admissionId: string | null;
  readonly dataClass: string;
  readonly evidenceRunId: string | null;
  readonly evidence: Record<string, unknown>;
  readonly scope: Record<string, unknown>;
  readonly operator: string;
  readonly rationale: string;
  readonly createdAt: string;
}

interface DecisionRow {
  id: string; profile_id: string; decision: ProfileDecisionKind; previous_decision_id: string | null; admission_id: string | null; data_class: string;
  evidence_run_id: string | null; evidence_json: string; scope_json: string; operator: string; rationale: string; created_at: string;
}

function rowToDecision(row: DecisionRow): ProfileDecision {
  return {
    decisionId: row.id, profileId: row.profile_id, decision: row.decision, previousDecisionId: row.previous_decision_id, admissionId: row.admission_id,
    dataClass: row.data_class, evidenceRunId: row.evidence_run_id, evidence: JSON.parse(row.evidence_json), scope: JSON.parse(row.scope_json),
    operator: row.operator, rationale: row.rationale, createdAt: row.created_at,
  };
}

export function getProfileDecision(decisionId: string): ProfileDecision | null {
  if (!isUuid(decisionId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_profile_decisions WHERE id = ?").get(decisionId) as DecisionRow | undefined;
  return row ? rowToDecision(row) : null;
}

/** The chain's tail for a profile (its current decision), or null when none was ever made. */
export function currentProfileDecision(profileId: string): ProfileDecision | null {
  const row = cockpitDb().prepare(`SELECT d.* FROM riemann_profile_decisions d WHERE d.profile_id = ?
    AND NOT EXISTS (SELECT 1 FROM riemann_profile_decisions n WHERE n.previous_decision_id = d.id)`).get(profileId) as DecisionRow | undefined;
  return row ? rowToDecision(row) : null;
}

/** Every decision for a profile, newest first (bounded). */
export function listProfileDecisions(profileId: string): ProfileDecision[] {
  return (cockpitDb().prepare("SELECT * FROM riemann_profile_decisions WHERE profile_id = ? ORDER BY created_at DESC, id DESC LIMIT 200").all(profileId) as unknown as DecisionRow[]).map(rowToDecision);
}

/** The current admission of a profile: its tail when that is an admit_profile decision; null otherwise. */
export function currentAdmission(profileId: string): ProfileDecision | null {
  const tail = currentProfileDecision(profileId);
  return tail && tail.decision === "admit_profile" ? tail : null;
}

function checkText(value: unknown, pattern: RegExp, field: string, reason: string): string {
  if (typeof value !== "string" || !pattern.test(value) || value.trim() !== value) {
    return refuse("SPEC_INVALID", reason, `${field} is required: printable text without surrounding spaces (${field === "operator" ? "1–80" : "1–1000"} characters).`);
  }
  return value;
}

function onlyFields(body: Record<string, unknown>, allowed: readonly string[], decision: string): void {
  for (const key of Object.keys(body)) {
    if (key !== "apiVersion" && !allowed.includes(key)) refuse("SPEC_INVALID", "field_not_for_decision", `${key} does not belong to ${decision}.`, { field: key.slice(0, 64) });
  }
}

/**
 * Records one operator decision. Admission verifies the cited evidence first (async); the write is one transaction
 * that re-reads the chain tail and refuses a stale expectedCurrentDecisionId. The same Idempotency-Key and request
 * replays the recorded decision; a different request under that key is IDEMPOTENCY_CONFLICT.
 */
export async function recordProfileDecision(body: Record<string, unknown>, idempotencyKey: string): Promise<{ decision: ProfileDecision; replayed: boolean }> {
  const kind = body.decision;
  if (kind !== "admit_profile" && kind !== "retire_profile") return refuse("SPEC_INVALID", "decision_unknown", "decision must be admit_profile or retire_profile.");
  if (body.profileId !== ADAPTIVE_PCM_PROFILE_ID) return refuse("SPEC_INVALID", "profile_unknown", `profileId must name an installed profile (${ADAPTIVE_PCM_PROFILE_ID}).`);
  const operator = checkText(body.operator, OPERATOR, "operator", "operator_invalid");
  const rationale = checkText(body.rationale, RATIONALE, "rationale", "rationale_invalid");
  if (!Object.prototype.hasOwnProperty.call(body, "expectedCurrentDecisionId")) {
    return refuse("SPEC_INVALID", "expected_decision_required", "expectedCurrentDecisionId is required: the profile's current decision ID, or null when it has none.");
  }
  const expected = body.expectedCurrentDecisionId;
  if (expected !== null && !isUuid(expected)) return refuse("INVALID_ID", "expected_decision_id", "expectedCurrentDecisionId must be null or a canonical UUID v4.");
  const profileId = ADAPTIVE_PCM_PROFILE_ID;

  let normalized: Record<string, unknown>;
  let evidence: ProfileEvidence | null = null;
  let scope: ProfileScope | null = null;
  if (kind === "admit_profile") {
    onlyFields(body, ["decision", "profileId", "dataClass", "evidenceRunId", "scope", "acknowledgedCaveats", "operator", "rationale", "expectedCurrentDecisionId"], kind);
    if (body.dataClass !== ADAPTIVE_PCM_PROFILE.dataClass) return refuse("SPEC_INVALID", "data_class", `This profile is qualified for data class ${ADAPTIVE_PCM_PROFILE.dataClass} only.`);
    const rawScope = body.scope;
    if (!rawScope || typeof rawScope !== "object" || Array.isArray(rawScope) || Object.keys(rawScope).join(",") !== "maxInputBytes") {
      return refuse("SPEC_INVALID", "scope_shape", "scope must be exactly {maxInputBytes}.");
    }
    const max = (rawScope as Record<string, unknown>).maxInputBytes;
    if (!isCount(max) || BigInt(max) < BigInt(1) || BigInt(max) > BigInt(ADAPTIVE_PCM_PROFILE.maxInputBytesCeiling)) {
      return refuse("SPEC_INVALID", "scope_max_input_bytes", `scope.maxInputBytes must be a decimal string from 1 to ${ADAPTIVE_PCM_PROFILE.maxInputBytesCeiling}.`);
    }
    const acks = body.acknowledgedCaveats;
    if (!Array.isArray(acks) || acks.length !== PROFILE_CAVEAT_IDS.length || new Set(acks).size !== acks.length || !PROFILE_CAVEAT_IDS.every((id) => acks.includes(id))) {
      return refuse("SPEC_INVALID", "caveats_unacknowledged", `acknowledgedCaveats must name every caveat exactly once: ${PROFILE_CAVEAT_IDS.join(", ")}.`);
    }
    if (!isUuid(body.evidenceRunId)) return refuse("INVALID_ID", "evidence_run_id", "evidenceRunId must be a canonical UUID v4 run ID.");
    normalized = { decision: kind, profileId, dataClass: ADAPTIVE_PCM_PROFILE.dataClass, evidenceRunId: body.evidenceRunId, scope: { maxInputBytes: max }, acknowledgedCaveats: [...PROFILE_CAVEAT_IDS], operator, rationale, expectedCurrentDecisionId: expected };
  } else {
    onlyFields(body, ["decision", "profileId", "admissionId", "operator", "rationale", "expectedCurrentDecisionId"], kind);
    if (!isUuid(body.admissionId)) return refuse("INVALID_ID", "admission_id", "admissionId must be the canonical UUID v4 of the admission to retire.");
    normalized = { decision: kind, profileId, admissionId: body.admissionId, operator, rationale, expectedCurrentDecisionId: expected };
  }
  const requestSha256 = canonicalSha256(normalized);
  const prior = findRequestKey(DECISIONS_SCOPE, idempotencyKey);
  if (prior) {
    if (prior.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already recorded a different decision.");
    return { decision: getProfileDecision(prior.subjectId)!, replayed: true };
  }
  if (kind === "admit_profile") {
    evidence = await verifyProfileEvidence(normalized.evidenceRunId);
    scope = {
      dataClass: ADAPTIVE_PCM_PROFILE.dataClass, maxInputBytes: (normalized.scope as { maxInputBytes: string }).maxInputBytes,
      codecId: ADAPTIVE_PCM_PROFILE.codecId, level: ADAPTIVE_PCM_PROFILE.level, chunkRawBytes: evidence.chunkRawBytes, envelope: "not_offered",
      formatContract: ADAPTIVE_PCM_PROFILE.contract, formatVersion: ADAPTIVE_PCM_PROFILE.formatVersion, transformId: ADAPTIVE_PCM_PROFILE.transformId,
      caveats: ADAPTIVE_PCM_PROFILE.caveats.map((c) => ({ id: c.id, text: c.text })),
    };
  }
  return riemannWrite(() => {
    const raced = findRequestKey(DECISIONS_SCOPE, idempotencyKey);
    if (raced) {
      if (raced.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already recorded a different decision.");
      return { decision: getProfileDecision(raced.subjectId)!, replayed: true };
    }
    const tail = currentProfileDecision(profileId);
    if ((tail?.decisionId ?? null) !== expected) {
      refuse("STALE_REVISION", "decision_changed", "The profile's current decision differs from expectedCurrentDecisionId; read it again.", { currentDecisionId: tail?.decisionId ?? null });
    }
    let admissionId: string | null = null;
    let dataClass: string = ADAPTIVE_PCM_PROFILE.dataClass;
    if (kind === "admit_profile") {
      if (tail?.decision === "admit_profile") refuse("SPEC_INVALID", "already_admitted", "The profile is already admitted; retire that admission first.", { admissionId: tail.decisionId });
    } else {
      if (!tail || tail.decision !== "admit_profile" || tail.decisionId !== normalized.admissionId) {
        refuse("SPEC_INVALID", "not_current_admission", "admissionId is not the profile's current admission.");
      }
      admissionId = tail!.decisionId;
      dataClass = tail!.dataClass;
    }
    const id = randomUUID();
    cockpitDb().prepare(`INSERT INTO riemann_profile_decisions (id, profile_id, decision, previous_decision_id, admission_id, data_class, evidence_run_id,
      evidence_json, scope_json, operator, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, profileId, kind, tail?.decisionId ?? null, admissionId, dataClass, evidence ? evidence.evidenceRunId : null,
        canonicalJson(evidence ?? { retires: admissionId }), canonicalJson(scope ?? {}), operator, rationale, new Date().toISOString());
    insertRequestKey(DECISIONS_SCOPE, idempotencyKey, requestSha256, id);
    return { decision: getProfileDecision(id)!, replayed: false };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Profile artifacts

export interface ProfileArtifactRecord {
  readonly artifactId: string;
  readonly profileId: string;
  readonly admissionId: string;
  readonly runId: string;
  readonly sourceArtifactId: string;
  readonly sourceSha256: string;
  readonly sourceBytes: string;
  readonly createdAt: string;
}

/** Inside the caller's settling transaction. */
export function insertProfileArtifact(input: Omit<ProfileArtifactRecord, "createdAt">): void {
  cockpitDb().prepare(`INSERT INTO riemann_profile_artifacts (artifact_id, profile_id, admission_id, run_id, source_artifact_id, source_sha256, source_bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(input.artifactId, input.profileId, input.admissionId, input.runId, input.sourceArtifactId, input.sourceSha256, BigInt(input.sourceBytes), new Date().toISOString());
}

export function getProfileArtifact(artifactId: string): ProfileArtifactRecord | null {
  if (!isUuid(artifactId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_profile_artifacts WHERE artifact_id = ?").get(artifactId) as
    { artifact_id: string; profile_id: string; admission_id: string; run_id: string; source_artifact_id: string; source_sha256: string; source_bytes: number | bigint; created_at: string } | undefined;
  return row ? {
    artifactId: row.artifact_id, profileId: row.profile_id, admissionId: row.admission_id, runId: row.run_id, sourceArtifactId: row.source_artifact_id,
    sourceSha256: row.source_sha256, sourceBytes: BigInt(row.source_bytes).toString(10), createdAt: row.created_at,
  } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Eligibility and the status view (P15-T03: from immutable records, never a UI flag)

/** The newest H-CMP-2 qualification runs that could serve as evidence (bounded), newest first. */
function candidateEvidenceRuns(): string[] {
  return (cockpitDb().prepare(`SELECT er.run_id AS run_id FROM riemann_experiment_runs er
    JOIN riemann_experiment_revisions r ON r.id = er.experiment_revision_id
    WHERE r.hypothesis_id = ? AND er.purpose = 'qualification' ORDER BY er.created_at DESC, er.run_id DESC LIMIT 10`).all(H_CMP_2_RULE.hypothesisId) as { run_id: string }[]).map((r) => r.run_id);
}

export interface Eligibility { readonly eligible: boolean; readonly evidenceRunId: string | null; readonly reason: string; readonly evidence: ProfileEvidence | null }

/** Eligible iff some H-CMP-2 qualification run verifies NOW with a supported verdict; missing evidence is ineligible. */
export async function profileEligibility(): Promise<Eligibility> {
  let last = "no_qualification";
  for (const runId of candidateEvidenceRuns()) {
    try {
      const evidence = await verifyProfileEvidence(runId);
      return { eligible: true, evidenceRunId: runId, reason: "supported", evidence };
    } catch (error) {
      if (!(error instanceof RiemannContractError)) throw error;
      if (last === "no_qualification") last = typeof error.details.reason === "string" ? error.details.reason : "evidence_unverified";
    }
  }
  return { eligible: false, evidenceRunId: null, reason: last, evidence: null };
}

/** Reads a recorded artifact's bytes after re-hashing them (bounded by the caller). */
async function verifiedBytes(artifact: ArtifactRecord): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await hashVerifiedFile(resolveLocator(artifact.locator), { byteLength: BigInt(artifact.byteLength), sha256: artifact.sha256 }, (c) => { chunks.push(Uint8Array.from(c)); });
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

const SOURCE_KINDS = new Set(["opaque-source", "restored-file"]);

/** Whether this artifact may be exported under the profile with `maxInputBytes`; reads at most that many bytes. */
export async function artifactEligibility(artifact: ArtifactRecord, maxInputBytes: number): Promise<SourceEligibility & { bytes: Uint8Array | null }> {
  if (!SOURCE_KINDS.has(artifact.kind)) {
    return { eligible: false, reason: "source_kind", detail: `A ${artifact.kind} is not a PCM WAV source; the profile packs an uploaded or restored file.`, wav: null, bytes: null };
  }
  if (BigInt(artifact.byteLength) > BigInt(maxInputBytes)) {
    return { eligible: false, reason: "source_too_large", detail: `The source is ${artifact.byteLength} bytes; this admission covers sources up to ${maxInputBytes} bytes.`, wav: null, bytes: null };
  }
  let bytes: Uint8Array;
  try { bytes = await verifiedBytes(artifact); }
  catch { return { eligible: false, reason: "source_unreadable", detail: "The source's stored bytes no longer match its record.", wav: null, bytes: null }; }
  return { ...sourceEligibility(bytes, maxInputBytes), bytes };
}

function decisionView(d: ProfileDecision | null): Record<string, unknown> | null {
  if (!d) return null;
  return {
    decisionId: d.decisionId, decision: d.decision, previousDecisionId: d.previousDecisionId, admissionId: d.admissionId, dataClass: d.dataClass,
    evidenceRunId: d.evidenceRunId, evidence: d.evidence, scope: d.scope, operator: d.operator, rationale: d.rationale, createdAt: d.createdAt,
  };
}

export { decisionView as profileDecisionView };

/**
 * The profile as the Exports view needs it: identity, eligibility (from verified evidence), the current decision, and,
 * when `artifactId` names a recorded artifact, whether that source may use the profile under the current admission.
 */
export async function profileStatus(input: { artifactId?: string | null } = {}): Promise<Record<string, unknown>> {
  const eligibility = await profileEligibility();
  const current = currentProfileDecision(ADAPTIVE_PCM_PROFILE_ID);
  const admission = current && current.decision === "admit_profile" ? current : null;
  const state = admission ? "admitted" : !eligibility.eligible ? "not_eligible" : current?.decision === "retire_profile" ? "retired" : "eligible_not_admitted";
  let source: Record<string, unknown> | null = null;
  if (input.artifactId) {
    const artifact = getArtifact(input.artifactId);
    if (!artifact) source = { artifactId: input.artifactId, eligible: false, reason: "source_unknown", detail: "No recorded artifact has that ID." };
    else {
      const max = admission ? Number((admission.scope as { maxInputBytes?: string }).maxInputBytes ?? 0) : ADAPTIVE_PCM_PROFILE.maxInputBytesCeiling;
      const e = await artifactEligibility(artifact, max);
      source = { artifactId: artifact.artifactId, eligible: e.eligible, reason: e.reason, detail: e.detail, wav: e.wav };
    }
  }
  return {
    profileId: ADAPTIVE_PCM_PROFILE_ID, label: ADAPTIVE_PCM_PROFILE.label, armId: ADAPTIVE_PCM_PROFILE.armId, hypothesisId: ADAPTIVE_PCM_PROFILE.hypothesisId,
    formatContract: ADAPTIVE_PCM_PROFILE.contract, formatVersion: ADAPTIVE_PCM_PROFILE.formatVersion, dataClass: ADAPTIVE_PCM_PROFILE.dataClass,
    maxInputBytesCeiling: String(ADAPTIVE_PCM_PROFILE.maxInputBytesCeiling), caveats: ADAPTIVE_PCM_PROFILE.caveats,
    state,
    eligibility: { eligible: eligibility.eligible, evidenceRunId: eligibility.evidenceRunId, reason: eligibility.reason,
      aggregateRatio: eligibility.evidence?.aggregateRatio ?? null, files: eligibility.evidence?.files ?? null },
    currentDecision: decisionView(current),
    admission: decisionView(admission),
    source,
  };
}
