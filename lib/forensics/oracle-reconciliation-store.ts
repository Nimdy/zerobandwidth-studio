import "server-only";
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { cockpitDb, cockpitDbPath } from "@/lib/server/sqlite";
import { readExistingCockpitDb, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import { ForensicError, forensicId, parseForensicAudit, parseForensicReceipt, parseExperimentSpec, parseExperimentAttempt, parseDerivation, type ForensicAuditEvent } from "./contracts";
import { forensicRoots, hashForensicFile, verifyArtifact } from "./storage";

import { canonicalForensicJson, forensicHash, type ForensicJsonObject } from "./canonical";
import { withForensicWriteFence, appendForensicAudit } from "./store";
import {
  ORACLE_RECONCILIATION_PROOF_MAX_BYTES, ORACLE_RECONCILIATION_SUFFIX,
  parseOracleReconciliationProofRef, parseOracleReconciliationAuthority, parseOracleStageAuthorityBinding,
  parseOracleReconciliationDisqualification, semanticOracleReconciliationCandidateSha256,
  oracleReconciliationLogicalStageKey, oracleReconciliationStageKey,
  type OracleProofRef, type OracleReconciliationAuthority, type OracleStageAuthorityBinding,
  type OracleReconciliationDisqualification,
} from "./oracle-reconciliation-contracts";
import { validateOracleReconciliationSubjectJoin, validateOracleStageStorageJoin } from "./oracle-reconciliation-storage-contracts";
import { validateOracleReconciliationChild, validateOracleStageReceiptCitation } from "./oracle-reconciliation-child";

type ProofRef = OracleProofRef;
const proofRef = parseOracleReconciliationProofRef;
const same = (a: unknown, b: unknown): boolean => canonicalForensicJson(a) === canonicalForensicJson(b);
type Reader = Pick<ReadOnlySqliteDatabase, "prepare">;
interface Row { id: string; case_id: string; created_at: string; payload_json: string; payload_sha256: string }
const tables = ["forensic_oracle_reconciliations", "forensic_oracle_stage_bindings", "forensic_oracle_reconciliation_requests", "forensic_oracle_stage_claims"] as const;

function refuse(message: string): never { throw new ForensicError(message, 409, "oracle-reconciliation-integrity"); }
function inside(root: string, candidate: string): boolean { const relative = path.relative(root, candidate); return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative); }
function isolated(root: string): void {
  if (!path.isAbsolute(root) || !inside(os.tmpdir(), root) || !inside(root, cockpitDbPath()) || !inside(root, forensicRoots().root)) refuse("Reconciliation writes require an explicit isolated temporary store.");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 || fs.realpathSync(root) !== root) refuse("Reconciliation isolated root is not a private real directory.");
  for (const target of [cockpitDbPath(), forensicRoots().root]) {
    let current = root;
    for (const component of path.relative(root, target).split(path.sep)) {
      current = path.join(current, component);
      let observed;
      try { observed = fs.lstatSync(current); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") break; throw error; }
      if (observed.isSymbolicLink() || (current !== cockpitDbPath() && (observed.mode & 0o077) !== 0) || observed.uid !== process.getuid?.()) refuse("Reconciliation isolated path is aliased or not owner-private.");
      if (current === cockpitDbPath()) {
        if (!observed.isFile() || observed.nlink !== 1) refuse("Reconciliation isolated database has an unsafe file identity.");
      } else if (!observed.isDirectory()) refuse("Reconciliation isolated ancestor is not a directory.");
    }
  }
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    try { const sidecar = fs.lstatSync(`${cockpitDbPath()}${suffix}`); if (!sidecar.isFile() || sidecar.nlink !== 1 || sidecar.uid !== process.getuid?.()) refuse("Reconciliation database sidecar is aliased."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}

function proofPath(ref: ProofRef): string { return path.join(forensicRoots().root, ref.namespace, ref.sha256.slice(0, 2), ref.sha256); }
export async function readOracleReconciliationProof(input: ProofRef): Promise<Buffer> {
  const ref = proofRef(input), chunks: Buffer[] = [];
  const observed = await hashForensicFile(proofPath(ref), ref.byteLength, async bytes => { chunks.push(Buffer.from(bytes)); });
  if (observed.sha256 !== ref.sha256 || observed.byteLength !== ref.byteLength) refuse("Reconciliation proof integrity differs.");
  return Buffer.concat(chunks);
}
async function privateDirectory(root: string, target: string): Promise<void> {
  let current = root;
  for (const component of path.relative(root, target).split(path.sep)) {
    current = path.join(current, component);
    await fs.promises.mkdir(current, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    const stat = await fs.promises.lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) refuse("Reconciliation proof namespace is not private.");
    // EEXIST can be an interrupted mkdir whose parent entry was never synced.
    await syncDirectory(path.dirname(current));
  }
}
async function syncDirectory(dir: string): Promise<void> {
  const handle = await fs.promises.open(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}
async function installProof(root: string, data: Uint8Array, format: ProofRef["format"]): Promise<ProofRef> {
  isolated(root);
  if (!(data instanceof Uint8Array) || data.byteLength < 1 || data.byteLength > ORACLE_RECONCILIATION_PROOF_MAX_BYTES) refuse("Reconciliation proof must be bounded bytes.");
  const bytes = Buffer.from(data), ref = proofRef({ namespace: "oracle-reconciliation-proofs/v1", sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, format });
  const final = proofPath(ref), dir = path.dirname(final);
  await privateDirectory(root, dir); isolated(root);
  try {
    await fs.promises.lstat(final); await readOracleReconciliationProof(ref);
    // A prior attempt may have linked the final entry but failed before this barrier.
    await syncDirectory(dir);
    return ref;
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const temporary = path.join(dir, `.${randomUUID()}.part`);
  const handle = await fs.promises.open(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(bytes); await handle.chmod(0o400); await handle.sync(); } finally { await handle.close(); }
  isolated(root);
  await fs.promises.link(temporary, final).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  await fs.promises.unlink(temporary); await syncDirectory(dir);
  await readOracleReconciliationProof(ref);
  return ref;
}
function record<T>(db: Reader, table: string, id: string, parse: (input: unknown) => T): T | null {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) as Row | undefined;
  if (!row) return null;
  const value = parse(JSON.parse(row.payload_json)), r = value as Record<string, unknown>;
  const caseId = table === "forensic_oracle_reconciliations" ? (r.subject as { caseId: string }).caseId : r.caseId;
  const at = table === "forensic_receipts" ? r.sealedAt : table === "forensic_audit" ? r.at : r.createdAt;
  if (forensicHash(value) !== row.payload_sha256 || canonicalForensicJson(value) !== row.payload_json || r.id !== row.id || caseId !== row.case_id || at !== row.created_at) refuse("Reconciliation stored record integrity differs.");
  return value;
}
function required<T>(value: T | null | undefined): T { if (value == null) refuse("Reconciliation dependency is missing."); return value; }
function subject(db: Reader, authority: OracleReconciliationAuthority): void {
  const s = authority.subject;
  const receipt = required(record(db, "forensic_receipts", s.originalReceiptId, parseForensicReceipt));
  const spec = required(record(db, "forensic_experiments", s.trainingSpecId, parseExperimentSpec));
  const attempt = required(record(db, "forensic_attempts", s.originalAttemptId, parseExperimentAttempt));
  const ids = db.prepare("SELECT id FROM forensic_derivations WHERE json_extract(payload_json,'$.attemptId')=? ORDER BY id").all(s.originalAttemptId) as { id: string }[];
  const derivations = ids.map(r => required(record(db, "forensic_derivations", r.id, parseDerivation)));
  validateOracleReconciliationSubjectJoin(authority, receipt, spec, attempt, derivations, db.prepare("SELECT * FROM cockpit_jobs WHERE id=?").get(s.originalJobId));
}
function authorityById(db: Reader, id: string): OracleReconciliationAuthority | null {
  const a = record(db, tables[0], id, parseOracleReconciliationAuthority);
  if (a) subject(db, a);
  return a;
}
function authorityBySubject(db: Reader, caseId: string, attemptId: string): OracleReconciliationAuthority | null {
  const found = db.prepare("SELECT id FROM forensic_oracle_reconciliations WHERE case_id=? AND json_extract(payload_json,'$.subject.originalAttemptId')=?").get(caseId, attemptId) as { id: string } | undefined;
  return found ? authorityById(db, found.id) : null;
}
function read<T>(query: (db: Reader) => T): T | null {
  return readExistingCockpitDb(db => {
    const present = tables.filter(name => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name));
    if (!present.length) return null;
    if (present.length !== tables.length) refuse("Reconciliation storage schema is incomplete.");
    return query(db);
  });
}
/** Reads never initialize, migrate or repair a store, or convert a failed receipt. */
export function readOracleReconciliation(id: string): OracleReconciliationAuthority | null { forensicId(id); return read(db => authorityById(db, id)); }
export function findOracleReconciliation(caseId: string, originalAttemptId: string): OracleReconciliationAuthority | null { forensicId(caseId); forensicId(originalAttemptId); return read(db => authorityBySubject(db, caseId, originalAttemptId)); }
function bindingById(db: Reader, id: string, depth = 0): OracleStageAuthorityBinding | null {
  if (depth > ORACLE_RECONCILIATION_SUFFIX.length) refuse("Reconciliation parent chain is cyclic.");
  const b = record(db, tables[1], id, parseOracleStageAuthorityBinding);
  if (!b) return null;
  const a = required(authorityById(db, b.campaignOrderPrerequisite.id));
  const spec = required(record(db, "forensic_experiments", b.child.specId, parseExperimentSpec)), attempt = required(record(db, "forensic_attempts", b.child.attemptId, parseExperimentAttempt));
  const claim = db.prepare("SELECT * FROM forensic_oracle_stage_claims WHERE binding_id=?").get(b.id) as Record<string, string> | undefined;
  if (!claim || claim.case_id !== b.caseId || claim.spec_id !== b.child.specId || claim.attempt_id !== b.child.attemptId || claim.job_id !== b.child.jobId || claim.created_at !== b.createdAt || claim.stage_key !== oracleReconciliationStageKey(b) || claim.logical_stage_key !== oracleReconciliationLogicalStageKey(b)) refuse("Reconciliation child claim differs.");
  const p = b.directArtifactParent;
  const parent = p.kind === "completed-receipt" ? required(record(db, "forensic_receipts", p.receipt.id, parseForensicReceipt)) : null;
  validateOracleStageStorageJoin(b, a, spec, attempt, db.prepare("SELECT * FROM cockpit_jobs WHERE id=?").get(b.child.jobId), parent);
  const parentReceipt = p.kind === "none" ? undefined : p.kind === "completed-receipt" ? parent! : required(record(db, "forensic_receipts", p.originalReceipt.id, parseForensicReceipt));
  const parentSpec = p.kind === "none" ? undefined : required(record(db, "forensic_experiments", p.spec.id, parseExperimentSpec));
  const parentRow = p.kind === "completed-receipt" ? db.prepare("SELECT id FROM forensic_oracle_stage_bindings WHERE json_extract(payload_json,'$.child.attemptId')=?").get(p.attemptId) as { id: string } | undefined : undefined;
  const parentBinding = p.kind === "completed-receipt" ? required(parentRow && bindingById(db, parentRow.id, depth + 1)) : undefined;
  validateOracleReconciliationChild({ binding: b, authority: a, spec, attempt, parentReceipt, parentSpec, parentBinding });
  return b;
}
export function readOracleStageBinding(attemptId: string): OracleStageAuthorityBinding | null {
  forensicId(attemptId); return read(db => { const found = db.prepare("SELECT id FROM forensic_oracle_stage_bindings WHERE json_extract(payload_json,'$.child.attemptId')=?").get(attemptId) as { id: string } | undefined; return found ? bindingById(db, found.id) : null; });
}
function disqualifications(db: Reader, a: OracleReconciliationAuthority): OracleReconciliationDisqualification[] {
  const rows = db.prepare("SELECT id FROM forensic_audit WHERE case_id=? AND json_extract(payload_json,'$.kind')='oracle-reconciliation-disqualified' AND json_extract(payload_json,'$.subjectId')=? ORDER BY rowid").all(a.subject.caseId, a.id) as { id: string }[];
  return rows.map(row => {
    const event = required(record(db, "forensic_audit", row.id, parseForensicAudit)), d = parseOracleReconciliationDisqualification(event.details);
    if (d.authority.id !== a.id || d.authority.sha256 !== a.authoritySha256) refuse("Reconciliation disqualification authority differs.");
    return d;
  });
}
/** This milestone never makes a structurally valid record operational authority. */
export function readOracleReconciliationDisposition(id: string) {
  forensicId(id); return read(db => { const a = authorityById(db, id); return a ? { authority: a, disqualifications: disqualifications(db, a), publicationAuthorized: false as const, downstreamExecutionAuthorized: false as const } : null; });
}
function insertRecord(table: string, value: { id: string }, caseId: string, at: string): void {
  cockpitDb().prepare(`INSERT INTO ${table}(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)`).run(value.id, caseId, at, canonicalForensicJson(value), forensicHash(value));
}
function proofs(value: unknown): OracleProofRef[] {
  const refs = new Map<string, OracleProofRef>();
  function visit(v: unknown): void {
    if (!v || typeof v !== "object") return;
    if ((v as Record<string, unknown>).namespace === "oracle-reconciliation-proofs/v1") { const ref = proofRef(v); refs.set(`${ref.sha256}:${ref.byteLength}:${ref.format}`, ref); return; }
    for (const child of Object.values(v)) visit(child);
  }
  visit(value); return [...refs.values()];
}
function fileIdentity(file: string): string {
  const st = fs.lstatSync(file, { bigint: true });
  if (!st.isFile() || st.nlink !== BigInt(1) || fs.realpathSync(file) !== file) refuse("Reconciliation evidence file is aliased.");
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(":");
}
async function captureFile(file: string, verify: () => Promise<unknown>, identities: Map<string, string>): Promise<void> {
  const before = fileIdentity(file); await verify();
  if (before !== fileIdentity(file)) refuse("Reconciliation evidence changed during verification.");
  identities.set(file, before);
}
function unchangedFiles(identities: Map<string, string>): void {
  for (const [file, identity] of identities) if (identity !== fileIdentity(file)) refuse("Reconciliation evidence changed before commit.");
}
function reserveWriter(): void {
  // Acquire the existing SQLite writer reservation before reading a competing publication.
  // No row changes; existing busy_timeout is the sole contention policy.
  cockpitDb().prepare("UPDATE forensic_oracle_reconciliation_requests SET created_at=created_at WHERE 0").run();
}
function audit(kind: ForensicAuditEvent["kind"], caseId: string, subjectId: string, details: unknown, at: string): void {
  appendForensicAudit({ id: randomUUID(), caseId, kind, subjectId, details: details as ForensicJsonObject, at, actor: "isolated-reconciliation-store" });
}
function requestKey(key: unknown): asserts key is string { if (typeof key !== "string" || !/^[A-Za-z0-9._-]{1,200}$/.test(key)) refuse("Reconciliation idempotency key is invalid."); }
export interface OracleStorageObservation { sourceClosure: unknown; policy: unknown; serviceHistory: unknown }
interface CommitOptions { idempotencyKey: string; observeCurrent: () => OracleStorageObservation; assertCurrent?: () => void }
function currentObservation(a: OracleReconciliationAuthority, observer: () => OracleStorageObservation): string {
  if (typeof observer !== "function") refuse("A fresh local observation reader is required.");
  const value = observer();
  if (!value || typeof value !== "object" || Array.isArray(value) || !same(Object.keys(value).sort(), ["policy", "serviceHistory", "sourceClosure"])) refuse("Fresh observations require exact source, policy and raw-history material, never a boolean.");
  if (!same(value.sourceClosure, a.interpretation.controlPlaneSupplement.currentSources) || !same(value.policy, a.policy) || forensicHash(value.serviceHistory) !== a.verification.serviceHistoryBeforeSha256) refuse("Fresh source, policy or raw Service history differs from the proof.");
  return forensicHash(value);
}
function assertion(callback?: () => void): void { if (callback && (callback() as unknown) !== undefined) refuse("A freshness assertion cannot substitute a boolean attestation."); }
function existingCommit(db: Reader, a: OracleReconciliationAuthority, key: string): OracleReconciliationAuthority | null {
  const oldById = authorityById(db, a.id), old = authorityBySubject(db, a.subject.caseId, a.subject.originalAttemptId);
  const request = db.prepare("SELECT * FROM forensic_oracle_reconciliation_requests WHERE case_id=? AND idempotency_key=?").get(a.subject.caseId, key) as Record<string, string> | undefined;
  const intent = semanticOracleReconciliationCandidateSha256(a);
  if (oldById && !same(oldById, a)) refuse("Reconciliation identity already names different content.");
  if (old && semanticOracleReconciliationCandidateSha256(old) !== intent) refuse("Reconciliation subject already names another immutable intent.");
  if (request && (!old || request.authority_id !== old.id || request.authority_sha256 !== old.authoritySha256 || request.intent_sha256 !== intent)) refuse("Reconciliation idempotency key conflicts.");
  return old;
}
function recordRequest(a: OracleReconciliationAuthority, key: string): void {
  const db = cockpitDb();
  if (!db.prepare("SELECT 1 FROM forensic_oracle_reconciliation_requests WHERE case_id=? AND idempotency_key=?").get(a.subject.caseId, key)) db.prepare("INSERT INTO forensic_oracle_reconciliation_requests VALUES(?,?,?,?,?,?)").run(a.subject.caseId, key, semanticOracleReconciliationCandidateSha256(a), a.id, a.authoritySha256, a.createdAt);
}
function priorStages(db: Reader, a: OracleReconciliationAuthority, b: OracleStageAuthorityBinding): void {
  const index = ORACLE_RECONCILIATION_SUFFIX.findIndex(s => same(s, b.stage));
  for (const stage of ORACLE_RECONCILIATION_SUFFIX.slice(0, index)) {
    const key = oracleReconciliationLogicalStageKey({ scientificExperimentId: b.scientificExperimentId, stage });
    const claim = db.prepare("SELECT binding_id FROM forensic_oracle_stage_claims WHERE case_id=? AND logical_stage_key=?").get(b.caseId, key) as { binding_id: string } | undefined;
    const prior = required(claim && bindingById(db, claim.binding_id)), receipt = required(record(db, "forensic_receipts", prior.child.attemptId, parseForensicReceipt));
    if (receipt.completion !== "complete" || !same(prior.campaignOrderPrerequisite, b.campaignOrderPrerequisite)) refuse("Reconciliation stage predecessor is not complete under this authority.");
    validateOracleStageReceiptCitation(prior, a, receipt);
  }
}

/** Mutations exist only behind an explicit isolated-root capability. No live policy or environment bypass. */
export function openIsolatedOracleReconciliationStore(root: string) {
  isolated(root);
  const selectedDb = cockpitDbPath(), selectedObjects = forensicRoots().root, originalRoot = fs.lstatSync(root);
  const check = () => { isolated(root); const current = fs.lstatSync(root); if (cockpitDbPath() !== selectedDb || forensicRoots().root !== selectedObjects || current.dev !== originalRoot.dev || current.ino !== originalRoot.ino) refuse("Reconciliation isolated capability changed roots."); };
  return Object.freeze({ root,
    installProof: (bytes: Uint8Array, format: ProofRef["format"]) => { check(); return installProof(root, bytes, format); },
    async commitAuthority(input: OracleReconciliationAuthority, options: CommitOptions) {
      check(); const a = parseOracleReconciliationAuthority(input); requestKey(options.idempotencyKey);
      // Existing intent is returned unchanged even if a later disqualification denies its use.
      const old = read(db => existingCommit(db, a, options.idempotencyKey));
      const identities = new Map<string, string>();
      const observation = old ? null : currentObservation(a, options.observeCurrent);
      if (!old) {
        for (const ref of proofs(a)) await captureFile(proofPath(ref), () => readOracleReconciliationProof(ref), identities);
        const spec = readExistingCockpitDb(db => required(record(db, "forensic_experiments", a.subject.trainingSpecId, parseExperimentSpec)));
        for (const artifact of [...required(spec).inputs.map(i => i.artifact), ...a.outputs.inventory.map(row => row.artifact)]) {
          const file = path.join(forensicRoots()[artifact.storage], artifact.sha256.slice(0, 2), artifact.sha256);
          await captureFile(file, () => verifyArtifact(artifact), identities);
        }
      }
      return withForensicWriteFence(check, () => {
        reserveWriter(); const db = cockpitDb(), existing = existingCommit(db, a, options.idempotencyKey);
        if (existing) { recordRequest(existing, options.idempotencyKey); return { authority: existing, replayed: true, isolated: true as const }; }
        assertion(options.assertCurrent); unchangedFiles(identities);
        if (currentObservation(a, options.observeCurrent) !== observation) refuse("Publication observation changed before commit.");
        subject(db, a);
        // A second O0 attempt in any generation of this experiment is a retry conflict.
        const attempts = db.prepare("SELECT payload_json FROM forensic_experiments WHERE case_id=? AND json_extract(payload_json,'$.parameters.oracleInit.experimentId')=? AND json_extract(payload_json,'$.parameters.oracleInit.arm')='oracle' AND json_extract(payload_json,'$.parameters.oracleInit.stage') IN ('train','render','evaluate','consistency')").all(a.subject.caseId, a.subject.scientificExperimentId) as { payload_json: string }[];
        if (attempts.length !== 1 || JSON.parse(attempts[0].payload_json).id !== a.subject.trainingSpecId) refuse("An existing oracle retry or downstream intent conflicts with reconciliation.");
        insertRecord(tables[0], a, a.subject.caseId, a.createdAt); recordRequest(a, options.idempotencyKey);
        audit("oracle-reconciliation-published", a.subject.caseId, a.id, { authorityId: a.id, authoritySha256: a.authoritySha256, intentSha256: semanticOracleReconciliationCandidateSha256(a), isolated: true }, a.createdAt);
        assertion(options.assertCurrent); unchangedFiles(identities);
        if (currentObservation(a, options.observeCurrent) !== observation) refuse("Publication observation changed during commit.");
        return { authority: a, replayed: false, isolated: true as const };
      });
    },
    commitStageBinding(input: OracleStageAuthorityBinding, assertCurrent?: () => void) {
      check(); const b = parseOracleStageAuthorityBinding(input);
      return withForensicWriteFence(check, () => {
        reserveWriter(); const db = cockpitDb(), old = bindingById(db, b.id);
        if (old) { if (!same(old, b)) refuse("Reconciliation binding identity already names different content."); return { binding: old, replayed: true, isolated: true as const }; }
        assertion(assertCurrent); const a = required(authorityById(db, b.campaignOrderPrerequisite.id));
        if (disqualifications(db, a).length) refuse("Reconciliation authority is disqualified.");
        priorStages(db, a, b);
        const spec = required(record(db, "forensic_experiments", b.child.specId, parseExperimentSpec)), attempt = required(record(db, "forensic_attempts", b.child.attemptId, parseExperimentAttempt)), p = b.directArtifactParent;
        const parentReceipt = p.kind === "none" ? undefined : required(record(db, "forensic_receipts", p.kind === "completed-receipt" ? p.receipt.id : p.originalReceipt.id, parseForensicReceipt));
        const parentSpec = p.kind === "none" ? undefined : required(record(db, "forensic_experiments", p.spec.id, parseExperimentSpec));
        const parentBindingRow = p.kind === "completed-receipt" ? db.prepare("SELECT id FROM forensic_oracle_stage_bindings WHERE json_extract(payload_json,'$.child.attemptId')=?").get(p.attemptId) as { id: string } | undefined : undefined;
        const parentBinding = p.kind === "completed-receipt" ? required(parentBindingRow && bindingById(db, parentBindingRow.id)) : undefined;
        validateOracleReconciliationChild({ binding: b, authority: a, spec, attempt, parentReceipt, parentSpec, parentBinding });
        validateOracleStageStorageJoin(b, a, spec, attempt, db.prepare("SELECT * FROM cockpit_jobs WHERE id=?").get(b.child.jobId), p.kind === "completed-receipt" ? parentReceipt : null, true);
        insertRecord(tables[1], b, b.caseId, b.createdAt); // SQL atomically inserts the unique claim.
        audit("oracle-stage-authority-bound", b.caseId, b.id, { authorityId: a.id, authoritySha256: a.authoritySha256, bindingId: b.id, bindingSha256: b.bindingSha256, isolated: true }, b.createdAt);
        assertion(assertCurrent); return { binding: b, replayed: false, isolated: true as const };
      });
    },
    assertUse(input: OracleStageAuthorityBinding, phase: "launch" | "resume" | "seal", assertCurrent: () => void) {
      check(); const supplied = parseOracleStageAuthorityBinding(input);
      if (!["launch", "resume", "seal"].includes(phase) || typeof assertCurrent !== "function") refuse("A phase and fresh external observations are required.");
      return withForensicWriteFence(check, () => {
        reserveWriter(); const db = cockpitDb(), b = required(bindingById(db, supplied.id));
        if (!same(b, supplied)) refuse("Pending child binding changed.");
        const a = required(authorityById(db, b.campaignOrderPrerequisite.id));
        if (disqualifications(db, a).length) refuse("Pending child authority is disqualified.");
        priorStages(db, a, b);
        const attempt = required(record(db, "forensic_attempts", b.child.attemptId, parseExperimentAttempt));
        if (phase === "launch" ? attempt.status !== "queued" : !["queued", "running"].includes(attempt.status)) refuse("Child phase does not match its pending attempt.");
        if (record(db, "forensic_receipts", b.child.attemptId, parseForensicReceipt)) refuse("A sealed child cannot launch or resume again.");
        assertion(assertCurrent);
        // An injected freshness observer may itself append a denial in this shared transaction.
        if (disqualifications(db, a).length) refuse("Pending child authority changed during observation.");
        return { binding: b, phase, isolated: true as const, downstreamExecutionAuthorized: false as const };
      });
    },
    async disqualify(input: OracleReconciliationDisqualification) {
      check(); const d = parseOracleReconciliationDisqualification(input);
      for (const ref of d.evidence) await readOracleReconciliationProof(ref);
      return withForensicWriteFence(check, () => {
        reserveWriter(); const db = cockpitDb(), a = required(authorityById(db, d.authority.id));
        if (a.subject.caseId !== d.caseId || a.authoritySha256 !== d.authority.sha256) refuse("Disqualification selects another authority.");
        const old = record(db, "forensic_audit", d.id, parseForensicAudit);
        if (old) { if (old.kind !== "oracle-reconciliation-disqualified" || !same(old.details, d)) refuse("Disqualification identity conflicts."); return d; }
        appendForensicAudit({ id: d.id, caseId: d.caseId, kind: "oracle-reconciliation-disqualified", actor: "isolated-reconciliation-store", at: d.createdAt, subjectId: a.id, details: d as unknown as ForensicJsonObject });
        return d;
      });
    },
  });
}
