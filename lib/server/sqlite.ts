import { isPrismAttentionMeasurementEvent } from "@/lib/receipts/prism-attention";
import { foldPrismAttentionObservations } from "@/lib/receipts/prism-attention-fold";
import {foldPrismFaceStops,isPrismFaceStopEvent} from "@/lib/receipts/prism-face-stop";
import type { JsonValue } from "@/lib/receipts/types";
import { foldPrismFaceObservations, isPrismFaceMeasurementEvent } from "@/lib/receipts/prism-face-observation";
import "server-only";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import {
  parseStoredCharacterManagedReferenceAcceptanceJson,
  registeredCharacterManagedReferenceCandidateJsonIsValid,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  parseStoredCharacterManagedReferenceOutputCandidateJson,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  parseStoredCharacterManagedReferenceAdoptionRecordJson,
} from "@/lib/projects/character-managed-reference-adoption-record";
import {
  characterManagedReferenceRecipeForTarget,
} from "@/lib/projects/character-managed-reference-recipe";
import { parseStoredProjectKeyframeConditionedAdoptionRecordJson } from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import {
  parseStoredRecipeQualificationRecordJson,
} from "@/lib/qualification/recipe-qualification-record";
import { parseStoredRunRelationshipJson } from "@/lib/receipts/run-relationship";
import { foldExecutionMemoryObservations, isExecutionMemoryMeasurementEvent } from "@/lib/receipts/execution-memory";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { parseForensicCase, parseEvidenceItem, parseExperimentSpec, parseExperimentAttempt, parseDerivation, parseForensicReceipt, parseForensicAudit } from "@/lib/forensics/contracts";
import { forensicHash, canonicalForensicJson } from "@/lib/forensics/canonical";
import { parseGeneratorCameraAdmission, parseGeneratorSpatialDataset, validateDatasetAdmissionJoin } from "@/lib/forensics/generator-camera-contracts";
import { ORACLE_RECONCILIATION_SUFFIX, parseOracleReconciliationAuthority, parseOracleStageAuthorityBinding, oracleReconciliationStageKey, oracleReconciliationLogicalStageKey, semanticOracleReconciliationCandidateSha256 } from "@/lib/forensics/oracle-reconciliation-contracts";
import { validateOracleReconciliationChild, validateOracleStageReceiptCitation } from "@/lib/forensics/oracle-reconciliation-child";
import { validateOracleReconciliationSubjectJoin, validateOracleStageStorageJoin, oracleStoredSpecLogicalStageKey } from "@/lib/forensics/oracle-reconciliation-storage-contracts";
import { RIEMANN_SCHEMA_SQL } from "@/lib/riemann/schema-sql";

interface SqliteStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
  run(...values: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

interface SqliteDatabase {
  exec(sql: string): void;
  function(name: string, callback: (...values: unknown[]) => unknown): void;
  prepare(sql: string): SqliteStatement;
}

const DATA_DIR = path.join(process.cwd(), "data");
const DEFAULT_DB_FILE = path.join(DATA_DIR, "cockpit.db");
// `||` (not `??`): an empty COCKPIT_DB_PATH would otherwise make SQLite open an
// anonymous temp database and silently discard every job on close.
const DB_FILE = process.env.COCKPIT_DB_PATH?.trim() || DEFAULT_DB_FILE;

const KEY = "__zerobandwidthCockpitSqlite";
const SCHEMA_REVISION_KEY = "__zerobandwidthCockpitSqliteSchemaRevision";
/*
 * 2026092401: room_passes gains model, role, finish_reason, truncated and
 * reasoning columns (the brain roles, design §3.6). Bumped so a dev server
 * whose connection survived a hot reload runs the ALTERs before the room pass
 * writer names the new columns; without it every pass's INSERT would fail
 * until a restart.
 *
 * 2026092402: planning_artifacts and planning_jobs (the planning runtime,
 * design §3.1). Bumped so a hot-reloaded connection creates the tables before
 * the planning routes or the runner name them.
 *
 * 2026092403: the planning tables' REPLACE guards (the receipt precedent):
 * a client with recursive_triggers OFF could rewrite, revive or double-accept
 * planning rows through INSERT/UPDATE OR REPLACE. Bumped so a hot-reloaded
 * connection installs them.
 *
 * 2026092404: board_finding_snapshots and board_findings (the board checks'
 * own store, design §3.1 R1). Bumped so a hot-reloaded connection creates the
 * tables before the findings route names them.
 *
 * 2026092601: lab_runs (the R&D Lab's curation store, lib/lab/lab-store.ts).
 * Bumped so a hot-reloaded connection creates the table before a Lab
 * admission writes its row inside the Run's own transaction.
 *
 * 2026092602: lab_ladders, lab_ladder_cells and lab_verdicts (the Lab's
 * ladders and Compare verdicts). Bumped so a hot-reloaded connection creates
 * them before a ladder's first cell is recorded inside its Run's transaction.
 *
 * 2026092603: lab_chains (the Upscale and Video -> Video tools' durable
 * cursor, lib/lab/lab-chain-store.ts) and lab_text_runs (the Prompt tab's
 * record, lib/lab/lab-text-store.ts). Two new tables; no existing one is
 * touched. Both Lab branches first claimed 2026092602 for their own tables;
 * the merge gives the tools' tables their own revision so a connection that
 * hot-reloaded at the ladders' 2026092602 still creates them.
 *
 * 2026092604: lab_run_flight_events (the Lab flight recorder,
 * lib/lab/lab-flight-recorder-server.ts). One new table and its two indexes; no
 * existing one is touched. Bumped so a hot-reloaded connection creates it
 * before the recorder's first write or the worker start's backfill.
 *
 * 2026092701: lab_run_flight_seals (each ComfyUI prompt's seal at settle:
 * ComfyUI's own history timestamps, its log ring's load and "Prompt executed"
 * lines and the torch allocator series, lib/lab/lab-flight-seal-server.ts),
 * and host_log_imports, host_memwatch_samples and host_journal_events (the
 * Spark's hand-run memory logs and the journal's OOM-kill and ComfyUI unit
 * lines, lib/system/host-log-import-server.ts). Four new tables and one
 * index; no existing one is touched (lab_run_flight_events now also holds
 * production prompts, in the columns it already had). Bumped so a
 * hot-reloaded connection creates them before the first seal or import.
 *
 * 2026092702: lab_input_origins (where a Lab input came from when the Lab
 * made it itself: a frame saved from a take, a character's adopted
 * reference; lib/lab/lab-input-origins-store.ts). One new table and one
 * index; no existing one is touched. Bumped so a hot-reloaded connection
 * creates it before "Use this frame" records its first frame.
 *
 * 2026092801: idx_lab_runs_created_run on lab_runs(created_at, run_id), the
 * Runs browser's keyset page order (lib/lab/lab-take-search-server.ts). One
 * new index; no table, column or existing index is touched
 * (idx_lab_runs_created stays). Bumped so a hot-reloaded connection creates it
 * before the first paged read plans against it.
 *
 * 2026092802: subject_training_sets, subject_training_set_items and subject_training_runs (subject
 * training, issue #181: the Training Set record and the Training Run record,
 * lib/training/training-set-store.ts and training-run-store.ts), and one
 * partial unique index on cockpit_jobs that admits at most one active
 * `training` Run. Three new tables and new indexes; no existing table or row
 * is touched. Bumped so a hot-reloaded connection creates them before the
 * first training route names them.
 *
 * NOT 2026092801, which the take browser claimed for idx_lab_runs_created_run
 * (lab/take-browser, on the integration branch at 9e80422e) after this
 * branch forked at de536b8d. Both branches had first moved this line from
 * 2026092702 to 2026092801, an identical change git merges without a
 * conflict, so a merge would have kept one number for two schemas and a
 * connection that applied either side would never create the other's. With
 * its own revision this line conflicts instead. The merge keeps both schema
 * blocks and both comments (2026092801 the take browser's, then this one) and
 * this number, as 2026092603 did when both Lab branches had claimed 2026092602.
 *
 * 2026092803: adapters (the adapter registry, lib/adapters/adapter-store.ts,
 * #181 Phase 3), its index and three guards (identity immutable, revoked
 * terminal, no delete). One new table; no existing one is touched. Bumped so
 * a hot-reloaded connection creates it before the first import or the first
 * Lab Run that names an adapter.
 *
 * NOT 2026092802, which subject training claimed on the integration branch
 * (trainer/training-job, merged first); both branches had moved the constant to
 * 2026092802, an identical change git merged without a conflict. Renumbered at
 * the merge so a connection at 2026092802 still creates this table.
 *
 * 2026092804: lab_runs.trashed_at and lab_runs.purged_at (the Lab's Trash and
 * its permanent delete, lib/lab/lab-delete-server.ts). Two nullable columns
 * added by ALTER TABLE; no table, index, trigger or existing row is touched.
 * Bumped so a hot-reloaded connection adds them before the first listing
 * reads them.
 *
 * NOT 2026092802 or 2026092803, which subject training and the adapter
 * registry (#181) claimed on the integration branch while lab/delete-waterfall
 * was forked at 9e80422e. The merge keeps every schema block and comment in
 * order (2026092802 subject training, 2026092803 adapters, then this one) and
 * this number, so a connection at either of theirs still adds these columns.
 *
 * 2026092805: the Training Studio's additions to subject training (#181,
 * trainer/training-studio): subject_training_runs gains preview_plan_json and
 * preview_plan_digest (the preview plan frozen at Start); subject_training_sets
 * gains brief_json (the judging words, seeds, look target and before reel,
 * never part of the dataset digest); subject_training_set_items gains why,
 * tags_json and lineage_json (the artist's why, the coverage tags, and the
 * item's lineage derived once when it was added; none of them in the digest
 * or in a caption). Additive nullable columns only; no row is rewritten.
 * Bumped so a hot-reloaded connection adds them before a route names them.
 *
 * NOT 2026092804, which the Lab's delete claimed on the integration branch
 * (lab/delete-waterfall, merged first); both branches had set the constant to
 * 2026092804, an identical change git merged without a conflict. Renumbered at
 * the merge so a connection at 2026092804 still adds these columns.
 *
 * 2026092901: subject_training_set_items.kind admits 'character-view' (a
 * subject's own Canvas picture, copied into the Lab's input store and bound to
 * that copy's bytes; owner 2026-09-29, "how do I grow her set"). SQLite
 * cannot ALTER a CHECK, so migrateTrainingItemKindCheck rebuilds the table
 * once, every row and column kept and counted, its index recreated. Bumped so
 * a hot-reloaded connection rebuilds it before the route inserts one.
 *
 * 2026093001: qualification ignores verified execution-memory observations as
 * output measurements. Refresh the existing INSERT trigger and its shared
 * predicate; no receipt, Qualification Record or runtime-data row is rewritten.
 */
// 2026093003: v2 workload parity is not an output measurement EventId.
// 2026093005: verified attention is additive; it never replaces output measurements.
// 2026093006: independent forensic cases, acquisitions, experiments and sealed evidence.
// 2026093007: shared writer FULL durability, including existing hot-reloaded connections.
// 2026093008: a running GPU attempt can record the exact guardian watchdog refusal.
// 2026100201: append-only generator-camera admissions and normalized datasets.
// 2026100401: isolated append-only oracle reconciliation/storage contracts; no live publication policy.
// 2026100402: a historical reconciliation blocks retries only within its exact frozen generation.
// 2026101301: planning_jobs freezes request guidance; historical rows remain null and retain their inputs.
// 2026112001: planning_jobs freezes the version a correction revises (base_artifact_id); historical rows remain null.
// 2026112501: room_passes gains usage_json and timings_json (the server's own token counts, P8); historical rows remain null.
// 2026120101: additive Riemann Engine tables (lib/riemann/schema-sql.ts) and the one-active riemann-task job index; no existing row is rewritten.
// 2026120102: Riemann datasets, revisions, experiments, trials, split-access ledger, artifact provenance, reports (additive).
// 2026120103: Riemann public recipients (riemann_recipients; additive, public keys only).
// 2026120104: Riemann frozen-protocol experiments, research runs/records/reports, the protocol held-out ledger and upload labels (additive).
// 2026120105: Riemann operator profile decisions (admit_profile / retire_profile) and profile artifacts (additive).
// 2026120106: Riemann operator cleanup records of settled attempt directories (riemann_attempt_cleanups; additive).
// 2026120201: Riemann hybrid post-quantum public recipients (riemann_pq_recipients; additive, public keys only).
const SQLITE_RUNTIME_SCHEMA_REVISION = 2026120201;
const require = createRequire(import.meta.url);
let DatabaseSyncCtor: (new (path: string) => SqliteDatabase) | null = null;

function databaseSyncCtor(): new (path: string) => SqliteDatabase {
  if (DatabaseSyncCtor) return DatabaseSyncCtor;
  try {
    const mod = require("node:sqlite") as { DatabaseSync?: new (path: string) => SqliteDatabase };
    if (!mod.DatabaseSync) throw new Error("node:sqlite did not expose DatabaseSync.");
    DatabaseSyncCtor = mod.DatabaseSync;
    return DatabaseSyncCtor;
  } catch (error) {
    throw new Error(
      `The cockpit requires Node with built-in node:sqlite support. Current runtime: ${process.version}. ` +
        "Install/use current Node 22 LTS, then rerun npm run db:init.",
      { cause: error },
    );
  }
}

function migrate(db: SqliteDatabase): void {
  // One transaction, all statements idempotent — a second process opening the db
  // concurrently (db:init, npm start next to dev) must never observe a dropped
  // index or race a half-applied schema.
  db.exec("BEGIN IMMEDIATE;");
  try {
    applySchema(db);
    applyForensicSchema(db);
    db.exec(RIEMANN_SCHEMA_SQL);
    db.exec("COMMIT;");
  } catch (error) {
    db.exec("ROLLBACK;");
    throw error;
  }
}

/** Separate contracts and tables; forensic records never masquerade as Generation Receipts. */
function applyForensicSchema(db: SqliteDatabase): void {
  for (const table of ["forensic_cases", "forensic_evidence", "forensic_experiments", "forensic_attempts", "forensic_derivations", "forensic_receipts", "forensic_audit", "forensic_camera_admissions", "forensic_camera_datasets", "forensic_oracle_reconciliations", "forensic_oracle_stage_bindings"]) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY CHECK(length(id) = 36), case_id TEXT NOT NULL CHECK(length(case_id) = 36),
        created_at TEXT NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
        payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256) = 64)
      );
      CREATE INDEX IF NOT EXISTS idx_${table}_case ON ${table}(case_id, created_at, id);
      CREATE TRIGGER IF NOT EXISTS ${table}_valid BEFORE INSERT ON ${table}
      WHEN zb_forensic_record_valid('${table}', NEW.payload_json, NEW.payload_sha256) != 1
        OR json_extract(NEW.payload_json, '$.id') IS NOT NEW.id
        OR ${table === "forensic_cases" ? "NEW.id" : table === "forensic_oracle_reconciliations" ? "json_extract(NEW.payload_json, '$.subject.caseId')" : "json_extract(NEW.payload_json, '$.caseId')"} IS NOT NEW.case_id
      BEGIN SELECT RAISE(ABORT, 'invalid forensic record'); END;
      CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT, 'forensic evidence is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS ${table}_no_replace BEFORE INSERT ON ${table}
      WHEN EXISTS(SELECT 1 FROM ${table} WHERE id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'forensic replacement refused'); END;
    `);
    if (table !== "forensic_attempts") db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table}
      BEGIN SELECT RAISE(ABORT, 'forensic evidence is immutable'); END;
    `);
  }
  db.exec(`
    -- The OracleInit binding commits to generation through its freeze hash;
    -- admission separately joins that freeze to the exact generation/build.
    -- Replace the former cross-generation trigger on existing databases too.
    DROP TRIGGER IF EXISTS forensic_oracle_no_reconciled_training_retry;
    CREATE TRIGGER forensic_oracle_no_reconciled_training_retry BEFORE INSERT ON forensic_experiments
    WHEN json_extract(NEW.payload_json,'$.parameters.oracleInit.arm')='oracle'
      AND json_extract(NEW.payload_json,'$.parameters.oracleInit.stage')='train'
      AND json_extract(NEW.payload_json,'$.parameters.oracleInit.repeatIndex')=0
      AND EXISTS(SELECT 1 FROM forensic_oracle_reconciliations a WHERE a.case_id=NEW.case_id
        AND json_extract(a.payload_json,'$.subject.scientificExperimentId')=json_extract(NEW.payload_json,'$.parameters.oracleInit.experimentId')
        AND json_extract(a.payload_json,'$.subject.freeze.sha256')=json_extract(NEW.payload_json,'$.parameters.oracleInit.freezeSha256'))
    BEGIN SELECT RAISE(ABORT,'reconciled O0 training cannot be retried'); END;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_oracle_reconciliation_subject
      ON forensic_oracle_reconciliations(case_id,json_extract(payload_json,'$.subject.originalAttemptId'));
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_reconciliations_no_subject_replace BEFORE INSERT ON forensic_oracle_reconciliations
    WHEN EXISTS(SELECT 1 FROM forensic_oracle_reconciliations WHERE case_id=NEW.case_id
      AND json_extract(payload_json,'$.subject.originalAttemptId')=json_extract(NEW.payload_json,'$.subject.originalAttemptId'))
    BEGIN SELECT RAISE(ABORT,'oracle reconciliation subject is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_reconciliations_subject BEFORE INSERT ON forensic_oracle_reconciliations
    WHEN NEW.created_at IS NOT json_extract(NEW.payload_json,'$.createdAt') OR EXISTS(
      SELECT 1 FROM forensic_experiments x WHERE x.case_id=NEW.case_id AND x.id!=json_extract(NEW.payload_json,'$.subject.trainingSpecId')
        AND json_extract(x.payload_json,'$.parameters.oracleInit.experimentId')=json_extract(NEW.payload_json,'$.subject.scientificExperimentId')
        AND json_extract(x.payload_json,'$.parameters.oracleInit.arm')='oracle'
        AND json_extract(x.payload_json,'$.parameters.oracleInit.stage') IN ('train','render','evaluate','consistency')) OR NOT EXISTS(
      SELECT 1 FROM forensic_receipts r JOIN forensic_experiments s ON s.id=json_extract(r.payload_json,'$.experimentId')
      JOIN forensic_attempts a ON a.id=json_extract(r.payload_json,'$.attemptId')
      JOIN cockpit_jobs j ON j.id=json_extract(a.payload_json,'$.jobId') JOIN forensic_cases c ON c.id=NEW.case_id
      WHERE r.id=json_extract(NEW.payload_json,'$.subject.originalReceiptId') AND r.case_id=NEW.case_id
      AND zb_oracle_subject_join(NEW.payload_json,r.payload_json,s.payload_json,a.payload_json,
        (SELECT json_group_array(json(d.payload_json)) FROM forensic_derivations d WHERE json_extract(d.payload_json,'$.attemptId')=a.id),
        json_object('id',j.id,'kind',j.kind,'resource_type',j.resource_type,'resource_id',j.resource_id,'status',j.status,'payload_json',j.payload_json))=1)
    BEGIN SELECT RAISE(ABORT,'oracle authority lacks exact failed subject and complete adopted set'); END;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_oracle_binding_attempt ON forensic_oracle_stage_bindings(json_extract(payload_json,'$.child.attemptId'));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_oracle_binding_spec ON forensic_oracle_stage_bindings(json_extract(payload_json,'$.child.specId'));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_oracle_binding_job ON forensic_oracle_stage_bindings(json_extract(payload_json,'$.child.jobId'));
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_stage_bindings_no_owner_replace BEFORE INSERT ON forensic_oracle_stage_bindings
    WHEN EXISTS(SELECT 1 FROM forensic_oracle_stage_bindings WHERE
      json_extract(payload_json,'$.child.attemptId')=json_extract(NEW.payload_json,'$.child.attemptId') OR
      json_extract(payload_json,'$.child.specId')=json_extract(NEW.payload_json,'$.child.specId') OR
      json_extract(payload_json,'$.child.jobId')=json_extract(NEW.payload_json,'$.child.jobId'))
    BEGIN SELECT RAISE(ABORT,'oracle child authority replacement refused'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_stage_bindings_subject BEFORE INSERT ON forensic_oracle_stage_bindings
    WHEN NEW.created_at IS NOT json_extract(NEW.payload_json,'$.createdAt') OR NOT EXISTS(
      SELECT 1 FROM forensic_oracle_reconciliations r JOIN forensic_experiments s ON s.id=json_extract(NEW.payload_json,'$.child.specId')
      JOIN forensic_attempts a ON a.id=json_extract(NEW.payload_json,'$.child.attemptId')
      JOIN cockpit_jobs j ON j.id=json_extract(NEW.payload_json,'$.child.jobId')
      WHERE r.id=json_extract(NEW.payload_json,'$.campaignOrderPrerequisite.id') AND r.case_id=NEW.case_id
      AND NOT EXISTS(SELECT 1 FROM forensic_audit q WHERE q.case_id=NEW.case_id AND json_extract(q.payload_json,'$.kind')='oracle-reconciliation-disqualified'
        AND json_extract(q.payload_json,'$.subjectId')=r.id)
      AND zb_oracle_stage_join(NEW.payload_json,r.payload_json,s.payload_json,a.payload_json,
        json_object('id',j.id,'kind',j.kind,'resource_type',j.resource_type,'resource_id',j.resource_id,'status',j.status,'payload_json',j.payload_json),
        (SELECT p.payload_json FROM forensic_receipts p WHERE p.id=json_extract(NEW.payload_json,'$.directArtifactParent.receipt.id')))=1
      AND zb_oracle_child_lineage(NEW.payload_json,r.payload_json,s.payload_json,a.payload_json,
        (SELECT p.payload_json FROM forensic_receipts p WHERE p.id=coalesce(json_extract(NEW.payload_json,'$.directArtifactParent.receipt.id'),json_extract(NEW.payload_json,'$.directArtifactParent.originalReceipt.id'))),
        (SELECT p.payload_json FROM forensic_experiments p WHERE p.id=json_extract(NEW.payload_json,'$.directArtifactParent.spec.id')),
        (SELECT p.payload_json FROM forensic_oracle_stage_bindings p WHERE json_extract(p.payload_json,'$.child.attemptId')=json_extract(NEW.payload_json,'$.directArtifactParent.attemptId')))=1)
    BEGIN SELECT RAISE(ABORT,'oracle child binding lacks exact authority and queued owner'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_stage_sequence BEFORE INSERT ON forensic_oracle_stage_bindings
    WHEN EXISTS(SELECT 1 FROM forensic_experiments s WHERE s.case_id=NEW.case_id AND s.id!=json_extract(NEW.payload_json,'$.child.specId')
      AND zb_oracle_spec_stage_key(s.payload_json)=zb_oracle_stage_key(NEW.payload_json,1))
      OR (SELECT count(*) FROM forensic_oracle_stage_bindings b JOIN forensic_receipts r ON r.id=json_extract(b.payload_json,'$.child.attemptId')
        JOIN forensic_oracle_reconciliations a ON a.id=json_extract(b.payload_json,'$.campaignOrderPrerequisite.id')
        WHERE b.case_id=NEW.case_id AND a.id=json_extract(NEW.payload_json,'$.campaignOrderPrerequisite.id')
          AND zb_oracle_stage_ordinal(b.payload_json)<zb_oracle_stage_ordinal(NEW.payload_json)
          AND json_extract(r.payload_json,'$.completion')='complete' AND zb_oracle_stage_receipt(b.payload_json,a.payload_json,r.payload_json)=1)
        IS NOT zb_oracle_stage_ordinal(NEW.payload_json)
    BEGIN SELECT RAISE(ABORT,'oracle stage predecessor or logical attempt conflicts'); END;
    CREATE TABLE IF NOT EXISTS forensic_oracle_reconciliation_requests (
      case_id TEXT NOT NULL, idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 200),
      intent_sha256 TEXT NOT NULL CHECK(length(intent_sha256)=64 AND intent_sha256 NOT GLOB '*[^0-9a-f]*'),
      authority_id TEXT NOT NULL, authority_sha256 TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(case_id,idempotency_key)
    );
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_requests_join BEFORE INSERT ON forensic_oracle_reconciliation_requests
    WHEN NOT EXISTS(SELECT 1 FROM forensic_oracle_reconciliations a WHERE a.id=NEW.authority_id AND a.case_id=NEW.case_id
      AND json_extract(a.payload_json,'$.authoritySha256')=NEW.authority_sha256
      AND zb_oracle_reconciliation_intent(a.payload_json)=NEW.intent_sha256)
    BEGIN SELECT RAISE(ABORT,'oracle request lacks exact authority intent'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_requests_no_replace BEFORE INSERT ON forensic_oracle_reconciliation_requests
    WHEN EXISTS(SELECT 1 FROM forensic_oracle_reconciliation_requests WHERE case_id=NEW.case_id AND idempotency_key=NEW.idempotency_key)
    BEGIN SELECT RAISE(ABORT,'oracle request replacement refused'); END;
    CREATE TABLE IF NOT EXISTS forensic_oracle_stage_claims (
      case_id TEXT NOT NULL, logical_stage_key TEXT NOT NULL, stage_key TEXT NOT NULL,
      binding_id TEXT NOT NULL UNIQUE, spec_id TEXT NOT NULL UNIQUE, attempt_id TEXT NOT NULL UNIQUE, job_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL, PRIMARY KEY(case_id,logical_stage_key)
    );
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_claims_join BEFORE INSERT ON forensic_oracle_stage_claims
    WHEN NOT EXISTS(SELECT 1 FROM forensic_oracle_stage_bindings b WHERE b.id=NEW.binding_id AND b.case_id=NEW.case_id
      AND json_extract(b.payload_json,'$.child.specId')=NEW.spec_id AND json_extract(b.payload_json,'$.child.attemptId')=NEW.attempt_id
      AND json_extract(b.payload_json,'$.child.jobId')=NEW.job_id AND b.created_at=NEW.created_at
      AND zb_oracle_stage_key(b.payload_json,0)=NEW.stage_key AND zb_oracle_stage_key(b.payload_json,1)=NEW.logical_stage_key)
    BEGIN SELECT RAISE(ABORT,'oracle claim lacks exact child binding'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_claims_no_replace BEFORE INSERT ON forensic_oracle_stage_claims
    WHEN EXISTS(SELECT 1 FROM forensic_oracle_stage_claims WHERE (case_id=NEW.case_id AND logical_stage_key=NEW.logical_stage_key)
      OR binding_id=NEW.binding_id OR spec_id=NEW.spec_id OR attempt_id=NEW.attempt_id OR job_id=NEW.job_id)
    BEGIN SELECT RAISE(ABORT,'oracle stage already claimed'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_binding_claim AFTER INSERT ON forensic_oracle_stage_bindings
    BEGIN INSERT INTO forensic_oracle_stage_claims VALUES(NEW.case_id,zb_oracle_stage_key(NEW.payload_json,1),zb_oracle_stage_key(NEW.payload_json,0),
      NEW.id,json_extract(NEW.payload_json,'$.child.specId'),json_extract(NEW.payload_json,'$.child.attemptId'),json_extract(NEW.payload_json,'$.child.jobId'),NEW.created_at); END;
  `);
  for (const table of ["forensic_oracle_reconciliation_requests", "forensic_oracle_stage_claims"]) db.exec(`
    CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table}
    BEGIN SELECT RAISE(ABORT,'oracle reconciliation record is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table}
    BEGIN SELECT RAISE(ABORT,'oracle reconciliation record is append-only'); END;
  `);
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS forensic_oracle_audit_join BEFORE INSERT ON forensic_audit
    WHEN (json_extract(NEW.payload_json,'$.kind')='oracle-reconciliation-disqualified' AND NOT EXISTS(
      SELECT 1 FROM forensic_oracle_reconciliations a WHERE a.id=json_extract(NEW.payload_json,'$.details.authority.id')
        AND a.case_id=NEW.case_id AND json_extract(a.payload_json,'$.authoritySha256')=json_extract(NEW.payload_json,'$.details.authority.sha256')))
      OR (json_extract(NEW.payload_json,'$.kind') IN ('oracle-reconciliation-published','oracle-stage-authority-bound') AND NOT EXISTS(
      SELECT 1 FROM forensic_oracle_reconciliations a WHERE a.id=json_extract(NEW.payload_json,'$.details.authorityId')
        AND a.case_id=NEW.case_id AND json_extract(a.payload_json,'$.authoritySha256')=json_extract(NEW.payload_json,'$.details.authoritySha256')
        AND (json_extract(NEW.payload_json,'$.kind')!='oracle-reconciliation-published' OR zb_oracle_reconciliation_intent(a.payload_json)=json_extract(NEW.payload_json,'$.details.intentSha256'))))
      OR (json_extract(NEW.payload_json,'$.kind')='oracle-stage-authority-bound' AND NOT EXISTS(
      SELECT 1 FROM forensic_oracle_stage_bindings b WHERE b.id=json_extract(NEW.payload_json,'$.details.bindingId')
        AND b.case_id=NEW.case_id AND json_extract(b.payload_json,'$.bindingSha256')=json_extract(NEW.payload_json,'$.details.bindingSha256')
        AND json_extract(b.payload_json,'$.campaignOrderPrerequisite.id')=json_extract(NEW.payload_json,'$.details.authorityId')))
    BEGIN SELECT RAISE(ABORT,'oracle audit lacks exact immutable authority'); END;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_camera_admission_request
      ON forensic_camera_admissions(case_id, json_extract(payload_json, '$.requestSha256'));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_camera_admission_dataset
      ON forensic_camera_admissions(json_extract(payload_json, '$.datasetId'));
    CREATE TRIGGER IF NOT EXISTS forensic_camera_admissions_no_identity_replace BEFORE INSERT ON forensic_camera_admissions
    WHEN EXISTS (SELECT 1 FROM forensic_camera_admissions
      WHERE (case_id = NEW.case_id AND json_extract(payload_json, '$.requestSha256') = json_extract(NEW.payload_json, '$.requestSha256'))
        OR json_extract(payload_json, '$.datasetId') = json_extract(NEW.payload_json, '$.datasetId'))
    BEGIN SELECT RAISE(ABORT, 'generator camera admission replacement refused'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_camera_admissions_case BEFORE INSERT ON forensic_camera_admissions
    WHEN json_extract(NEW.payload_json, '$.createdAt') IS NOT NEW.created_at
      OR NOT EXISTS (SELECT 1 FROM forensic_cases WHERE id = NEW.case_id)
    BEGIN SELECT RAISE(ABORT, 'generator camera admission requires its existing case'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_camera_datasets_admission BEFORE INSERT ON forensic_camera_datasets
    WHEN json_extract(NEW.payload_json, '$.createdAt') IS NOT NEW.created_at
      OR NOT EXISTS (SELECT 1 FROM forensic_camera_admissions a
        WHERE a.id = json_extract(NEW.payload_json, '$.cameraAuthority.admissionId')
          AND a.case_id = NEW.case_id
          AND zb_generator_camera_dataset_join_valid(NEW.payload_json, a.payload_json) = 1)
    BEGIN SELECT RAISE(ABORT, 'generator camera dataset differs from its admission'); END;
    DROP TRIGGER IF EXISTS forensic_attempts_transition;
    CREATE TRIGGER forensic_attempts_transition BEFORE UPDATE ON forensic_attempts
    WHEN NEW.id IS NOT OLD.id OR NEW.case_id IS NOT OLD.case_id OR NEW.created_at IS NOT OLD.created_at
      OR zb_forensic_record_valid('forensic_attempts', NEW.payload_json, NEW.payload_sha256) != 1
      OR json_extract(NEW.payload_json, '$.id') IS NOT json_extract(OLD.payload_json, '$.id')
      OR json_extract(NEW.payload_json, '$.experimentId') IS NOT json_extract(OLD.payload_json, '$.experimentId')
      OR json_extract(NEW.payload_json, '$.caseId') IS NOT json_extract(OLD.payload_json, '$.caseId')
      OR json_extract(NEW.payload_json, '$.jobId') IS NOT json_extract(OLD.payload_json, '$.jobId')
      OR json_extract(NEW.payload_json, '$.createdAt') IS NOT json_extract(OLD.payload_json, '$.createdAt')
      OR NOT (
        (json_extract(OLD.payload_json, '$.status') = 'queued' AND json_extract(NEW.payload_json, '$.status') IN ('running','failed','cancelled','refused','interrupted'))
        OR (json_extract(OLD.payload_json, '$.status') = 'running' AND json_extract(NEW.payload_json, '$.status') IN ('succeeded','failed','cancelled','interrupted'))
        OR (json_extract(OLD.payload_json, '$.status') = 'running' AND json_extract(NEW.payload_json, '$.status') = 'refused'
          AND json_extract(NEW.payload_json, '$.details.guardianRefusal') IS 'gpu-memory-refused'
          AND EXISTS (SELECT 1 FROM forensic_experiments e
            WHERE e.id = json_extract(OLD.payload_json, '$.experimentId') AND e.case_id = OLD.case_id
              AND json_extract(e.payload_json, '$.schema') = 'forensic-experiment/v2'
              AND json_extract(e.payload_json, '$.resources.gpu') = 1))
      )
    BEGIN SELECT RAISE(ABORT, 'invalid forensic attempt transition'); END;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_receipt_attempt ON forensic_receipts(json_extract(payload_json, '$.attemptId'));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_derivation_output ON forensic_derivations(json_extract(payload_json, '$.output.id'));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_derivation_attempt_name ON forensic_derivations(json_extract(payload_json, '$.attemptId'),json_extract(payload_json, '$.outputName'));
    CREATE TRIGGER IF NOT EXISTS forensic_receipts_no_attempt_replace BEFORE INSERT ON forensic_receipts
    WHEN EXISTS(SELECT 1 FROM forensic_receipts WHERE json_extract(payload_json, '$.attemptId') = json_extract(NEW.payload_json, '$.attemptId'))
    BEGIN SELECT RAISE(ABORT, 'sealed forensic attempt replacement refused'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_derivations_no_output_replace BEFORE INSERT ON forensic_derivations
    WHEN EXISTS(SELECT 1 FROM forensic_derivations WHERE json_extract(payload_json, '$.output.id') = json_extract(NEW.payload_json, '$.output.id')
      OR (json_extract(payload_json, '$.attemptId') = json_extract(NEW.payload_json, '$.attemptId') AND json_extract(payload_json, '$.outputName') = json_extract(NEW.payload_json, '$.outputName')))
    BEGIN SELECT RAISE(ABORT, 'forensic output replacement refused'); END;
    CREATE TABLE IF NOT EXISTS forensic_acquisitions (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, request_json TEXT NOT NULL CHECK(json_valid(request_json)),
      received_at TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('receiving','installed','recorded','available','failed')),
      progress_json TEXT NOT NULL CHECK(json_valid(progress_json))
    );
    CREATE TRIGGER IF NOT EXISTS forensic_acquisitions_no_delete BEFORE DELETE ON forensic_acquisitions
    BEGIN SELECT RAISE(ABORT, 'forensic acquisition journal is durable'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_acquisitions_no_replace BEFORE INSERT ON forensic_acquisitions
    WHEN EXISTS(SELECT 1 FROM forensic_acquisitions WHERE id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'forensic acquisition replacement refused'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_acquisitions_transition BEFORE UPDATE ON forensic_acquisitions
    WHEN NEW.id IS NOT OLD.id OR NEW.case_id IS NOT OLD.case_id OR NEW.request_json IS NOT OLD.request_json OR NEW.received_at IS NOT OLD.received_at
      OR NOT ((OLD.state = 'receiving' AND NEW.state IN ('receiving','installed','failed'))
        OR (OLD.state = 'installed' AND NEW.state IN ('recorded','failed'))
        OR (OLD.state = 'recorded' AND NEW.state IN ('available','failed')))
    BEGIN SELECT RAISE(ABORT, 'forensic acquisition cannot move backwards'); END;
    CREATE TABLE IF NOT EXISTS forensic_exports (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, receipt_id TEXT NOT NULL, created_at TEXT NOT NULL,
      archive_sha256 TEXT NOT NULL, byte_length INTEGER NOT NULL, include_originals INTEGER NOT NULL CHECK(include_originals IN (0,1))
    );
    CREATE TRIGGER IF NOT EXISTS forensic_exports_no_update BEFORE UPDATE ON forensic_exports
    BEGIN SELECT RAISE(ABORT, 'forensic export is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_exports_no_delete BEFORE DELETE ON forensic_exports
    BEGIN SELECT RAISE(ABORT, 'forensic export is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_exports_no_replace BEFORE INSERT ON forensic_exports
    WHEN EXISTS(SELECT 1 FROM forensic_exports WHERE id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'forensic export replacement refused'); END;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_forensic_one_active_experiment ON cockpit_jobs(resource_id)
      WHERE kind = 'forensic-analysis' AND status IN ('admitting','queued','claimed','running');
    CREATE TABLE IF NOT EXISTS forensic_admissions (
      case_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, request_sha256 TEXT NOT NULL,
      experiment_id TEXT NOT NULL, attempt_id TEXT NOT NULL, job_id TEXT NOT NULL,
      PRIMARY KEY(case_id, idempotency_key)
    );
    CREATE TRIGGER IF NOT EXISTS forensic_admissions_no_update BEFORE UPDATE ON forensic_admissions
    BEGIN SELECT RAISE(ABORT, 'forensic admission is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_admissions_no_delete BEFORE DELETE ON forensic_admissions
    BEGIN SELECT RAISE(ABORT, 'forensic admission is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS forensic_admissions_no_replace BEFORE INSERT ON forensic_admissions
    WHEN EXISTS(SELECT 1 FROM forensic_admissions WHERE case_id = NEW.case_id AND idempotency_key = NEW.idempotency_key)
    BEGIN SELECT RAISE(ABORT, 'forensic admission replacement refused'); END;
  `);
}


/** Quote a SQL identifier so a table name can be interpolated safely. */
function quotedSqlIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

const CHARACTER_MANAGED_REFERENCE_TABLES = Object.freeze([
  "character_reference_candidates",
  "character_reference_candidate_acceptances",
  "character_reference_output_candidates",
  "character_reference_reviewed_adoptions",
] as const);
type CharacterManagedReferenceTableName =
  (typeof CHARACTER_MANAGED_REFERENCE_TABLES)[number];

function characterManagedReferenceTableHasCurrentTargets(sql: string): boolean {
  return /target_view\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\([\s\S]*?['"]back['"]/i
    .test(sql);
}

function widenCharacterManagedReferenceTargetCheck(sql: string): string {
  return sql.replace(
    /target_view\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*target_view\s+IN\s*\([^)]*\)\s*\)/i,
    "target_view TEXT NOT NULL CHECK (target_view IN ('side', 'headshot', '3q-left', '3q-right', 'body', 'back'))",
  );
}

/**
 * SQLite cannot ALTER the target_view CHECK. Move the complete FK-linked
 * managed-reference evidence chain as one transaction, preserving every row
 * and rewriting internal foreign keys to the temporary chain before rename.
 */
function migrateCharacterManagedReferenceTargetRegistry(
  db: SqliteDatabase,
): void {
  const tables: { name: CharacterManagedReferenceTableName; sql: string }[] = [];
  for (const name of CHARACTER_MANAGED_REFERENCE_TABLES) {
    const row = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
    ).get(name) as { sql?: unknown } | undefined;
    if (row && typeof row.sql === "string") tables.push({ name, sql: row.sql });
  }
  if (
    tables.length === 0
    || tables.every(({ sql }) =>
      characterManagedReferenceTableHasCurrentTargets(sql))
  ) return;

  const existingNames = new Set(tables.map(({ name }) => name));
  for (const { name } of tables) {
    const index = CHARACTER_MANAGED_REFERENCE_TABLES.indexOf(name);
    const missingAuthority = CHARACTER_MANAGED_REFERENCE_TABLES
      .slice(0, index)
      .find((authority) => !existingNames.has(authority));
    if (missingAuthority) {
      throw new Error(
        `Cannot migrate ${name} without its ${missingAuthority} authority.`,
      );
    }
  }

  const temporaryName = (name: string) => `${name}__target_registry_next`;
  const rowCounts = new Map<string, number>();
  for (const { name } of tables) {
    rowCounts.set(
      name,
      (db.prepare(`SELECT COUNT(*) AS n FROM ${quotedSqlIdentifier(name)}`).get() as {
        n: number;
      }).n,
    );
  }

  const triggerRows = db.prepare(
    `SELECT name FROM sqlite_master
      WHERE type = 'trigger'
        AND tbl_name IN (${tables.map(() => "?").join(", ")})`,
  ).all(...tables.map(({ name }) => name)) as { name: string }[];
  for (const { name } of triggerRows) {
    db.exec(`DROP TRIGGER ${quotedSqlIdentifier(name)};`);
  }

  for (const { name, sql } of tables) {
    const temp = temporaryName(name);
    db.exec(`DROP TABLE IF EXISTS ${quotedSqlIdentifier(temp)};`);
    let migratedSql = sql.replace(
      new RegExp(`^(CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)${name}\\b`, "i"),
      `$1${temp}`,
    );
    migratedSql = widenCharacterManagedReferenceTargetCheck(migratedSql);
    for (const referenced of tables) {
      migratedSql = migratedSql.replace(
        new RegExp(`\\b${referenced.name}\\b`, "g"),
        temporaryName(referenced.name),
      );
    }
    if (
      !migratedSql.includes(temp)
      || !characterManagedReferenceTableHasCurrentTargets(migratedSql)
    ) {
      throw new Error(`Could not widen the managed-reference target CHECK for ${name}.`);
    }
    db.exec(migratedSql);
    const columns = db.prepare(
      `PRAGMA table_info(${quotedSqlIdentifier(name)})`,
    ).all() as { name: string }[];
    const columnList = columns.map(({ name: column }) =>
      quotedSqlIdentifier(column)).join(", ");
    db.exec(
      `INSERT INTO ${quotedSqlIdentifier(temp)} (${columnList}) `
      + `SELECT ${columnList} FROM ${quotedSqlIdentifier(name)};`,
    );
  }

  for (const { name } of [...tables].reverse()) {
    db.exec(`DROP TABLE ${quotedSqlIdentifier(name)};`);
  }
  for (const { name } of tables) {
    db.exec(
      `ALTER TABLE ${quotedSqlIdentifier(temporaryName(name))} `
      + `RENAME TO ${quotedSqlIdentifier(name)};`,
    );
    const count = (db.prepare(
      `SELECT COUNT(*) AS n FROM ${quotedSqlIdentifier(name)}`,
    ).get() as { n: number }).n;
    if (count !== rowCounts.get(name)) {
      throw new Error(`Managed-reference target migration lost ${name} evidence.`);
    }
  }
  const foreignKeyErrors = db.prepare("PRAGMA foreign_key_check").all() as {
    table?: string;
  }[];
  if (foreignKeyErrors.some(({ table }) => table && existingNames.has(
    table as CharacterManagedReferenceTableName,
  ))) {
    throw new Error(
      "Managed-reference target migration produced invalid evidence links.",
    );
  }
}

/**
 * A terminal executed-graph receipt belongs to the Run, so every retained
 * input in that Run's exact bundle must be allowed to bind the same event.
 * The original global UNIQUE constraint accidentally limited terminal
 * recovery to one input row per Run. Rebuild the table in place while
 * preserving its append-only evidence and let the validation triggers keep
 * enforcing that the shared event belongs to this exact Run.
 */
function migrateWorkflowPackageRunInputTerminalHistoryBundles(
  db: SqliteDatabase,
): void {
  const table = "workflow_package_run_inputs";
  const row = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get(table) as { sql?: unknown } | undefined;
  if (
    !row
    || typeof row.sql !== "string"
    || !/\bterminal_history_event_id\s+TEXT\s+UNIQUE\b/i.test(row.sql)
  ) return;

  const temporaryTable = `${table}__terminal_bundle_next`;
  const rowCount = (db.prepare(
    `SELECT COUNT(*) AS n FROM ${quotedSqlIdentifier(table)}`,
  ).get() as { n: number }).n;
  const triggerRows = db.prepare(
    `SELECT name FROM sqlite_master
      WHERE type = 'trigger' AND tbl_name = ?`,
  ).all(table) as { name: string }[];
  for (const { name } of triggerRows) {
    db.exec(`DROP TRIGGER ${quotedSqlIdentifier(name)};`);
  }

  db.exec(`DROP TABLE IF EXISTS ${quotedSqlIdentifier(temporaryTable)};`);
  const migratedSql = row.sql
    .replace(
      new RegExp(
        `^(CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)${table}\\b`,
        "i",
      ),
      `$1${temporaryTable}`,
    )
    .replace(
      /\bterminal_history_event_id\s+TEXT\s+UNIQUE\b/i,
      "terminal_history_event_id TEXT",
    );
  if (
    !migratedSql.includes(temporaryTable)
    || /\bterminal_history_event_id\s+TEXT\s+UNIQUE\b/i.test(migratedSql)
  ) {
    throw new Error(
      "Could not widen Workflow Package Run terminal history to its input bundle.",
    );
  }
  db.exec(migratedSql);

  const columns = db.prepare(
    `PRAGMA table_info(${quotedSqlIdentifier(table)})`,
  ).all() as { name: string }[];
  const columnList = columns.map(({ name }) => quotedSqlIdentifier(name)).join(", ");
  db.exec(
    `INSERT INTO ${quotedSqlIdentifier(temporaryTable)} (${columnList}) `
    + `SELECT ${columnList} FROM ${quotedSqlIdentifier(table)};`,
  );
  db.exec(`DROP TABLE ${quotedSqlIdentifier(table)};`);
  db.exec(
    `ALTER TABLE ${quotedSqlIdentifier(temporaryTable)} `
    + `RENAME TO ${quotedSqlIdentifier(table)};`,
  );

  const migratedCount = (db.prepare(
    `SELECT COUNT(*) AS n FROM ${quotedSqlIdentifier(table)}`,
  ).get() as { n: number }).n;
  if (migratedCount !== rowCount) {
    throw new Error("Workflow Package Run input migration lost evidence rows.");
  }
  const foreignKeyErrors = db.prepare("PRAGMA foreign_key_check").all() as {
    table?: string;
  }[];
  if (foreignKeyErrors.some(({ table: invalidTable }) => invalidTable === table)) {
    throw new Error(
      "Workflow Package Run input migration produced invalid evidence links.",
    );
  }
}

const TRAINING_ITEM_KINDS_SQL = "kind TEXT NOT NULL CHECK (kind IN ('take-frame', 'take-clip', 'take-still', 'character-view'))";

/**
 * THE TRAINING ITEM KIND, WIDENED (revision 2026092901). SQLite cannot ALTER
 * the kind CHECK of subject_training_set_items, so a table made before
 * 'character-view' existed is rebuilt ONCE under a temporary name from its own
 * stored SQL (the columns ALTER added since included), every row copied by
 * name, the count checked, the old table dropped and the new one renamed; its
 * index is recreated. No foreign key points at this table and it has no
 * trigger. Idempotent: a table whose CHECK already names 'character-view' is
 * left alone, and a missing table waits for the DDL to create it widened.
 */
function migrateTrainingItemKindCheck(db: SqliteDatabase): void {
  const name = "subject_training_set_items";
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql?: unknown } | undefined;
  if (!row || typeof row.sql !== "string" || row.sql.includes("'character-view'")) return;
  const widened = row.sql.replace(/kind\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*kind\s+IN\s*\([^)]*\)\s*\)/i, TRAINING_ITEM_KINDS_SQL);
  if (widened === row.sql || !widened.includes("'character-view'")) {
    throw new Error("Could not widen the training item kind CHECK: its stored SQL has an unexpected shape.");
  }
  const temp = `${name}__kind_next`;
  const renamed = widened.replace(new RegExp(`^(CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)["']?${name}["']?`, "i"), `$1${quotedSqlIdentifier(temp)}`);
  if (!renamed.includes(temp)) throw new Error("Could not name the rebuilt training item table.");
  const before = (db.prepare(`SELECT COUNT(*) AS n FROM ${quotedSqlIdentifier(name)}`).get() as { n: number }).n;
  db.exec(`DROP TABLE IF EXISTS ${quotedSqlIdentifier(temp)};`);
  db.exec(renamed);
  const columns = (db.prepare(`PRAGMA table_info(${quotedSqlIdentifier(name)})`).all() as { name: string }[])
    .map(({ name: column }) => quotedSqlIdentifier(column)).join(", ");
  db.exec(`INSERT INTO ${quotedSqlIdentifier(temp)} (${columns}) SELECT ${columns} FROM ${quotedSqlIdentifier(name)};`);
  db.exec(`DROP TABLE ${quotedSqlIdentifier(name)};`);
  db.exec(`ALTER TABLE ${quotedSqlIdentifier(temp)} RENAME TO ${quotedSqlIdentifier(name)};`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_subject_training_set_items_set ON ${quotedSqlIdentifier(name)}(set_id, position);`);
  const after = (db.prepare(`SELECT COUNT(*) AS n FROM ${quotedSqlIdentifier(name)}`).get() as { n: number }).n;
  if (after !== before) throw new Error(`The training item kind migration lost rows (${before} before, ${after} after).`);
}

function applySchema(db: SqliteDatabase): void {
  migrateCharacterManagedReferenceTargetRegistry(db);
  migrateWorkflowPackageRunInputTerminalHistoryBundles(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS cockpit_worker_instances (
      name TEXT PRIMARY KEY,
      generation INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cockpit_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      job_class TEXT NOT NULL,
      status TEXT NOT NULL,
      project_id TEXT NOT NULL,
      resource_type TEXT,
      resource_id TEXT,
      shot_id TEXT,
      stage TEXT,
      parent_id TEXT,
      mode TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      prompt_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      stop_requested INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_expires_at TEXT,
      worker_generation INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_kind_per_project
      ON cockpit_jobs(project_id, kind)
      WHERE status IN ('queued', 'claimed', 'running')
        AND kind IN ('render-batch', 'audio-separation');

    -- Stage and chain are two execution shapes for the same shot ownership
    -- claim. They must compete on one durable key so two stale HTTP readers
    -- cannot both enqueue and then last-writer-win the shot prompt owner.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_render_per_shot
      ON cockpit_jobs(project_id, shot_id)
      WHERE status IN ('admitting', 'queued', 'claimed', 'running')
        AND kind IN ('render-stage', 'render-chain')
        AND shot_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_cockpit_jobs_claimable
      ON cockpit_jobs(job_class, status, created_at);

    CREATE INDEX IF NOT EXISTS idx_cockpit_jobs_project
      ON cockpit_jobs(project_id, kind, updated_at);

    -- Generation Receipts are evidence, not mutable job state. Each row is one
    -- content-addressed fact about one Run. Idempotent retries reuse event_key;
    -- a different fact must append a different event instead of revising an
    -- earlier row. The triggers make that contract mechanical for every caller,
    -- including maintenance code using SQLite directly.
    CREATE TABLE IF NOT EXISTS generation_receipt_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
      event_id TEXT NOT NULL UNIQUE CHECK (
        length(event_id) = 64 AND event_id NOT GLOB '*[^0-9a-f]*'
      ),
      event_key TEXT NOT NULL CHECK (length(trim(event_key)) > 0),
      run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
      evidence_epoch TEXT NOT NULL CHECK (length(trim(evidence_epoch)) > 0),
      link TEXT NOT NULL CHECK (link IN (
        'intent',
        'workflow-package',
        'declared-bindings',
        'submitted-graph',
        'executed-graph',
        'input-artifact',
        'output-artifact',
        'measurements',
        'human-verdict'
      )),
      state TEXT NOT NULL CHECK (state IN (
        'present', 'missing', 'not-applicable', 'failed', 'not-run'
      )),
      payload_sha256 TEXT NOT NULL CHECK (
        length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      payload_json TEXT NOT NULL CHECK (
        json_valid(payload_json)
        AND (state NOT IN ('present', 'failed') OR json_type(payload_json) != 'null')
      ),
      recorded_at TEXT NOT NULL CHECK (length(trim(recorded_at)) > 0),
      UNIQUE (run_id, event_key),
      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id)
    );

    CREATE INDEX IF NOT EXISTS idx_generation_receipt_events_run
      ON generation_receipt_events(run_id, sequence);

    -- Run Relationships are immutable, content-addressed lineage between two
    -- real Runs. They are deliberately separate from cockpit_jobs.parent_id:
    -- that legacy field may name a protocol or Experiment rather than a Run.
    -- Relationship evidence does not replace either Run's Generation Receipt.
    CREATE TABLE IF NOT EXISTS run_relationships (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      relationship_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(relationship_sha256) = 64
        AND relationship_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      parent_run_id TEXT NOT NULL CHECK (length(parent_run_id) = 36),
      child_run_id TEXT NOT NULL CHECK (length(child_run_id) = 36),
      relation TEXT NOT NULL CHECK (
        relation IN ('member-of', 'retry-of', 'variant-of')
      ),
      relationship_json TEXT NOT NULL CHECK (
        json_valid(relationship_json)
        AND json_type(relationship_json) = 'object'
      ),
      UNIQUE (child_run_id, relation),
      FOREIGN KEY (parent_run_id) REFERENCES cockpit_jobs(id),
      FOREIGN KEY (child_run_id) REFERENCES cockpit_jobs(id)
    );

    CREATE INDEX IF NOT EXISTS idx_run_relationships_parent
      ON run_relationships(parent_run_id, sequence);

    CREATE INDEX IF NOT EXISTS idx_run_relationships_child
      ON run_relationships(child_run_id, sequence);

    DROP TRIGGER IF EXISTS run_relationships_validate_insert;
    CREATE TRIGGER run_relationships_validate_insert
    BEFORE INSERT ON run_relationships
    WHEN zb_run_relationship_valid(NEW.relationship_json) != 1
      OR json_extract(NEW.relationship_json, '$.version')
        IS NOT NEW.schema_version
      OR json_extract(NEW.relationship_json, '$.relationshipSha256')
        IS NOT NEW.relationship_sha256
      OR json_extract(NEW.relationship_json, '$.parentRunId')
        IS NOT NEW.parent_run_id
      OR json_extract(NEW.relationship_json, '$.childRunId')
        IS NOT NEW.child_run_id
      OR json_extract(NEW.relationship_json, '$.relation')
        IS NOT NEW.relation
    BEGIN
      SELECT RAISE(ABORT, 'malformed or cross-linked Run Relationship');
    END;

    DROP TRIGGER IF EXISTS run_relationships_require_runs;
    CREATE TRIGGER run_relationships_require_runs
    BEFORE INSERT ON run_relationships
    WHEN NOT EXISTS (
      SELECT 1 FROM cockpit_jobs AS parent_run
      WHERE parent_run.id = NEW.parent_run_id
    ) OR NOT EXISTS (
      SELECT 1 FROM cockpit_jobs AS child_run
      WHERE child_run.id = NEW.child_run_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'Run Relationship requires two existing Runs');
    END;

    -- All relation kinds share one ancestry graph. Adding parent -> child is a
    -- cycle when the durable graph already reaches parent from child.
    DROP TRIGGER IF EXISTS run_relationships_reject_cycle;
    CREATE TRIGGER run_relationships_reject_cycle
    BEFORE INSERT ON run_relationships
    WHEN NEW.parent_run_id = NEW.child_run_id OR EXISTS (
      WITH RECURSIVE descendants(run_id) AS (
        SELECT child_run_id
          FROM run_relationships
         WHERE parent_run_id = NEW.child_run_id
        UNION
        SELECT relationship.child_run_id
          FROM run_relationships AS relationship
          JOIN descendants
            ON relationship.parent_run_id = descendants.run_id
      )
      SELECT 1 FROM descendants WHERE run_id = NEW.parent_run_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'Run Relationship would create a lineage cycle');
    END;

    DROP TRIGGER IF EXISTS run_relationships_reject_update;
    CREATE TRIGGER run_relationships_reject_update
    BEFORE UPDATE ON run_relationships
    BEGIN
      SELECT RAISE(ABORT, 'Run Relationship is immutable');
    END;

    DROP TRIGGER IF EXISTS run_relationships_reject_delete;
    CREATE TRIGGER run_relationships_reject_delete
    BEFORE DELETE ON run_relationships
    BEGIN
      SELECT RAISE(ABORT, 'Run Relationship is immutable');
    END;

    DROP TRIGGER IF EXISTS run_relationships_reject_replacement;
    CREATE TRIGGER run_relationships_reject_replacement
    BEFORE INSERT ON run_relationships
    WHEN EXISTS (
      SELECT 1 FROM run_relationships AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.relationship_sha256 = NEW.relationship_sha256
         OR (
           existing.child_run_id = NEW.child_run_id
           AND existing.relation = NEW.relation
         )
    )
    BEGIN
      SELECT RAISE(ABORT, 'Run Relationship replacement rejected');
    END;

    -- Preserve both foreign Run identities even on SQLite clients that did not
    -- enable foreign_keys, including the implicit DELETE phase of REPLACE.
    DROP TRIGGER IF EXISTS run_relationships_reject_run_id_update;
    CREATE TRIGGER run_relationships_reject_run_id_update
    BEFORE UPDATE OF id ON cockpit_jobs
    WHEN NEW.id IS NOT OLD.id AND EXISTS (
      SELECT 1 FROM run_relationships AS relationship
      WHERE relationship.parent_run_id = OLD.id
         OR relationship.child_run_id = OLD.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run named by Run Relationship evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS run_relationships_reject_run_delete;
    CREATE TRIGGER run_relationships_reject_run_delete
    BEFORE DELETE ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1 FROM run_relationships AS relationship
      WHERE relationship.parent_run_id = OLD.id
         OR relationship.child_run_id = OLD.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run named by Run Relationship evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS run_relationships_reject_run_replacement;
    CREATE TRIGGER run_relationships_reject_run_replacement
    BEFORE INSERT ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1
        FROM cockpit_jobs AS existing
        JOIN run_relationships AS relationship
          ON relationship.parent_run_id = existing.id
          OR relationship.child_run_id = existing.id
       WHERE existing.id = NEW.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run named by Run Relationship evidence cannot be replaced');
    END;

    -- A Qualification Record is an immutable, scope-limited promotion fact.
    -- It may cite only present receipt links from succeeded Workflow Package
    -- Runs in one Evidence Epoch. The record grants no queue or mutation
    -- authority; runtime applicability is resolved separately and fails closed.
    CREATE TABLE IF NOT EXISTS recipe_qualification_records (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      qualification_id TEXT NOT NULL UNIQUE CHECK (
        qualification_id = 'recipe-qualification@sha256:' || qualification_sha256
      ),
      qualification_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(qualification_sha256) = 64
        AND qualification_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      policy_id TEXT NOT NULL CHECK (length(trim(policy_id)) > 0),
      policy_version TEXT NOT NULL CHECK (length(trim(policy_version)) > 0),
      scope_id TEXT NOT NULL CHECK (length(trim(scope_id)) > 0),
      scope_constraints_sha256 TEXT NOT NULL CHECK (
        length(scope_constraints_sha256) = 64
        AND scope_constraints_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      evidence_epoch TEXT NOT NULL CHECK (length(trim(evidence_epoch)) > 0),
      recipe_id TEXT NOT NULL CHECK (length(trim(recipe_id)) > 0),
      recipe_version TEXT NOT NULL CHECK (length(trim(recipe_version)) > 0),
      workflow_package_revision TEXT NOT NULL CHECK (
        length(trim(workflow_package_revision)) > 0
      ),
      model_manifest_sha256 TEXT NOT NULL CHECK (
        length(model_manifest_sha256) = 64
        AND model_manifest_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      declared_settings_sha256 TEXT NOT NULL CHECK (
        length(declared_settings_sha256) = 64
        AND declared_settings_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      prompt_authorship TEXT NOT NULL CHECK (
        prompt_authorship IN ('any', 'exact', 'guided')
      ),
      issued_by TEXT NOT NULL CHECK (length(trim(issued_by)) > 0),
      issued_at TEXT NOT NULL CHECK (length(trim(issued_at)) > 0),
      record_json TEXT NOT NULL CHECK (
        json_valid(record_json) AND json_type(record_json) = 'object'
      )
    );

    CREATE INDEX IF NOT EXISTS idx_recipe_qualification_records_recipe
      ON recipe_qualification_records(recipe_id, recipe_version, sequence);

    DROP TRIGGER IF EXISTS recipe_qualification_records_validate_insert;
    CREATE TRIGGER recipe_qualification_records_validate_insert
    BEFORE INSERT ON recipe_qualification_records
    WHEN zb_recipe_qualification_record_valid(NEW.record_json) != 1
      OR json_extract(NEW.record_json, '$.version') IS NOT NEW.schema_version
      OR json_extract(NEW.record_json, '$.qualificationId')
        IS NOT NEW.qualification_id
      OR json_extract(NEW.record_json, '$.qualificationSha256')
        IS NOT NEW.qualification_sha256
      OR json_extract(NEW.record_json, '$.policy.id') IS NOT NEW.policy_id
      OR json_extract(NEW.record_json, '$.policy.version') IS NOT NEW.policy_version
      OR json_extract(NEW.record_json, '$.scope.id') IS NOT NEW.scope_id
      OR json_extract(NEW.record_json, '$.scope.constraintsSha256')
        IS NOT NEW.scope_constraints_sha256
      OR json_extract(NEW.record_json, '$.evidenceEpoch') IS NOT NEW.evidence_epoch
      OR json_extract(NEW.record_json, '$.recipe.id') IS NOT NEW.recipe_id
      OR json_extract(NEW.record_json, '$.recipe.version') IS NOT NEW.recipe_version
      OR json_extract(NEW.record_json, '$.workflowPackage.revisionId')
        IS NOT NEW.workflow_package_revision
      OR json_extract(NEW.record_json, '$.modelManifest.manifestSha256')
        IS NOT NEW.model_manifest_sha256
      OR json_extract(NEW.record_json, '$.declaredSettings.snapshotSha256')
        IS NOT NEW.declared_settings_sha256
      OR json_extract(NEW.record_json, '$.promptAuthorship')
        IS NOT NEW.prompt_authorship
      OR json_extract(NEW.record_json, '$.issuedBy') IS NOT NEW.issued_by
      OR json_extract(NEW.record_json, '$.issuedAt') IS NOT NEW.issued_at
      OR EXISTS (
        SELECT 1
        FROM json_each(NEW.record_json, '$.qualifyingRuns') AS qualifying
        WHERE NOT EXISTS (
          SELECT 1 FROM cockpit_jobs AS run
          WHERE run.id = json_extract(qualifying.value, '$.runId')
            AND run.kind = 'workflow-package'
            AND run.status = 'succeeded'
        )
        OR NOT EXISTS (
          SELECT 1 FROM generation_receipt_events AS receipt
          WHERE receipt.event_id = json_extract(
              qualifying.value, '$.intentEventId'
            )
            AND receipt.run_id = json_extract(qualifying.value, '$.runId')
            AND receipt.evidence_epoch = NEW.evidence_epoch
            AND receipt.link = 'intent'
            AND receipt.state = 'present'
            AND json_extract(receipt.payload_json, '$.rawIntent.runDiscipline')
              = 'experiment'
        )
        OR NOT EXISTS (
          SELECT 1 FROM generation_receipt_events AS receipt
          WHERE receipt.event_id = json_extract(
              qualifying.value, '$.workflowPackageEventId'
            )
            AND receipt.run_id = json_extract(qualifying.value, '$.runId')
            AND receipt.evidence_epoch = NEW.evidence_epoch
            AND receipt.link = 'workflow-package'
            AND receipt.state = 'present'
            AND json_extract(receipt.payload_json, '$.revisionId')
              = NEW.workflow_package_revision
            AND json_extract(receipt.payload_json, '$.modelManifest.manifestSha256')
              = NEW.model_manifest_sha256
        )
        OR NOT EXISTS (
          SELECT 1 FROM generation_receipt_events AS receipt
          WHERE receipt.event_id = json_extract(
              qualifying.value, '$.declaredBindingsEventId'
            )
            AND receipt.run_id = json_extract(qualifying.value, '$.runId')
            AND receipt.evidence_epoch = NEW.evidence_epoch
            AND receipt.link = 'declared-bindings'
            AND receipt.state = 'present'
        )
        OR NOT EXISTS (
          SELECT 1
          FROM generation_receipt_events AS submitted
          JOIN generation_receipt_events AS executed
            ON executed.run_id = submitted.run_id
          WHERE submitted.event_id = json_extract(
              qualifying.value, '$.submittedGraphEventId'
            )
            AND executed.event_id = json_extract(
              qualifying.value, '$.executedGraphEventId'
            )
            AND submitted.run_id = json_extract(qualifying.value, '$.runId')
            AND submitted.evidence_epoch = NEW.evidence_epoch
            AND executed.evidence_epoch = NEW.evidence_epoch
            AND submitted.link = 'submitted-graph'
            AND executed.link = 'executed-graph'
            AND submitted.state = 'present'
            AND executed.state = 'present'
            AND json_extract(submitted.payload_json, '$.graphSha256')
              = json_extract(executed.payload_json, '$.graphSha256')
        )
        OR NOT EXISTS (
          SELECT 1 FROM generation_receipt_events AS receipt
          WHERE receipt.event_id = json_extract(
              qualifying.value, '$.outputArtifactEventId'
            )
            AND receipt.run_id = json_extract(qualifying.value, '$.runId')
            AND receipt.evidence_epoch = NEW.evidence_epoch
            AND receipt.link = 'output-artifact'
            AND receipt.state = 'present'
            AND json_extract(receipt.payload_json, '$.sha256')
              = json_extract(qualifying.value, '$.outputArtifactSha256')
        )
        OR NOT EXISTS (
          SELECT 1 FROM generation_receipt_events AS receipt
          WHERE receipt.event_id = json_extract(
              qualifying.value, '$.humanVerdictEventId'
            )
            AND receipt.run_id = json_extract(qualifying.value, '$.runId')
            AND receipt.evidence_epoch = NEW.evidence_epoch
            AND receipt.link = 'human-verdict'
            AND receipt.state = 'present'
            AND receipt.payload_sha256 = json_extract(
              qualifying.value, '$.humanVerdictPayloadSha256'
            )
            AND json_extract(receipt.payload_json, '$.artifactSha256')
              = json_extract(qualifying.value, '$.outputArtifactSha256')
            AND json_extract(receipt.payload_json, '$.verdict') = 'pass'
            AND json_extract(receipt.payload_json, '$.disposition') = 'approved'
        )
        OR EXISTS (
          SELECT 1 FROM generation_receipt_events AS attention
          WHERE attention.run_id = json_extract(qualifying.value, '$.runId')
            AND attention.link = 'measurements'
            AND attention.event_key LIKE 'measurements:prism-attention:%'
            AND (attention.evidence_epoch != NEW.evidence_epoch
              OR zb_prism_attention_measurement_valid(attention.event_key, attention.run_id, attention.state, attention.payload_json, attention.payload_sha256,
                (SELECT json_group_array(json_object('eventId',event_id,'eventKey',event_key,'runId',run_id,'link',link,'state',state,'payloadSha256',payload_sha256,'payload',json(payload_json)))
                 FROM generation_receipt_events WHERE run_id = attention.run_id),
                (SELECT json_extract(payload_json,'$.promptId') FROM generation_receipt_events WHERE event_id = json_extract(qualifying.value,'$.submittedGraphEventId'))
              ) != 1)
        )
        OR (
          json_type(qualifying.value, '$.measurementsEventId') = 'null'
          AND EXISTS (
            SELECT 1 FROM generation_receipt_events AS receipt
            WHERE receipt.run_id = json_extract(qualifying.value, '$.runId')
              AND receipt.link = 'measurements'
              AND (receipt.state IN ('present', 'failed') OR receipt.event_key LIKE 'measurements:prism-attention:%')
              AND (
                receipt.evidence_epoch != NEW.evidence_epoch
                OR zb_execution_memory_measurement_valid(
                  receipt.event_key, receipt.run_id, receipt.state,
                  receipt.payload_json, receipt.payload_sha256,
                  (SELECT payload_json FROM generation_receipt_events
                   WHERE event_id = json_extract(qualifying.value, '$.submittedGraphEventId')),
                  (SELECT payload_json FROM generation_receipt_events
                   WHERE event_id = json_extract(qualifying.value, '$.executedGraphEventId')),
                  (SELECT payload_json FROM generation_receipt_events
                   WHERE event_id = json_extract(qualifying.value, '$.workflowPackageEventId')),
                  (SELECT payload_json FROM generation_receipt_events
                   WHERE event_id = json_extract(qualifying.value, '$.declaredBindingsEventId'))
                ) != 1
                AND zb_prism_attention_measurement_valid(receipt.event_key, receipt.run_id, receipt.state, receipt.payload_json, receipt.payload_sha256,
                  (SELECT json_group_array(json_object('eventId',event_id,'eventKey',event_key,'runId',run_id,'link',link,'state',state,'payloadSha256',payload_sha256,'payload',json(payload_json)))
                   FROM generation_receipt_events WHERE run_id = receipt.run_id),
                  (SELECT json_extract(payload_json,'$.promptId') FROM generation_receipt_events WHERE event_id = json_extract(qualifying.value,'$.submittedGraphEventId'))
                ) != 1
                AND zb_prism_face_measurement_valid(receipt.event_key, receipt.run_id, receipt.state, receipt.payload_json, receipt.payload_sha256,
                  (SELECT json_group_array(json_object('eventId',event_id,'eventKey',event_key,'runId',run_id,'link',link,'state',state,'payloadSha256',payload_sha256,'payload',json(payload_json)))
                   FROM generation_receipt_events WHERE run_id = receipt.run_id),
                  (SELECT json_extract(payload_json,'$.promptId') FROM generation_receipt_events WHERE event_id = json_extract(qualifying.value,'$.submittedGraphEventId'))
                ) != 1
              )
          )
        )
        OR (
          json_type(qualifying.value, '$.measurementsEventId') != 'null'
          AND NOT EXISTS (
            SELECT 1 FROM generation_receipt_events AS receipt
            WHERE receipt.event_id = json_extract(
                qualifying.value, '$.measurementsEventId'
              )
              AND receipt.event_key NOT LIKE 'measurements:prism-attention:%'
              AND receipt.event_key NOT LIKE 'measurements:prism-face:%'
              AND receipt.event_key NOT LIKE 'measurements:prism-face-stop:%'
              AND receipt.event_key NOT LIKE 'measurements:prism-parity:v2:%'
              AND receipt.run_id = json_extract(qualifying.value, '$.runId')
              AND receipt.evidence_epoch = NEW.evidence_epoch
              AND receipt.link = 'measurements'
              AND receipt.state = 'present'
          )
        )
      )
    BEGIN
      SELECT RAISE(ABORT, 'malformed or unreceipted Recipe Qualification Record');
    END;

    DROP TRIGGER IF EXISTS recipe_qualification_records_reject_update;
    CREATE TRIGGER recipe_qualification_records_reject_update
    BEFORE UPDATE ON recipe_qualification_records
    BEGIN
      SELECT RAISE(ABORT, 'Recipe Qualification Record is immutable');
    END;

    DROP TRIGGER IF EXISTS recipe_qualification_records_reject_delete;
    CREATE TRIGGER recipe_qualification_records_reject_delete
    BEFORE DELETE ON recipe_qualification_records
    BEGIN
      SELECT RAISE(ABORT, 'Recipe Qualification Record is immutable');
    END;

    DROP TRIGGER IF EXISTS recipe_qualification_records_reject_replacement;
    CREATE TRIGGER recipe_qualification_records_reject_replacement
    BEFORE INSERT ON recipe_qualification_records
    WHEN EXISTS (
      SELECT 1 FROM recipe_qualification_records AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.qualification_id = NEW.qualification_id
         OR existing.qualification_sha256 = NEW.qualification_sha256
    )
    BEGIN
      SELECT RAISE(ABORT, 'Recipe Qualification Record replacement rejected');
    END;

    -- A qualifying Run is a single-use promotion authority. JSON membership
    -- cannot be expressed as a conventional UNIQUE index, so reject any
    -- overlap atomically at SQLite's write boundary. Concurrent writers are
    -- serialized before this trigger evaluates.
    DROP TRIGGER IF EXISTS recipe_qualification_records_reject_run_overlap;
    CREATE TRIGGER recipe_qualification_records_reject_run_overlap
    BEFORE INSERT ON recipe_qualification_records
    WHEN EXISTS (
      SELECT 1
        FROM recipe_qualification_records AS existing
        JOIN json_each(
          existing.record_json,
          '$.qualifyingRuns'
        ) AS existing_run
        JOIN json_each(
          NEW.record_json,
          '$.qualifyingRuns'
        ) AS new_run
       WHERE json_extract(existing_run.value, '$.runId')
           = json_extract(new_run.value, '$.runId')
    )
    BEGIN
      SELECT RAISE(
        ABORT,
        'a qualifying Run may belong to only one Recipe Qualification Record'
      );
    END;

    -- ComfyUI resolves LoadImage paths after /prompt returns. Conditioned
    -- Workflow Package Runs therefore own immutable, content-addressed copies
    -- until terminal history proves that asynchronous consumption is over.
    -- Rows are never removed: cleanup changes lifecycle state while preserving
    -- the receipt-bound identity and its audit trail.
    CREATE TABLE IF NOT EXISTS workflow_package_run_inputs (
      run_id TEXT NOT NULL CHECK (
        length(trim(run_id)) > 0
        AND run_id NOT GLOB '*[^a-zA-Z0-9_-]*'
      ),
      role TEXT NOT NULL CHECK (
        length(role) > 0
        AND role = lower(role)
        AND role NOT GLOB '*[^a-z0-9-]*'
        AND role NOT LIKE '-%'
        AND role NOT LIKE '%-'
        AND role NOT LIKE '%--%'
      ),
      ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
      receipt_event_id TEXT NOT NULL UNIQUE CHECK (
        length(receipt_event_id) = 64
        AND receipt_event_id NOT GLOB '*[^0-9a-f]*'
      ),
      artifact_sha256 TEXT NOT NULL CHECK (
        length(artifact_sha256) = 64
        AND artifact_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      extension TEXT NOT NULL CHECK (
        length(extension) BETWEEN 1 AND 12
        AND extension = lower(extension)
        AND extension NOT GLOB '*[^a-z0-9]*'
      ),
      filename TEXT NOT NULL CHECK (length(trim(filename)) > 0),
      subfolder TEXT NOT NULL CHECK (length(trim(subfolder)) > 0),
      relative_path TEXT NOT NULL UNIQUE CHECK (length(trim(relative_path)) > 0),
      state TEXT NOT NULL CHECK (state IN (
        'ready', 'retained', 'deleting', 'deleted', 'quarantined'
      )),
      created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
      ready_at TEXT NOT NULL CHECK (length(trim(ready_at)) > 0),
      retained_at TEXT,
      terminal_history_event_id TEXT,
      terminal_history_at TEXT,
      deleting_at TEXT,
      deleted_at TEXT,
      quarantined_at TEXT,
      quarantine_reason TEXT,
      updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
      PRIMARY KEY (run_id, role, ordinal),
      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id),
      FOREIGN KEY (receipt_event_id) REFERENCES generation_receipt_events(event_id),
      FOREIGN KEY (terminal_history_event_id) REFERENCES generation_receipt_events(event_id),
      CHECK (
        (terminal_history_event_id IS NULL AND terminal_history_at IS NULL)
        OR (
          terminal_history_event_id IS NOT NULL
          AND terminal_history_at IS NOT NULL
          AND length(terminal_history_event_id) = 64
          AND terminal_history_event_id NOT GLOB '*[^0-9a-f]*'
          AND length(trim(terminal_history_at)) > 0
        )
      ),
      CHECK (
        (state = 'ready'
          AND retained_at IS NULL
          AND terminal_history_event_id IS NULL
          AND deleting_at IS NULL
          AND deleted_at IS NULL
          AND quarantined_at IS NULL
          AND quarantine_reason IS NULL)
        OR (state = 'retained'
          AND retained_at IS NOT NULL
          AND deleting_at IS NULL
          AND deleted_at IS NULL
          AND quarantined_at IS NULL
          AND quarantine_reason IS NULL)
        OR (state = 'deleting'
          AND deleting_at IS NOT NULL
          AND deleted_at IS NULL
          AND quarantined_at IS NULL
          AND quarantine_reason IS NULL)
        OR (state = 'deleted'
          AND deleting_at IS NOT NULL
          AND deleted_at IS NOT NULL
          AND quarantined_at IS NULL
          AND quarantine_reason IS NULL)
        OR (state = 'quarantined'
          AND deleted_at IS NULL
          AND quarantined_at IS NOT NULL
          AND length(trim(quarantine_reason)) > 0)
      )
    );

    CREATE INDEX IF NOT EXISTS idx_workflow_package_run_inputs_cleanup
      ON workflow_package_run_inputs(state, terminal_history_at, run_id);

    DROP TRIGGER IF EXISTS workflow_package_run_inputs_validate_insert;
    CREATE TRIGGER workflow_package_run_inputs_validate_insert
    BEFORE INSERT ON workflow_package_run_inputs
    WHEN NEW.state != 'ready'
      OR length(NEW.run_id) != 36
      OR NEW.run_id != lower(NEW.run_id)
      OR substr(NEW.run_id, 9, 1) != '-'
      OR substr(NEW.run_id, 14, 1) != '-'
      OR substr(NEW.run_id, 15, 1) != '4'
      OR substr(NEW.run_id, 19, 1) != '-'
      OR substr(NEW.run_id, 20, 1) NOT GLOB '[89ab]'
      OR substr(NEW.run_id, 24, 1) != '-'
      OR replace(NEW.run_id, '-', '') GLOB '*[^0-9a-f]*'
      OR NEW.created_at IS NOT NEW.ready_at
      OR NEW.filename IS NOT printf(
        '%s-%d-%s.%s', NEW.role, NEW.ordinal, NEW.artifact_sha256, NEW.extension
      )
      OR NEW.subfolder IS NOT printf('zerobandwidth-runs/%s', NEW.run_id)
      OR NEW.relative_path IS NOT printf('%s/%s', NEW.subfolder, NEW.filename)
      OR NOT EXISTS (
        SELECT 1 FROM cockpit_jobs AS run
        WHERE run.id = NEW.run_id AND run.kind = 'workflow-package'
      )
      OR NOT EXISTS (
        SELECT 1 FROM generation_receipt_events AS receipt
        WHERE receipt.event_id = NEW.receipt_event_id
          AND receipt.run_id = NEW.run_id
          AND (
            receipt.event_key = 'initial:input-artifact'
            OR (
              receipt.event_key = printf(
                'artifact:input:%s:%d:present', NEW.role, NEW.ordinal
              )
              AND EXISTS (
                SELECT 1 FROM generation_receipt_events AS initial
                WHERE initial.run_id = NEW.run_id
                  AND initial.event_key = 'initial:input-artifact'
                  AND initial.link = 'input-artifact'
                  AND initial.state = 'present'
                  AND json_extract(initial.payload_json, '$.contractVersion') IS 2
                  AND typeof(json_extract(initial.payload_json, '$.bindingId')) = 'text'
                  AND json_extract(initial.payload_json, '$.bindingId')
                    IS NOT printf('input:%s:%d', NEW.role, NEW.ordinal)
              )
            )
          )
          AND receipt.link = 'input-artifact'
          AND receipt.state = 'present'
          AND json_extract(receipt.payload_json, '$.contractVersion') IS 2
          AND json_extract(receipt.payload_json, '$.role') IS NEW.role
          AND json_extract(receipt.payload_json, '$.ordinal') IS NEW.ordinal
          AND json_extract(receipt.payload_json, '$.bindingId')
            IS printf('input:%s:%d', NEW.role, NEW.ordinal)
          AND typeof(json_extract(receipt.payload_json, '$.mediaKind')) = 'text'
          AND length(trim(json_extract(receipt.payload_json, '$.mediaKind'))) > 0
          AND json_extract(receipt.payload_json, '$.mediaKind')
            = lower(json_extract(receipt.payload_json, '$.mediaKind'))
          AND json_extract(receipt.payload_json, '$.mediaKind')
            NOT GLOB '*[^a-z0-9-]*'
          AND json_extract(receipt.payload_json, '$.artifactId')
            IS printf('sha256:%s', NEW.artifact_sha256)
          AND json_extract(receipt.payload_json, '$.sha256') IS NEW.artifact_sha256
          AND json_extract(receipt.payload_json, '$.byteLength') IS NEW.byte_length
          AND json_extract(receipt.payload_json, '$.locator.type') IS 'input'
          AND json_extract(receipt.payload_json, '$.locator.filename') IS NEW.filename
          AND json_extract(receipt.payload_json, '$.locator.subfolder') IS NEW.subfolder
      )
    BEGIN
      SELECT RAISE(ABORT, 'malformed receipt-bound Workflow Package Run input');
    END;

    DROP TRIGGER IF EXISTS workflow_package_run_inputs_reject_identity_update;
    CREATE TRIGGER workflow_package_run_inputs_reject_identity_update
    BEFORE UPDATE OF run_id, role, ordinal, receipt_event_id, artifact_sha256,
      byte_length, extension, filename, subfolder, relative_path, created_at,
      ready_at ON workflow_package_run_inputs
    WHEN NEW.run_id IS NOT OLD.run_id
      OR NEW.role IS NOT OLD.role
      OR NEW.ordinal IS NOT OLD.ordinal
      OR NEW.receipt_event_id IS NOT OLD.receipt_event_id
      OR NEW.artifact_sha256 IS NOT OLD.artifact_sha256
      OR NEW.byte_length IS NOT OLD.byte_length
      OR NEW.extension IS NOT OLD.extension
      OR NEW.filename IS NOT OLD.filename
      OR NEW.subfolder IS NOT OLD.subfolder
      OR NEW.relative_path IS NOT OLD.relative_path
      OR NEW.created_at IS NOT OLD.created_at
      OR NEW.ready_at IS NOT OLD.ready_at
    BEGIN
      SELECT RAISE(ABORT, 'Workflow Package Run input identity is immutable');
    END;

    DROP TRIGGER IF EXISTS workflow_package_run_inputs_validate_lifecycle_update;
    CREATE TRIGGER workflow_package_run_inputs_validate_lifecycle_update
    BEFORE UPDATE ON workflow_package_run_inputs
    WHEN (
      NEW.state IS NOT OLD.state
      AND NOT (
        (OLD.state = 'ready' AND NEW.state IN ('retained', 'deleting', 'quarantined'))
        OR (OLD.state = 'retained' AND NEW.state IN ('deleting', 'quarantined'))
        OR (OLD.state = 'deleting' AND NEW.state IN ('deleted', 'quarantined'))
      )
    )
      OR (OLD.retained_at IS NOT NULL AND NEW.retained_at IS NOT OLD.retained_at)
      OR (
        OLD.terminal_history_event_id IS NOT NULL
        AND NEW.terminal_history_event_id IS NOT OLD.terminal_history_event_id
      )
      OR (
        OLD.terminal_history_at IS NOT NULL
        AND NEW.terminal_history_at IS NOT OLD.terminal_history_at
      )
      OR (OLD.deleting_at IS NOT NULL AND NEW.deleting_at IS NOT OLD.deleting_at)
      OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NOT OLD.deleted_at)
      OR (OLD.quarantined_at IS NOT NULL AND NEW.quarantined_at IS NOT OLD.quarantined_at)
      OR (
        OLD.quarantine_reason IS NOT NULL
        AND NEW.quarantine_reason IS NOT OLD.quarantine_reason
      )
    BEGIN
      SELECT RAISE(ABORT, 'Workflow Package Run input lifecycle is monotonic');
    END;

    DROP TRIGGER IF EXISTS workflow_package_run_inputs_validate_terminal_history;
    DROP TRIGGER IF EXISTS workflow_package_run_inputs_require_cleanup_eligibility;
    DROP VIEW IF EXISTS workflow_package_run_input_terminal_authority;
    CREATE VIEW workflow_package_run_input_terminal_authority AS
    SELECT terminal.run_id, terminal.event_id AS terminal_event_id, run.prompt_id
    FROM generation_receipt_events AS terminal
    JOIN cockpit_jobs AS run
      ON run.id = terminal.run_id AND run.kind = 'workflow-package'
    JOIN generation_receipt_events AS accepted
      ON accepted.run_id = terminal.run_id
      AND accepted.event_key = 'submitted-graph:accepted'
      AND accepted.link = 'submitted-graph'
      AND accepted.state = 'present'
    JOIN generation_receipt_events AS candidate
      ON candidate.run_id = terminal.run_id
      AND candidate.event_key = 'initial:submitted-graph'
      AND candidate.link = 'submitted-graph'
      AND candidate.state = 'not-run'
    WHERE terminal.event_key = 'executed-graph:terminal'
      AND terminal.link = 'executed-graph'
      AND terminal.state IN ('present', 'failed')
      AND candidate.evidence_epoch = accepted.evidence_epoch
      AND accepted.evidence_epoch = terminal.evidence_epoch
      AND candidate.sequence < accepted.sequence
      AND accepted.sequence < terminal.sequence
      AND json_extract(terminal.payload_json, '$.contractVersion') IS 1
      AND typeof(json_extract(terminal.payload_json, '$.promptId')) = 'text'
      AND length(trim(json_extract(terminal.payload_json, '$.promptId'))) > 0
      AND json_extract(terminal.payload_json, '$.promptId') IS run.prompt_id
      AND json_extract(accepted.payload_json, '$.contractVersion') IS 1
      AND json_extract(accepted.payload_json, '$.promptId') IS run.prompt_id
      AND typeof(json_extract(accepted.payload_json, '$.graphSha256')) = 'text'
      AND length(json_extract(accepted.payload_json, '$.graphSha256')) = 64
      AND json_extract(accepted.payload_json, '$.graphSha256') NOT GLOB '*[^0-9a-f]*'
      AND json_type(accepted.payload_json, '$.graph') = 'object'
      AND json_extract(candidate.payload_json, '$.contractVersion') IS 1
      AND json_extract(candidate.payload_json, '$.candidateGraphSha256')
        IS json_extract(accepted.payload_json, '$.graphSha256')
      AND json_type(candidate.payload_json, '$.candidateGraph') = 'object'
      AND json_extract(candidate.payload_json, '$.candidateGraph')
        IS json_extract(accepted.payload_json, '$.graph')
      AND (
        (
          terminal.state = 'present'
          AND typeof(json_extract(terminal.payload_json, '$.graphSha256')) = 'text'
          AND length(json_extract(terminal.payload_json, '$.graphSha256')) = 64
          AND json_extract(terminal.payload_json, '$.graphSha256') NOT GLOB '*[^0-9a-f]*'
          AND json_extract(terminal.payload_json, '$.graphSha256')
            IS json_extract(accepted.payload_json, '$.graphSha256')
          AND json_type(terminal.payload_json, '$.graph') = 'object'
          AND json_extract(terminal.payload_json, '$.graph')
            IS json_extract(accepted.payload_json, '$.graph')
        )
        OR (
          terminal.state = 'failed'
          AND json_extract(terminal.payload_json, '$.failureKind') IN (
            'execution-failed', 'submitted-mismatch', 'executed-mismatch'
          )
          AND typeof(json_extract(terminal.payload_json, '$.reason')) = 'text'
          AND length(trim(json_extract(terminal.payload_json, '$.reason'))) > 0
        )
      )
      AND (
        SELECT count(*) FROM generation_receipt_events AS submitted_chain
        WHERE submitted_chain.run_id = terminal.run_id
          AND submitted_chain.link = 'submitted-graph'
          AND substr(submitted_chain.event_key, 1, 8) != 'initial:'
      ) = 1
      AND (
        SELECT count(*) FROM generation_receipt_events AS executed_chain
        WHERE executed_chain.run_id = terminal.run_id
          AND executed_chain.link = 'executed-graph'
          AND substr(executed_chain.event_key, 1, 8) != 'initial:'
      ) = 1;

    CREATE TRIGGER workflow_package_run_inputs_validate_terminal_history
    BEFORE UPDATE OF terminal_history_event_id, terminal_history_at
      ON workflow_package_run_inputs
    WHEN NEW.terminal_history_event_id IS NOT NULL
      AND OLD.terminal_history_event_id IS NULL
      AND (
        NEW.retained_at IS NULL
        OR NEW.state NOT IN ('retained', 'quarantined')
        OR NOT EXISTS (
          SELECT 1 FROM workflow_package_run_input_terminal_authority AS authority
          WHERE authority.run_id = NEW.run_id
            AND authority.terminal_event_id = NEW.terminal_history_event_id
        )
      )
    BEGIN
      SELECT RAISE(ABORT, 'terminal history must match exact executed-graph receipt evidence and retained submission provenance');
    END;

    CREATE TRIGGER workflow_package_run_inputs_require_cleanup_eligibility
    BEFORE UPDATE OF state ON workflow_package_run_inputs
    WHEN NEW.state = 'deleting'
      AND OLD.state != 'deleting'
      AND NOT EXISTS (
        SELECT 1 FROM cockpit_jobs AS run
        WHERE run.id = NEW.run_id
          AND run.kind = 'workflow-package'
          AND run.status IN ('succeeded', 'failed', 'stopped')
          AND (
            (
              NEW.retained_at IS NULL
              AND run.prompt_id IS NULL
              AND NEW.terminal_history_event_id IS NULL
            )
            OR (
              NEW.retained_at IS NOT NULL
              AND run.prompt_id IS NOT NULL
              AND NEW.terminal_history_event_id IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM workflow_package_run_input_terminal_authority AS authority
                WHERE authority.run_id = NEW.run_id
                  AND authority.terminal_event_id = NEW.terminal_history_event_id
                  AND authority.prompt_id IS run.prompt_id
              )
            )
            OR (
              NEW.retained_at IS NOT NULL
              AND NEW.terminal_history_event_id IS NULL
              AND run.status = 'failed'
              AND run.prompt_id IS NEW.run_id
              AND json_valid(run.result_json)
              AND json_type(
                run.result_json,
                '$.workflowPackageSubmission'
              ) = 'object'
              AND json_extract(
                run.result_json,
                '$.workflowPackageSubmission.contractVersion'
              ) IS 1
              AND json_extract(
                run.result_json,
                '$.workflowPackageSubmission.phase'
              ) IS 'submitting'
              AND json_extract(
                run.result_json,
                '$.workflowPackageSubmission.promptId'
              ) IS run.prompt_id
              AND typeof(json_extract(
                run.result_json,
                '$.workflowPackageSubmission.candidateGraphSha256'
              )) = 'text'
              AND length(json_extract(
                run.result_json,
                '$.workflowPackageSubmission.candidateGraphSha256'
              )) = 64
              AND json_extract(
                run.result_json,
                '$.workflowPackageSubmission.candidateGraphSha256'
              ) NOT GLOB '*[^0-9a-f]*'
              AND json_type(
                run.result_json,
                '$.workflowPackageSubmission.candidateGraph'
              ) = 'object'
              AND EXISTS (
                SELECT 1 FROM generation_receipt_events AS candidate
                WHERE candidate.run_id = NEW.run_id
                  AND candidate.event_key = 'initial:submitted-graph'
                  AND candidate.link = 'submitted-graph'
                  AND candidate.state = 'not-run'
                  AND json_type(
                    candidate.payload_json,
                    '$.candidateGraph'
                  ) = 'object'
                  AND json_extract(
                    candidate.payload_json,
                    '$.candidateGraphSha256'
                  ) IS json_extract(
                    run.result_json,
                    '$.workflowPackageSubmission.candidateGraphSha256'
                  )
              )
              AND json_type(
                run.result_json,
                '$.workflowPackageTerminalIntent'
              ) = 'object'
              AND json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.contractVersion'
              ) IS 1
              AND json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.status'
              ) IS 'failed'
              AND json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.kind'
              ) IS 'submission-rejected'
              AND typeof(json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.reason'
              )) = 'text'
              AND length(trim(json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.reason'
              ))) > 0
              AND typeof(json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.recordedAt'
              )) = 'text'
              AND length(trim(json_extract(
                run.result_json,
                '$.workflowPackageTerminalIntent.recordedAt'
              ))) > 0
              AND NOT EXISTS (
                SELECT 1 FROM generation_receipt_events AS executed
                WHERE executed.run_id = NEW.run_id
                  AND executed.link = 'executed-graph'
                  AND executed.state IN ('present', 'failed')
              )
              AND NOT EXISTS (
                SELECT 1 FROM generation_receipt_events AS accepted
                WHERE accepted.run_id = NEW.run_id
                  AND accepted.link = 'submitted-graph'
                  AND substr(accepted.event_key, 1, 8) != 'initial:'
              )
            )
          )
      )
    BEGIN
      SELECT RAISE(ABORT, 'Workflow Package Run input is not cleanup-eligible');
    END;

    DROP TRIGGER IF EXISTS workflow_package_run_inputs_reject_delete;
    CREATE TRIGGER workflow_package_run_inputs_reject_delete
    BEFORE DELETE ON workflow_package_run_inputs
    BEGIN
      SELECT RAISE(ABORT, 'Workflow Package Run inputs are append-only and cannot be deleted');
    END;

    DROP TRIGGER IF EXISTS workflow_package_run_inputs_reject_replacement;
    CREATE TRIGGER workflow_package_run_inputs_reject_replacement
    BEFORE INSERT ON workflow_package_run_inputs
    WHEN EXISTS (
      SELECT 1 FROM workflow_package_run_inputs AS existing
      WHERE (
        existing.run_id = NEW.run_id
        AND existing.role = NEW.role
        AND existing.ordinal = NEW.ordinal
      )
        OR existing.receipt_event_id = NEW.receipt_event_id
        OR existing.relative_path = NEW.relative_path
        OR (
          NEW.terminal_history_event_id IS NOT NULL
          AND existing.terminal_history_event_id = NEW.terminal_history_event_id
        )
    )
    BEGIN
      SELECT RAISE(ABORT, 'Workflow Package Run input replacement rejected');
    END;

    -- Managed Character reference candidates are immutable input previews.
    -- They do not own a Character slot, Run, receipt, or staged input. Producer
    -- acceptance is a second immutable hash-only fact, never prompt text.
    CREATE TABLE IF NOT EXISTS character_reference_candidates (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      candidate_id TEXT NOT NULL UNIQUE CHECK (
        length(candidate_id) = 36
        AND candidate_id = lower(candidate_id)
      ),
      candidate_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(candidate_sha256) = 64
        AND candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      character_id TEXT NOT NULL CHECK (length(trim(character_id)) > 0),
      target_view TEXT NOT NULL CHECK (
        target_view IN ('side', 'headshot', '3q-left', '3q-right', 'body', 'back')
      ),
      character_revision TEXT NOT NULL CHECK (
        length(trim(character_revision)) > 0
      ),
      source_snapshot_sha256 TEXT NOT NULL CHECK (
        length(source_snapshot_sha256) = 64
        AND source_snapshot_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      target_slot_snapshot_sha256 TEXT NOT NULL CHECK (
        length(target_slot_snapshot_sha256) = 64
        AND target_slot_snapshot_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      exact_prompt_sha256 TEXT NOT NULL CHECK (
        length(exact_prompt_sha256) = 64
        AND exact_prompt_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      intent_sha256 TEXT NOT NULL CHECK (
        length(intent_sha256) = 64
        AND intent_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      workflow_package_revision TEXT NOT NULL CHECK (
        length(trim(workflow_package_revision)) > 0
      ),
      source_graph_sha256 TEXT NOT NULL CHECK (
        length(source_graph_sha256) = 64
        AND source_graph_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      model_manifest_sha256 TEXT NOT NULL CHECK (
        length(model_manifest_sha256) = 64
        AND model_manifest_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      operational_status_at_issue TEXT NOT NULL CHECK (
        operational_status_at_issue IN (
          'sovereign', 'unverified', 'quarantined', 'retired'
        )
      ),
      candidate_json TEXT NOT NULL CHECK (
        json_valid(candidate_json) AND json_type(candidate_json) = 'object'
      ),
      issued_at TEXT NOT NULL CHECK (length(trim(issued_at)) > 0)
    );

    CREATE INDEX IF NOT EXISTS idx_character_reference_candidates_character
      ON character_reference_candidates(character_id, target_view, sequence DESC);

    DROP TRIGGER IF EXISTS character_reference_candidates_validate_insert;
    CREATE TRIGGER character_reference_candidates_validate_insert
    BEFORE INSERT ON character_reference_candidates
    WHEN zb_character_managed_reference_candidate_valid(
      NEW.target_view,
      NEW.candidate_json
    ) != 1
      OR substr(NEW.candidate_id, 9, 1) != '-'
      OR substr(NEW.candidate_id, 14, 1) != '-'
      OR substr(NEW.candidate_id, 15, 1) != '4'
      OR substr(NEW.candidate_id, 19, 1) != '-'
      OR substr(NEW.candidate_id, 20, 1) NOT GLOB '[89ab]'
      OR substr(NEW.candidate_id, 24, 1) != '-'
      OR replace(NEW.candidate_id, '-', '') GLOB '*[^0-9a-f]*'
      OR (
        -- 15 keys for a single-input candidate, 16 with supportingArtifacts.
        -- Until registry 13 (2026-09-05) side and back were pinned to 16 and
        -- every other view to 15; Side v6 and Back v7 are single-input, and
        -- their retired two-input versions must stay insertable in a replay.
        -- Which keys those are is the version-aware validator's to decide.
        (SELECT count(*) FROM json_each(NEW.candidate_json)) NOT IN (15, 16)
      )
      OR json_extract(NEW.candidate_json, '$.version') IS NOT NEW.schema_version
      OR json_extract(NEW.candidate_json, '$.id') IS NOT NEW.candidate_id
      OR json_extract(NEW.candidate_json, '$.candidateSha256')
        IS NOT NEW.candidate_sha256
      OR json_extract(NEW.candidate_json, '$.characterId') IS NOT NEW.character_id
      OR json_extract(NEW.candidate_json, '$.targetView') IS NOT NEW.target_view
      OR json_extract(NEW.candidate_json, '$.characterRevision')
        IS NOT NEW.character_revision
      OR json_extract(NEW.candidate_json, '$.sourceSnapshotSha256')
        IS NOT NEW.source_snapshot_sha256
      OR json_extract(NEW.candidate_json, '$.targetSlotSnapshotSha256')
        IS NOT NEW.target_slot_snapshot_sha256
      OR json_extract(NEW.candidate_json, '$.intent.exactPromptSha256')
        IS NOT NEW.exact_prompt_sha256
      OR json_extract(NEW.candidate_json, '$.intentSha256') IS NOT NEW.intent_sha256
      OR json_extract(NEW.candidate_json, '$.package.revisionId')
        IS NOT NEW.workflow_package_revision
      OR json_extract(NEW.candidate_json, '$.package.sourceGraphSha256')
        IS NOT NEW.source_graph_sha256
      OR json_extract(NEW.candidate_json, '$.package.modelManifestSha256')
        IS NOT NEW.model_manifest_sha256
      OR json_extract(NEW.candidate_json, '$.package.operationalStatusAtIssue')
        IS NOT NEW.operational_status_at_issue
      OR json_extract(NEW.candidate_json, '$.issuedAt') IS NOT NEW.issued_at
      OR json_extract(NEW.candidate_json, '$.sourceArtifact.selectedFrom.kind')
        IS NOT 'managed-view'
      OR (
        NEW.target_view = 'headshot'
        AND json_extract(
          NEW.candidate_json,
          '$.sourceArtifact.selectedFrom.view'
        ) IS NOT 'front'
      )
      OR (
        NEW.target_view IN ('3q-left', '3q-right')
        AND json_extract(
          NEW.candidate_json,
          '$.sourceArtifact.selectedFrom.view'
        ) NOT IN ('front', 'headshot')
      )
      OR (
        -- A turn (side, back) may be sourced from the adopted Full Body too
        -- (registry 14, 2026-09-05): the whole figure is the picture to turn.
        -- And the Full Body itself may be re-drawn from the adopted Full Body
        -- (registry 16, 2026-09-06), so a re-draw inherits wardrobe, pose and
        -- feet instead of inventing them from the shoulders down.
        NEW.target_view IN ('side', 'back', 'body')
        AND json_extract(
          NEW.candidate_json,
          '$.sourceArtifact.selectedFrom.view'
        ) NOT IN ('front', 'headshot', 'body')
      )
      OR json_extract(NEW.candidate_json, '$.targetSlot.state') IS NULL
      OR json_extract(NEW.candidate_json, '$.targetSlot.state')
        NOT IN ('empty', 'present')
      OR (
        json_extract(NEW.candidate_json, '$.targetSlot.state') = 'empty'
        AND (SELECT count(*) FROM json_each(
          NEW.candidate_json, '$.targetSlot'
        )) != 1
      )
      OR (
        json_extract(NEW.candidate_json, '$.targetSlot.state') = 'present'
        AND (SELECT count(*) FROM json_each(
          NEW.candidate_json, '$.targetSlot'
        )) != 5
      )
    BEGIN
      SELECT CASE NEW.target_view
        WHEN 'side' THEN
          RAISE(ABORT, 'malformed Character Side candidate evidence')
        WHEN 'headshot' THEN
          RAISE(ABORT, 'malformed Character Headshot candidate evidence')
        WHEN '3q-left' THEN
          RAISE(ABORT, 'malformed Character 3q Left candidate evidence')
        WHEN '3q-right' THEN
          RAISE(ABORT, 'malformed Character 3q Right candidate evidence')
        WHEN 'body' THEN
          RAISE(ABORT, 'malformed Character Full Body candidate evidence')
        WHEN 'back' THEN
          RAISE(ABORT, 'malformed Character Back candidate evidence')
        ELSE
          RAISE(ABORT, 'malformed Managed Character reference candidate evidence')
      END;
    END;

    DROP TRIGGER IF EXISTS character_reference_candidates_reject_update;
    CREATE TRIGGER character_reference_candidates_reject_update
    BEFORE UPDATE ON character_reference_candidates
    BEGIN
      SELECT RAISE(ABORT, 'Character Side candidate evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_candidates_reject_delete;
    CREATE TRIGGER character_reference_candidates_reject_delete
    BEFORE DELETE ON character_reference_candidates
    BEGIN
      SELECT RAISE(ABORT, 'Character Side candidate evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_candidates_reject_replacement;
    CREATE TRIGGER character_reference_candidates_reject_replacement
    BEFORE INSERT ON character_reference_candidates
    WHEN EXISTS (
      SELECT 1 FROM character_reference_candidates AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.candidate_id = NEW.candidate_id
         OR existing.candidate_sha256 = NEW.candidate_sha256
    )
    BEGIN
      SELECT CASE NEW.target_view
        WHEN 'side' THEN
          RAISE(ABORT, 'Character Side candidate replacement rejected')
        WHEN 'headshot' THEN
          RAISE(ABORT, 'Character Headshot candidate replacement rejected')
        WHEN '3q-left' THEN
          RAISE(ABORT, 'Character 3q Left candidate replacement rejected')
        WHEN '3q-right' THEN
          RAISE(ABORT, 'Character 3q Right candidate replacement rejected')
        WHEN 'body' THEN
          RAISE(ABORT, 'Character Full Body candidate replacement rejected')
        WHEN 'back' THEN
          RAISE(ABORT, 'Character Back candidate replacement rejected')
        ELSE
          RAISE(ABORT, 'Managed Character reference candidate replacement rejected')
      END;
    END;

    CREATE TABLE IF NOT EXISTS character_reference_candidate_acceptances (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      acceptance_id TEXT NOT NULL UNIQUE CHECK (
        length(acceptance_id) = 36
        AND acceptance_id = lower(acceptance_id)
      ),
      acceptance_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(acceptance_sha256) = 64
        AND acceptance_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      candidate_id TEXT NOT NULL UNIQUE,
      candidate_sha256 TEXT NOT NULL CHECK (
        length(candidate_sha256) = 64
        AND candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      character_id TEXT NOT NULL CHECK (length(trim(character_id)) > 0),
      target_view TEXT NOT NULL CHECK (
        target_view IN ('side', 'headshot', '3q-left', '3q-right', 'body', 'back')
      ),
      character_revision TEXT NOT NULL CHECK (
        length(trim(character_revision)) > 0
      ),
      source_snapshot_sha256 TEXT NOT NULL CHECK (
        length(source_snapshot_sha256) = 64
        AND source_snapshot_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      target_slot_snapshot_sha256 TEXT NOT NULL CHECK (
        length(target_slot_snapshot_sha256) = 64
        AND target_slot_snapshot_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      exact_prompt_sha256 TEXT NOT NULL CHECK (
        length(exact_prompt_sha256) = 64
        AND exact_prompt_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      intent_sha256 TEXT NOT NULL CHECK (
        length(intent_sha256) = 64
        AND intent_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      acceptance_json TEXT NOT NULL CHECK (
        json_valid(acceptance_json) AND json_type(acceptance_json) = 'object'
      ),
      accepted_at TEXT NOT NULL CHECK (length(trim(accepted_at)) > 0),
      FOREIGN KEY (candidate_id)
        REFERENCES character_reference_candidates(candidate_id)
    );

    CREATE INDEX IF NOT EXISTS idx_character_reference_acceptances_character
      ON character_reference_candidate_acceptances(
        character_id, target_view, sequence DESC
      );

    DROP TRIGGER IF EXISTS character_reference_acceptances_validate_insert;
    CREATE TRIGGER character_reference_acceptances_validate_insert
    BEFORE INSERT ON character_reference_candidate_acceptances
    WHEN zb_character_managed_reference_acceptance_valid(
      NEW.target_view,
      NEW.acceptance_json
    ) != 1
      OR substr(NEW.acceptance_id, 9, 1) != '-'
      OR substr(NEW.acceptance_id, 14, 1) != '-'
      OR substr(NEW.acceptance_id, 15, 1) != '4'
      OR substr(NEW.acceptance_id, 19, 1) != '-'
      OR substr(NEW.acceptance_id, 20, 1) NOT GLOB '[89ab]'
      OR substr(NEW.acceptance_id, 24, 1) != '-'
      OR replace(NEW.acceptance_id, '-', '') GLOB '*[^0-9a-f]*'
      OR (SELECT count(*) FROM json_each(NEW.acceptance_json)) != 14
      OR json_extract(NEW.acceptance_json, '$.version') IS NOT NEW.schema_version
      OR json_extract(NEW.acceptance_json, '$.id') IS NOT NEW.acceptance_id
      OR json_extract(NEW.acceptance_json, '$.acceptanceSha256')
        IS NOT NEW.acceptance_sha256
      OR json_extract(NEW.acceptance_json, '$.kind')
        IS NOT 'producer-input-acceptance'
      OR json_extract(NEW.acceptance_json, '$.candidateId') IS NOT NEW.candidate_id
      OR json_extract(NEW.acceptance_json, '$.candidateSha256')
        IS NOT NEW.candidate_sha256
      OR json_extract(NEW.acceptance_json, '$.characterId') IS NOT NEW.character_id
      OR json_extract(NEW.acceptance_json, '$.targetView') IS NOT NEW.target_view
      OR json_extract(NEW.acceptance_json, '$.characterRevision')
        IS NOT NEW.character_revision
      OR json_extract(NEW.acceptance_json, '$.sourceSnapshotSha256')
        IS NOT NEW.source_snapshot_sha256
      OR json_extract(NEW.acceptance_json, '$.targetSlotSnapshotSha256')
        IS NOT NEW.target_slot_snapshot_sha256
      OR json_extract(NEW.acceptance_json, '$.exactPromptSha256')
        IS NOT NEW.exact_prompt_sha256
      OR json_extract(NEW.acceptance_json, '$.intentSha256') IS NOT NEW.intent_sha256
      OR json_extract(NEW.acceptance_json, '$.acceptedAt') IS NOT NEW.accepted_at
      OR NOT EXISTS (
        SELECT 1 FROM character_reference_candidates AS candidate
        WHERE candidate.candidate_id = NEW.candidate_id
          AND candidate.candidate_sha256 = NEW.candidate_sha256
          AND candidate.character_id = NEW.character_id
          AND candidate.target_view = NEW.target_view
          AND candidate.character_revision = NEW.character_revision
          AND candidate.source_snapshot_sha256 = NEW.source_snapshot_sha256
          AND candidate.target_slot_snapshot_sha256
            = NEW.target_slot_snapshot_sha256
          AND candidate.exact_prompt_sha256 = NEW.exact_prompt_sha256
          AND candidate.intent_sha256 = NEW.intent_sha256
      )
    BEGIN
      SELECT CASE NEW.target_view
        WHEN 'side' THEN
          RAISE(ABORT, 'malformed Character Side producer acceptance evidence')
        WHEN 'headshot' THEN
          RAISE(ABORT, 'malformed Character Headshot producer acceptance evidence')
        WHEN '3q-left' THEN
          RAISE(ABORT, 'malformed Character 3q Left producer acceptance evidence')
        WHEN '3q-right' THEN
          RAISE(ABORT, 'malformed Character 3q Right producer acceptance evidence')
        WHEN 'body' THEN
          RAISE(ABORT, 'malformed Character Full Body producer acceptance evidence')
        WHEN 'back' THEN
          RAISE(ABORT, 'malformed Character Back producer acceptance evidence')
        ELSE
          RAISE(ABORT, 'malformed Managed Character reference producer acceptance evidence')
      END;
    END;

    DROP TRIGGER IF EXISTS character_reference_acceptances_reject_update;
    CREATE TRIGGER character_reference_acceptances_reject_update
    BEFORE UPDATE ON character_reference_candidate_acceptances
    BEGIN
      SELECT RAISE(ABORT, 'Character Side producer acceptance is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_acceptances_reject_delete;
    CREATE TRIGGER character_reference_acceptances_reject_delete
    BEFORE DELETE ON character_reference_candidate_acceptances
    BEGIN
      SELECT RAISE(ABORT, 'Character Side producer acceptance is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_acceptances_reject_replacement;
    CREATE TRIGGER character_reference_acceptances_reject_replacement
    BEFORE INSERT ON character_reference_candidate_acceptances
    WHEN EXISTS (
      SELECT 1 FROM character_reference_candidate_acceptances AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.acceptance_id = NEW.acceptance_id
         OR existing.acceptance_sha256 = NEW.acceptance_sha256
         OR existing.candidate_id = NEW.candidate_id
    )
    BEGIN
      SELECT CASE NEW.target_view
        WHEN 'side' THEN
          RAISE(ABORT, 'Character Side producer acceptance replacement rejected')
        WHEN 'headshot' THEN
          RAISE(ABORT, 'Character Headshot producer acceptance replacement rejected')
        WHEN '3q-left' THEN
          RAISE(ABORT, 'Character 3q Left producer acceptance replacement rejected')
        WHEN '3q-right' THEN
          RAISE(ABORT, 'Character 3q Right producer acceptance replacement rejected')
        WHEN 'body' THEN
          RAISE(ABORT, 'Character Full Body producer acceptance replacement rejected')
        WHEN 'back' THEN
          RAISE(ABORT, 'Character Back producer acceptance replacement rejected')
        ELSE
          RAISE(ABORT, 'Managed Character reference producer acceptance replacement rejected')
      END;
    END;

    -- A successful Managed Reference Run settles only an immutable output
    -- candidate. It does not mutate managed Character inventory; a later,
    -- explicit Human Verdict/adoption slice owns that separate transition.
    CREATE TABLE IF NOT EXISTS character_reference_output_candidates (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      run_id TEXT NOT NULL UNIQUE,
      output_candidate_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(output_candidate_sha256) = 64
        AND output_candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      character_id TEXT NOT NULL CHECK (length(trim(character_id)) > 0),
      target_view TEXT NOT NULL CHECK (
        target_view IN ('side', 'headshot', '3q-left', '3q-right', 'body', 'back')
      ),
      candidate_id TEXT NOT NULL,
      candidate_sha256 TEXT NOT NULL CHECK (
        length(candidate_sha256) = 64
        AND candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      acceptance_id TEXT NOT NULL,
      acceptance_sha256 TEXT NOT NULL CHECK (
        length(acceptance_sha256) = 64
        AND acceptance_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      output_receipt_event_id TEXT NOT NULL UNIQUE CHECK (
        length(output_receipt_event_id) = 64
        AND output_receipt_event_id NOT GLOB '*[^0-9a-f]*'
      ),
      artifact_sha256 TEXT NOT NULL CHECK (
        length(artifact_sha256) = 64
        AND artifact_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      output_ref_json TEXT NOT NULL CHECK (
        json_valid(output_ref_json) AND json_type(output_ref_json) = 'object'
      ),
      output_candidate_json TEXT NOT NULL CHECK (
        json_valid(output_candidate_json)
        AND json_type(output_candidate_json) = 'object'
      ),
      settled_at TEXT NOT NULL CHECK (length(trim(settled_at)) > 0),
      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id),
      FOREIGN KEY (candidate_id)
        REFERENCES character_reference_candidates(candidate_id),
      FOREIGN KEY (acceptance_id)
        REFERENCES character_reference_candidate_acceptances(acceptance_id)
    );

    CREATE INDEX IF NOT EXISTS idx_character_reference_output_candidates_character
      ON character_reference_output_candidates(
        character_id, target_view, sequence DESC
      );

    DROP TRIGGER IF EXISTS character_reference_output_candidates_validate_insert;
    CREATE TRIGGER character_reference_output_candidates_validate_insert
    BEFORE INSERT ON character_reference_output_candidates
    WHEN zb_character_managed_reference_output_candidate_valid(
      NEW.target_view,
      NEW.output_candidate_json
    ) != 1
      OR (SELECT count(*) FROM json_each(NEW.output_candidate_json)) != 12
      OR json_extract(NEW.output_candidate_json, '$.version') IS NOT NEW.schema_version
      OR json_extract(NEW.output_candidate_json, '$.runId') IS NOT NEW.run_id
      OR json_extract(NEW.output_candidate_json, '$.outputCandidateSha256')
        IS NOT NEW.output_candidate_sha256
      OR json_extract(NEW.output_candidate_json, '$.characterId')
        IS NOT NEW.character_id
      OR json_extract(NEW.output_candidate_json, '$.targetView')
        IS NOT NEW.target_view
      OR json_extract(NEW.output_candidate_json, '$.candidateId')
        IS NOT NEW.candidate_id
      OR json_extract(NEW.output_candidate_json, '$.candidateSha256')
        IS NOT NEW.candidate_sha256
      OR json_extract(NEW.output_candidate_json, '$.acceptanceId')
        IS NOT NEW.acceptance_id
      OR json_extract(NEW.output_candidate_json, '$.acceptanceSha256')
        IS NOT NEW.acceptance_sha256
      OR json_extract(NEW.output_candidate_json, '$.outputReceiptEventId')
        IS NOT NEW.output_receipt_event_id
      OR json_extract(NEW.output_candidate_json, '$.artifact.sha256')
        IS NOT NEW.artifact_sha256
      OR json_extract(NEW.output_candidate_json, '$.artifact.byteLength')
        IS NOT NEW.byte_length
      OR json_extract(NEW.output_candidate_json, '$.artifact.ref')
        IS NOT NEW.output_ref_json
      OR json_extract(NEW.output_candidate_json, '$.settledAt') IS NOT NEW.settled_at
      OR NOT EXISTS (
        SELECT 1
        FROM character_reference_candidates AS candidate
        JOIN character_reference_candidate_acceptances AS acceptance
          ON acceptance.candidate_id = candidate.candidate_id
        WHERE candidate.candidate_id = NEW.candidate_id
          AND candidate.candidate_sha256 = NEW.candidate_sha256
          AND candidate.character_id = NEW.character_id
          AND candidate.target_view = NEW.target_view
          AND acceptance.acceptance_id = NEW.acceptance_id
          AND acceptance.acceptance_sha256 = NEW.acceptance_sha256
          AND acceptance.candidate_sha256 = NEW.candidate_sha256
      )
      OR NOT EXISTS (
        SELECT 1 FROM cockpit_jobs AS run
        WHERE run.id = NEW.run_id
          AND run.kind = 'workflow-package'
          AND (
            (NEW.target_view = 'side'
              AND run.resource_type = 'character-side-profile')
            OR (NEW.target_view = 'headshot'
              AND run.resource_type = 'character-headshot')
            OR (NEW.target_view = '3q-left'
              AND run.resource_type = 'character-three-quarter-left')
            OR (NEW.target_view = '3q-right'
              AND run.resource_type = 'character-three-quarter-right')
            OR (NEW.target_view = 'body'
              AND run.resource_type = 'character-full-body')
            OR (NEW.target_view = 'back'
              AND run.resource_type = 'character-back')
          )
          AND run.resource_id = NEW.character_id
          AND run.project_id = '__library__'
          AND run.shot_id IS NULL
          AND run.stage IS NULL
          AND run.status IN ('claimed', 'running')
          AND json_extract(run.payload_json, '$.resource.sourceSnapshot.candidate.id')
            = NEW.candidate_id
          AND json_extract(
            run.payload_json,
            '$.resource.sourceSnapshot.candidate.candidateSha256'
          ) = NEW.candidate_sha256
          AND json_extract(run.payload_json, '$.resource.sourceSnapshot.acceptance.id')
            = NEW.acceptance_id
          AND json_extract(
            run.payload_json,
            '$.resource.sourceSnapshot.acceptance.acceptanceSha256'
          ) = NEW.acceptance_sha256
      )
      OR NOT EXISTS (
        SELECT 1 FROM generation_receipt_events AS receipt
        WHERE receipt.event_id = NEW.output_receipt_event_id
          AND receipt.run_id = NEW.run_id
          AND receipt.link = 'output-artifact'
          AND receipt.state = 'present'
          AND json_extract(receipt.payload_json, '$.contractVersion') = 2
          AND json_extract(receipt.payload_json, '$.role') = 'generated-image'
          AND json_extract(receipt.payload_json, '$.ordinal') = 0
          AND json_extract(receipt.payload_json, '$.mediaKind') = 'image'
          AND json_extract(receipt.payload_json, '$.sha256') = NEW.artifact_sha256
          AND json_extract(receipt.payload_json, '$.byteLength') = NEW.byte_length
          AND json_extract(receipt.payload_json, '$.locator') = NEW.output_ref_json
      )
    BEGIN
      SELECT CASE NEW.target_view
        WHEN 'side' THEN
          RAISE(ABORT, 'malformed or unreceipted Character Side output candidate')
        WHEN 'headshot' THEN
          RAISE(ABORT, 'malformed or unreceipted Character Headshot output candidate')
        WHEN '3q-left' THEN
          RAISE(ABORT, 'malformed or unreceipted Character 3q Left output candidate')
        WHEN '3q-right' THEN
          RAISE(ABORT, 'malformed or unreceipted Character 3q Right output candidate')
        WHEN 'body' THEN
          RAISE(ABORT, 'malformed or unreceipted Character Full Body output candidate')
        WHEN 'back' THEN
          RAISE(ABORT, 'malformed or unreceipted Character Back output candidate')
        ELSE
          RAISE(ABORT, 'malformed or unreceipted Managed Character reference output candidate')
      END;
    END;

    DROP TRIGGER IF EXISTS character_reference_output_candidates_reject_update;
    CREATE TRIGGER character_reference_output_candidates_reject_update
    BEFORE UPDATE ON character_reference_output_candidates
    BEGIN
      SELECT RAISE(ABORT, 'Character Side output candidate evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_output_candidates_reject_delete;
    CREATE TRIGGER character_reference_output_candidates_reject_delete
    BEFORE DELETE ON character_reference_output_candidates
    BEGIN
      SELECT RAISE(ABORT, 'Character Side output candidate evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_output_candidates_reject_replacement;
    CREATE TRIGGER character_reference_output_candidates_reject_replacement
    BEFORE INSERT ON character_reference_output_candidates
    WHEN EXISTS (
      SELECT 1 FROM character_reference_output_candidates AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.run_id = NEW.run_id
         OR existing.output_candidate_sha256 = NEW.output_candidate_sha256
         OR existing.output_receipt_event_id = NEW.output_receipt_event_id
    )
    BEGIN
      SELECT CASE NEW.target_view
        WHEN 'side' THEN
          RAISE(ABORT, 'Character Side output candidate replacement rejected')
        WHEN 'headshot' THEN
          RAISE(ABORT, 'Character Headshot output candidate replacement rejected')
        WHEN '3q-left' THEN
          RAISE(ABORT, 'Character 3q Left output candidate replacement rejected')
        WHEN '3q-right' THEN
          RAISE(ABORT, 'Character 3q Right output candidate replacement rejected')
        WHEN 'body' THEN
          RAISE(ABORT, 'Character Full Body output candidate replacement rejected')
        WHEN 'back' THEN
          RAISE(ABORT, 'Character Back output candidate replacement rejected')
        ELSE
          RAISE(ABORT, 'Managed Character reference output candidate replacement rejected')
      END;
    END;

    -- Final managed-reference adoption is a separate, explicit human action. This
    -- append-only row binds the exact accepted candidate, succeeded Run,
    -- receipt-bound output, approved Human Verdict, and Character archive
    -- transition. Character JSON may be written immediately before this row;
    -- its adoption provenance makes that narrow crash window replayable.
    CREATE TABLE IF NOT EXISTS character_reference_reviewed_adoptions (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      adoption_id TEXT NOT NULL UNIQUE,
      adoption_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(adoption_sha256) = 64
        AND adoption_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      character_id TEXT NOT NULL CHECK (length(trim(character_id)) > 0),
      target_view TEXT NOT NULL CHECK (
        target_view IN ('side', 'headshot', '3q-left', '3q-right', 'body', 'back')
      ),
      character_revision TEXT NOT NULL CHECK (length(trim(character_revision)) > 0),
      source_snapshot_sha256 TEXT NOT NULL CHECK (
        length(source_snapshot_sha256) = 64
        AND source_snapshot_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      prior_target_slot_snapshot_sha256 TEXT NOT NULL CHECK (
        length(prior_target_slot_snapshot_sha256) = 64
        AND prior_target_slot_snapshot_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      candidate_id TEXT NOT NULL UNIQUE,
      candidate_sha256 TEXT NOT NULL CHECK (
        length(candidate_sha256) = 64
        AND candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      acceptance_id TEXT NOT NULL UNIQUE,
      acceptance_sha256 TEXT NOT NULL CHECK (
        length(acceptance_sha256) = 64
        AND acceptance_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      run_id TEXT NOT NULL UNIQUE,
      output_candidate_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(output_candidate_sha256) = 64
        AND output_candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      output_receipt_event_id TEXT NOT NULL UNIQUE CHECK (
        length(output_receipt_event_id) = 64
        AND output_receipt_event_id NOT GLOB '*[^0-9a-f]*'
      ),
      artifact_sha256 TEXT NOT NULL CHECK (
        length(artifact_sha256) = 64
        AND artifact_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      output_ref_json TEXT NOT NULL CHECK (
        json_valid(output_ref_json) AND json_type(output_ref_json) = 'object'
      ),
      human_review_event_id TEXT NOT NULL UNIQUE CHECK (
        length(human_review_event_id) = 64
        AND human_review_event_id NOT GLOB '*[^0-9a-f]*'
      ),
      human_review_payload_sha256 TEXT NOT NULL CHECK (
        length(human_review_payload_sha256) = 64
        AND human_review_payload_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      archive_version_id TEXT,
      adopter_id TEXT NOT NULL CHECK (length(trim(adopter_id)) > 0),
      adoption_json TEXT NOT NULL CHECK (
        json_valid(adoption_json) AND json_type(adoption_json) = 'object'
      ),
      adopted_at TEXT NOT NULL CHECK (length(trim(adopted_at)) > 0),
      FOREIGN KEY (candidate_id)
        REFERENCES character_reference_candidates(candidate_id),
      FOREIGN KEY (acceptance_id)
        REFERENCES character_reference_candidate_acceptances(acceptance_id),
      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id),
      FOREIGN KEY (output_candidate_sha256)
        REFERENCES character_reference_output_candidates(output_candidate_sha256),
      FOREIGN KEY (output_receipt_event_id)
        REFERENCES generation_receipt_events(event_id),
      FOREIGN KEY (human_review_event_id)
        REFERENCES generation_receipt_events(event_id)
    );

    CREATE INDEX IF NOT EXISTS idx_character_reference_reviewed_adoptions_character
      ON character_reference_reviewed_adoptions(
        character_id, target_view, sequence DESC
      );

    DROP TRIGGER IF EXISTS character_reference_reviewed_adoptions_validate_insert;
    CREATE TRIGGER character_reference_reviewed_adoptions_validate_insert
    BEFORE INSERT ON character_reference_reviewed_adoptions
    WHEN zb_character_managed_reference_adoption_valid(
      NEW.target_view,
      NEW.adoption_json
    ) != 1
      OR (SELECT count(*) FROM json_each(NEW.adoption_json)) != 21
      OR json_extract(NEW.adoption_json, '$.version') IS NOT NEW.schema_version
      OR json_extract(NEW.adoption_json, '$.id') IS NOT NEW.adoption_id
      OR json_extract(NEW.adoption_json, '$.adoptionSha256')
        IS NOT NEW.adoption_sha256
      OR json_extract(NEW.adoption_json, '$.characterId') IS NOT NEW.character_id
      OR json_extract(NEW.adoption_json, '$.targetView') IS NOT NEW.target_view
      OR json_extract(NEW.adoption_json, '$.characterRevision')
        IS NOT NEW.character_revision
      OR json_extract(NEW.adoption_json, '$.sourceSnapshotSha256')
        IS NOT NEW.source_snapshot_sha256
      OR json_extract(NEW.adoption_json, '$.priorTargetSlotSnapshotSha256')
        IS NOT NEW.prior_target_slot_snapshot_sha256
      OR json_extract(NEW.adoption_json, '$.candidateId') IS NOT NEW.candidate_id
      OR json_extract(NEW.adoption_json, '$.candidateSha256')
        IS NOT NEW.candidate_sha256
      OR json_extract(NEW.adoption_json, '$.acceptanceId') IS NOT NEW.acceptance_id
      OR json_extract(NEW.adoption_json, '$.acceptanceSha256')
        IS NOT NEW.acceptance_sha256
      OR json_extract(NEW.adoption_json, '$.runId') IS NOT NEW.run_id
      OR json_extract(NEW.adoption_json, '$.outputCandidateSha256')
        IS NOT NEW.output_candidate_sha256
      OR json_extract(NEW.adoption_json, '$.outputReceiptEventId')
        IS NOT NEW.output_receipt_event_id
      OR json_extract(NEW.adoption_json, '$.output.sha256')
        IS NOT NEW.artifact_sha256
      OR json_extract(NEW.adoption_json, '$.output.byteLength')
        IS NOT NEW.byte_length
      OR json_extract(NEW.adoption_json, '$.output.ref') IS NOT NEW.output_ref_json
      OR json_extract(NEW.adoption_json, '$.humanReviewEventId')
        IS NOT NEW.human_review_event_id
      OR json_extract(NEW.adoption_json, '$.humanReviewPayloadSha256')
        IS NOT NEW.human_review_payload_sha256
      OR json_extract(NEW.adoption_json, '$.archiveVersionId')
        IS NOT NEW.archive_version_id
      OR json_extract(NEW.adoption_json, '$.adopterId') IS NOT NEW.adopter_id
      OR json_extract(NEW.adoption_json, '$.adoptedAt') IS NOT NEW.adopted_at
      OR NOT EXISTS (
        SELECT 1
        FROM character_reference_candidates AS candidate
        JOIN character_reference_candidate_acceptances AS acceptance
          ON acceptance.candidate_id = candidate.candidate_id
        JOIN character_reference_output_candidates AS output
          ON output.candidate_id = candidate.candidate_id
         AND output.acceptance_id = acceptance.acceptance_id
        WHERE candidate.candidate_id = NEW.candidate_id
          AND candidate.candidate_sha256 = NEW.candidate_sha256
          AND candidate.character_id = NEW.character_id
          AND candidate.target_view = NEW.target_view
          AND candidate.character_revision = NEW.character_revision
          AND candidate.source_snapshot_sha256 = NEW.source_snapshot_sha256
          AND candidate.target_slot_snapshot_sha256
            = NEW.prior_target_slot_snapshot_sha256
          AND (
            (
              json_extract(candidate.candidate_json, '$.targetSlot.state') = 'empty'
              AND NEW.archive_version_id IS NULL
            )
            OR (
              json_extract(candidate.candidate_json, '$.targetSlot.state') = 'present'
              AND typeof(NEW.archive_version_id) = 'text'
              AND length(trim(NEW.archive_version_id)) > 0
            )
          )
          AND acceptance.acceptance_id = NEW.acceptance_id
          AND acceptance.acceptance_sha256 = NEW.acceptance_sha256
          AND output.run_id = NEW.run_id
          AND output.output_candidate_sha256 = NEW.output_candidate_sha256
          AND output.output_receipt_event_id = NEW.output_receipt_event_id
          AND output.artifact_sha256 = NEW.artifact_sha256
          AND output.byte_length = NEW.byte_length
          AND output.output_ref_json = NEW.output_ref_json
      )
      OR NOT EXISTS (
        SELECT 1 FROM cockpit_jobs AS run
        WHERE run.id = NEW.run_id
          AND run.kind = 'workflow-package'
          AND run.resource_type = CASE NEW.target_view
            WHEN 'side' THEN 'character-side-profile'
            WHEN 'headshot' THEN 'character-headshot'
            WHEN '3q-left' THEN 'character-three-quarter-left'
            WHEN '3q-right' THEN 'character-three-quarter-right'
            WHEN 'body' THEN 'character-full-body'
            WHEN 'back' THEN 'character-back'
          END
          AND run.resource_id = NEW.character_id
          AND run.project_id = '__library__'
          AND run.shot_id IS NULL
          AND run.stage IS NULL
          AND run.status = 'succeeded'
      )
      OR NOT EXISTS (
        SELECT 1 FROM generation_receipt_events AS review
        WHERE review.event_id = NEW.human_review_event_id
          AND review.run_id = NEW.run_id
          AND review.link = 'human-verdict'
          AND review.state = 'present'
          AND review.payload_sha256 = NEW.human_review_payload_sha256
          AND json_extract(review.payload_json, '$.contractVersion') = 1
          AND json_extract(review.payload_json, '$.contract')
            = CASE NEW.target_view
              WHEN 'side' THEN 'character-side-profile-human-review'
              WHEN 'headshot' THEN 'character-headshot-human-review'
              WHEN '3q-left' THEN 'character-three-quarter-left-human-review'
              WHEN '3q-right' THEN 'character-three-quarter-right-human-review'
              WHEN 'body' THEN 'character-full-body-human-review'
              WHEN 'back' THEN 'character-back-human-review'
            END
          AND json_extract(review.payload_json, '$.reviewVersion') = 1
          AND json_extract(review.payload_json, '$.artifactSha256')
            = NEW.artifact_sha256
          AND json_extract(review.payload_json, '$.verdict') = 'pass'
          AND json_extract(review.payload_json, '$.disposition') = 'approved'
          AND (
            (json_extract(review.payload_json, '$.actor') = 'human'
              AND json_extract(review.payload_json, '$.humanAttestation') = 1)
            OR (json_extract(review.payload_json, '$.actor') = 'agent'
              AND json_extract(review.payload_json, '$.humanAttestation') = 0)
          )
          AND json_extract(review.payload_json, '$.binding.characterId')
            = NEW.character_id
          AND json_extract(review.payload_json, '$.binding.targetView')
            = NEW.target_view
          AND json_extract(review.payload_json, '$.binding.candidateId')
            = NEW.candidate_id
          AND json_extract(review.payload_json, '$.binding.candidateSha256')
            = NEW.candidate_sha256
          AND json_extract(review.payload_json, '$.binding.acceptanceId')
            = NEW.acceptance_id
          AND json_extract(review.payload_json, '$.binding.acceptanceSha256')
            = NEW.acceptance_sha256
          AND json_extract(review.payload_json, '$.binding.runId') = NEW.run_id
          AND json_extract(review.payload_json, '$.binding.outputCandidateSha256')
            = NEW.output_candidate_sha256
          AND json_extract(review.payload_json, '$.outputReceipt.eventId')
            = NEW.output_receipt_event_id
          AND json_extract(review.payload_json, '$.outputReceipt.sha256')
            = NEW.artifact_sha256
          AND json_extract(review.payload_json, '$.outputReceipt.byteLength')
            = NEW.byte_length
          AND json_extract(review.payload_json, '$.authority.automatedVerdictAllowed')
            = CASE json_extract(review.payload_json, '$.actor') WHEN 'human' THEN 0 WHEN 'agent' THEN 1 END
          AND json_extract(review.payload_json, '$.authority.characterMutationWritten') = 0
          AND json_extract(review.payload_json, '$.authority.adoptionWritten') = 0
          AND json_extract(review.payload_json, '$.claimBoundary.reviewScope')
            = 'output-eligibility-only'
          AND json_extract(review.payload_json, '$.claimBoundary.adoptionRequired') = 1
      )
    BEGIN
      SELECT RAISE(ABORT, 'malformed or unapproved managed Character reference adoption');
    END;

    DROP TRIGGER IF EXISTS character_reference_reviewed_adoptions_reject_update;
    CREATE TRIGGER character_reference_reviewed_adoptions_reject_update
    BEFORE UPDATE ON character_reference_reviewed_adoptions
    BEGIN
      SELECT RAISE(ABORT, 'Managed Character reference adoption evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_reviewed_adoptions_reject_delete;
    CREATE TRIGGER character_reference_reviewed_adoptions_reject_delete
    BEFORE DELETE ON character_reference_reviewed_adoptions
    BEGIN
      SELECT RAISE(ABORT, 'Managed Character reference adoption evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS character_reference_reviewed_adoptions_reject_replacement;
    CREATE TRIGGER character_reference_reviewed_adoptions_reject_replacement
    BEFORE INSERT ON character_reference_reviewed_adoptions
    WHEN EXISTS (
      SELECT 1 FROM character_reference_reviewed_adoptions AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.adoption_id = NEW.adoption_id
         OR existing.adoption_sha256 = NEW.adoption_sha256
         OR existing.candidate_id = NEW.candidate_id
         OR existing.acceptance_id = NEW.acceptance_id
         OR existing.run_id = NEW.run_id
         OR existing.output_candidate_sha256 = NEW.output_candidate_sha256
         OR existing.output_receipt_event_id = NEW.output_receipt_event_id
         OR existing.human_review_event_id = NEW.human_review_event_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'Managed Character reference adoption replacement rejected');
    END;

    -- A conditioned project-keyframe Run settles as a non-destructive output
    -- Candidate. Only this append-only, human-attested authorization may
    -- accompany the later Shot mutation. The row binds the exact source,
    -- succeeded Run, receipt output, passing Human Verdict, and local output
    -- locator; it can never be updated, deleted, or replaced.
    CREATE TABLE IF NOT EXISTS project_keyframe_reviewed_adoptions (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL CHECK (schema_version = 1),
      record_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(record_sha256) = 64
        AND record_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      command_id TEXT NOT NULL UNIQUE CHECK (length(trim(command_id)) > 0),
      command_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(command_sha256) = 64
        AND command_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      project_id TEXT NOT NULL CHECK (length(trim(project_id)) > 0),
      shot_id TEXT NOT NULL CHECK (length(trim(shot_id)) > 0),
      run_id TEXT NOT NULL UNIQUE,
      source_sha256 TEXT NOT NULL CHECK (
        length(source_sha256) = 64
        AND source_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      output_candidate_sha256 TEXT NOT NULL UNIQUE CHECK (
        length(output_candidate_sha256) = 64
        AND output_candidate_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      output_receipt_event_id TEXT NOT NULL UNIQUE CHECK (
        length(output_receipt_event_id) = 64
        AND output_receipt_event_id NOT GLOB '*[^0-9a-f]*'
      ),
      artifact_sha256 TEXT NOT NULL CHECK (
        length(artifact_sha256) = 64
        AND artifact_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      output_ref_json TEXT NOT NULL CHECK (
        json_valid(output_ref_json) AND json_type(output_ref_json) = 'object'
      ),
      human_review_event_id TEXT NOT NULL UNIQUE CHECK (
        length(human_review_event_id) = 64
        AND human_review_event_id NOT GLOB '*[^0-9a-f]*'
      ),
      human_review_payload_sha256 TEXT NOT NULL CHECK (
        length(human_review_payload_sha256) = 64
        AND human_review_payload_sha256 NOT GLOB '*[^0-9a-f]*'
      ),
      adopter_id TEXT NOT NULL CHECK (length(trim(adopter_id)) > 0),
      adoption_json TEXT NOT NULL CHECK (
        json_valid(adoption_json) AND json_type(adoption_json) = 'object'
      ),
      adopted_at TEXT NOT NULL CHECK (length(trim(adopted_at)) > 0),
      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id),
      FOREIGN KEY (output_receipt_event_id)
        REFERENCES generation_receipt_events(event_id),
      FOREIGN KEY (human_review_event_id)
        REFERENCES generation_receipt_events(event_id)
    );

    CREATE INDEX IF NOT EXISTS idx_project_keyframe_reviewed_adoptions_scope
      ON project_keyframe_reviewed_adoptions(
        project_id, shot_id, sequence DESC
      );

    DROP TRIGGER IF EXISTS project_keyframe_reviewed_adoptions_validate_insert;
    CREATE TRIGGER project_keyframe_reviewed_adoptions_validate_insert
    BEFORE INSERT ON project_keyframe_reviewed_adoptions
    WHEN zb_project_keyframe_adoption_valid(NEW.adoption_json) != 1
      OR (SELECT count(*) FROM json_each(NEW.adoption_json)) != 5
      OR json_extract(NEW.adoption_json, '$.version') IS NOT NEW.schema_version
      OR json_extract(NEW.adoption_json, '$.recordSha256')
        IS NOT NEW.record_sha256
      OR json_extract(NEW.adoption_json, '$.command.commandId')
        IS NOT NEW.command_id
      OR json_extract(NEW.adoption_json, '$.command.commandSha256')
        IS NOT NEW.command_sha256
      OR json_extract(NEW.adoption_json, '$.command.projectId')
        IS NOT NEW.project_id
      OR json_extract(NEW.adoption_json, '$.command.shotId')
        IS NOT NEW.shot_id
      OR json_extract(NEW.adoption_json, '$.command.runId')
        IS NOT NEW.run_id
      OR json_extract(NEW.adoption_json, '$.command.sourceSha256')
        IS NOT NEW.source_sha256
      OR json_extract(NEW.adoption_json, '$.command.outputCandidateSha256')
        IS NOT NEW.output_candidate_sha256
      OR json_extract(NEW.adoption_json, '$.command.outputReceiptEventId')
        IS NOT NEW.output_receipt_event_id
      OR json_extract(NEW.adoption_json, '$.command.outputSha256')
        IS NOT NEW.artifact_sha256
      OR json_extract(NEW.adoption_json, '$.command.outputByteLength')
        IS NOT NEW.byte_length
      OR json_extract(NEW.adoption_json, '$.command.humanReviewEventId')
        IS NOT NEW.human_review_event_id
      OR json_extract(NEW.adoption_json, '$.command.humanReviewPayloadSha256')
        IS NOT NEW.human_review_payload_sha256
      OR json_extract(NEW.adoption_json, '$.command.humanAdoptionAttestation') != 1
      OR json_extract(NEW.adoption_json, '$.command.adopterId')
        IS NOT NEW.adopter_id
      OR json_extract(NEW.adoption_json, '$.output.sha256')
        IS NOT NEW.artifact_sha256
      OR json_extract(NEW.adoption_json, '$.output.byteLength')
        IS NOT NEW.byte_length
      OR json_extract(NEW.adoption_json, '$.output.ref')
        IS NOT NEW.output_ref_json
      OR json_extract(NEW.adoption_json, '$.adoptedAt') IS NOT NEW.adopted_at
      OR NOT EXISTS (
        SELECT 1 FROM cockpit_jobs AS run
        WHERE run.id = NEW.run_id
          AND run.kind = 'workflow-package'
          AND run.resource_type = 'project-keyframe'
          AND run.resource_id = NEW.shot_id
          AND run.project_id = NEW.project_id
          AND run.shot_id = NEW.shot_id
          AND run.stage = 'keyframe'
          AND run.status = 'succeeded'
          AND json_extract(run.payload_json, '$.recipe.id')
            = 'project-keyframe-character-qwen'
          AND (
            (json_extract(run.payload_json, '$.recipe.version') = '1'
              AND json_extract(run.payload_json, '$.resource.sourceSnapshot.version') IN (1, 2))
            OR (json_extract(run.payload_json, '$.recipe.version') = '2'
              AND json_extract(run.payload_json, '$.resource.sourceSnapshot.version') = 3
              AND json_extract(run.payload_json, '$.resource.sourceSnapshot.referenceView') = 'body')
          )
          AND json_extract(run.payload_json, '$.resource.sourceSha256')
            = NEW.source_sha256
      )
      OR NOT EXISTS (
        SELECT 1 FROM generation_receipt_events AS output
        WHERE output.event_id = NEW.output_receipt_event_id
          AND output.run_id = NEW.run_id
          AND output.link = 'output-artifact'
          AND output.state = 'present'
          AND json_extract(output.payload_json, '$.contractVersion') = 2
          AND json_extract(output.payload_json, '$.role') = 'generated-image'
          AND json_extract(output.payload_json, '$.ordinal') = 0
          AND json_extract(output.payload_json, '$.mediaKind') = 'image'
          AND json_extract(output.payload_json, '$.sha256') = NEW.artifact_sha256
          AND json_extract(output.payload_json, '$.byteLength') = NEW.byte_length
          AND json_extract(output.payload_json, '$.locator') = NEW.output_ref_json
      )
      OR NOT EXISTS (
        SELECT 1 FROM generation_receipt_events AS review
        WHERE review.event_id = NEW.human_review_event_id
          AND review.run_id = NEW.run_id
          AND review.link = 'human-verdict'
          AND review.state = 'present'
          AND review.payload_sha256 = NEW.human_review_payload_sha256
          AND json_extract(review.payload_json, '$.contract')
            = 'project-keyframe-conditioned-human-review'
          AND json_extract(review.payload_json, '$.reviewVersion') = 1
          AND json_extract(review.payload_json, '$.artifactSha256')
            = NEW.artifact_sha256
          AND json_extract(review.payload_json, '$.verdict') = 'pass'
          AND json_extract(review.payload_json, '$.disposition') = 'approved'
          AND json_extract(review.payload_json, '$.actor') = 'human'
          AND json_extract(review.payload_json, '$.humanAttestation') = 1
          AND json_extract(review.payload_json, '$.binding.projectId')
            = NEW.project_id
          AND json_extract(review.payload_json, '$.binding.shotId')
            = NEW.shot_id
          AND json_extract(review.payload_json, '$.binding.runId')
            = NEW.run_id
          AND json_extract(review.payload_json, '$.binding.sourceSha256')
            = NEW.source_sha256
          AND json_extract(review.payload_json, '$.binding.outputCandidateSha256')
            = NEW.output_candidate_sha256
          AND json_extract(review.payload_json, '$.outputReceipt.eventId')
            = NEW.output_receipt_event_id
          AND json_extract(review.payload_json, '$.outputReceipt.sha256')
            = NEW.artifact_sha256
          AND json_extract(review.payload_json, '$.outputReceipt.byteLength')
            = NEW.byte_length
          AND json_extract(review.payload_json, '$.authority.automatedVerdictAllowed') = 0
          AND json_extract(review.payload_json, '$.authority.shotMutationWritten') = 0
          AND json_extract(review.payload_json, '$.authority.adoptionWritten') = 0
          AND json_extract(review.payload_json, '$.claimBoundary.reviewScope')
            = 'output-eligibility-only'
          AND json_extract(review.payload_json, '$.claimBoundary.adoptionRequired') = 1
      )
    BEGIN
      SELECT RAISE(ABORT, 'malformed or unapproved conditioned project-keyframe adoption');
    END;

    DROP TRIGGER IF EXISTS project_keyframe_reviewed_adoptions_reject_update;
    CREATE TRIGGER project_keyframe_reviewed_adoptions_reject_update
    BEFORE UPDATE ON project_keyframe_reviewed_adoptions
    BEGIN
      SELECT RAISE(ABORT, 'conditioned project-keyframe adoption evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS project_keyframe_reviewed_adoptions_reject_delete;
    CREATE TRIGGER project_keyframe_reviewed_adoptions_reject_delete
    BEFORE DELETE ON project_keyframe_reviewed_adoptions
    BEGIN
      SELECT RAISE(ABORT, 'conditioned project-keyframe adoption evidence is immutable');
    END;

    DROP TRIGGER IF EXISTS project_keyframe_reviewed_adoptions_reject_replacement;
    CREATE TRIGGER project_keyframe_reviewed_adoptions_reject_replacement
    BEFORE INSERT ON project_keyframe_reviewed_adoptions
    WHEN EXISTS (
      SELECT 1 FROM project_keyframe_reviewed_adoptions AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.record_sha256 = NEW.record_sha256
         OR existing.command_id = NEW.command_id
         OR existing.command_sha256 = NEW.command_sha256
         OR existing.run_id = NEW.run_id
         OR existing.output_candidate_sha256 = NEW.output_candidate_sha256
         OR existing.output_receipt_event_id = NEW.output_receipt_event_id
         OR existing.human_review_event_id = NEW.human_review_event_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'conditioned project-keyframe adoption replacement rejected');
    END;

    -- The four camera_qualification_* tables left the schema on 2026-08-21.
    --
    -- Their writer, reader, routes and pages went in 0dec826 with the 2.3 purge,
    -- leaving this block (four tables, one index and twelve append-only triggers,
    -- 184 lines) with zero references anywhere else in the tree. It was still
    -- being created on every boot, and because reset-recovery-baseline.mjs never
    -- listed the tables, its assertKnownDatabaseShape threw on every database
    -- this build creates.
    --
    -- An older database keeps its tables and its rows: nothing here drops
    -- anything. The reset script now names all four so a reset preserves them,
    -- the same treatment signal_live_takes gets below.
    --
    -- NOTE the comment style: this string is a template literal, so a backtick
    -- anywhere in it ends the string. That has cost this file two rounds of
    -- parse errors; keep SQL comments backtick-free.

    CREATE TRIGGER IF NOT EXISTS generation_receipt_events_reject_update
    BEFORE UPDATE ON generation_receipt_events
    BEGIN
      SELECT RAISE(ABORT, 'generation receipt events are append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS generation_receipt_events_reject_delete
    BEFORE DELETE ON generation_receipt_events
    BEGIN
      SELECT RAISE(ABORT, 'generation receipt events are append-only');
    END;

    -- SQLite's REPLACE conflict policy performs an implicit DELETE, but does
    -- not run DELETE triggers when a direct client leaves recursive_triggers
    -- at its default OFF value. Reject every uniqueness collision before
    -- conflict resolution so INSERT OR REPLACE cannot revise receipt history.
    CREATE TRIGGER IF NOT EXISTS generation_receipt_events_reject_replacement
    BEFORE INSERT ON generation_receipt_events
    WHEN EXISTS (
      SELECT 1 FROM generation_receipt_events AS existing
      WHERE existing.sequence = NEW.sequence
         OR existing.event_id = NEW.event_id
         OR (existing.run_id = NEW.run_id AND existing.event_key = NEW.event_key)
    )
    BEGIN
      SELECT RAISE(ABORT, 'generation receipt events are append-only; replacement rejected');
    END;

    -- A receipt remains bound to its Run even when a maintenance client opens
    -- SQLite with foreign_keys disabled (the SQLite default). Guard the parent
    -- identity directly instead of relying only on the connection-local FK
    -- pragma. The INSERT guard closes the same implicit-DELETE REPLACE escape.
    CREATE TRIGGER IF NOT EXISTS generation_receipt_runs_reject_delete
    BEFORE DELETE ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1 FROM generation_receipt_events WHERE run_id = OLD.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS generation_receipt_runs_reject_id_update
    BEFORE UPDATE OF id, kind, job_class, project_id, shot_id, stage, parent_id,
      mode, payload_json, created_at ON cockpit_jobs
    WHEN (
      NEW.id IS NOT OLD.id
      OR NEW.kind IS NOT OLD.kind
      OR NEW.job_class IS NOT OLD.job_class
      OR NEW.project_id IS NOT OLD.project_id
      OR NEW.shot_id IS NOT OLD.shot_id
      OR NEW.stage IS NOT OLD.stage
      OR NEW.parent_id IS NOT OLD.parent_id
      OR NEW.mode IS NOT OLD.mode
      OR NEW.payload_json IS NOT OLD.payload_json
      OR NEW.created_at IS NOT OLD.created_at
    ) AND EXISTS (
      SELECT 1 FROM generation_receipt_events WHERE run_id = OLD.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only');
    END;

    -- Recreate because this guard must enumerate every current cockpit_jobs
    -- uniqueness conflict that SQLite REPLACE could resolve by deleting a Run.
    DROP TRIGGER IF EXISTS generation_receipt_runs_reject_replacement;
    CREATE TRIGGER generation_receipt_runs_reject_replacement
    BEFORE INSERT ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1
      FROM cockpit_jobs AS existing
      JOIN generation_receipt_events AS receipt ON receipt.run_id = existing.id
      WHERE existing.id = NEW.id
         OR (
           NEW.status IN ('queued', 'claimed', 'running')
           AND NEW.kind IN ('render-batch', 'audio-separation')
           AND existing.status IN ('queued', 'claimed', 'running')
           AND existing.kind = NEW.kind
           AND existing.project_id = NEW.project_id
         )
         OR (
           NEW.status IN ('admitting', 'queued', 'claimed', 'running')
           AND NEW.kind IN ('render-stage', 'render-chain')
           AND NEW.shot_id IS NOT NULL
           AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
           AND existing.kind IN ('render-stage', 'render-chain')
           AND existing.project_id = NEW.project_id
           AND existing.shot_id = NEW.shot_id
         )
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only; replacement rejected');
    END;

    -- UPDATE OR REPLACE can delete a *different* row when NEW collides with a
    -- uniqueness constraint. Reject the update when that conflict victim owns
    -- receipt evidence, independent of recursive_triggers/foreign_keys.
    DROP TRIGGER IF EXISTS generation_receipt_runs_reject_update_replacement;
    CREATE TRIGGER generation_receipt_runs_reject_update_replacement
    BEFORE UPDATE ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1
      FROM cockpit_jobs AS existing
      JOIN generation_receipt_events AS receipt ON receipt.run_id = existing.id
      WHERE existing.rowid != OLD.rowid
        AND (
          existing.id = NEW.id
          OR (
            NEW.status IN ('queued', 'claimed', 'running')
            AND NEW.kind IN ('render-batch', 'audio-separation')
            AND existing.status IN ('queued', 'claimed', 'running')
            AND existing.kind = NEW.kind
            AND existing.project_id = NEW.project_id
          )
          OR (
            NEW.status IN ('admitting', 'queued', 'claimed', 'running')
            AND NEW.kind IN ('render-stage', 'render-chain')
            AND NEW.shot_id IS NOT NULL
            AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
            AND existing.kind IN ('render-stage', 'render-chain')
            AND existing.project_id = NEW.project_id
            AND existing.shot_id = NEW.shot_id
          )
        )
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only; replacement rejected');
    END;

    CREATE TABLE IF NOT EXISTS cockpit_kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cockpit_trace_events (
      id TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      source TEXT NOT NULL,
      kind TEXT NOT NULL,
      level TEXT NOT NULL,
      project_id TEXT,
      shot_id TEXT,
      job_id TEXT,
      parent_id TEXT,
      prompt_id TEXT,
      segment_index INTEGER,
      node_id TEXT,
      message TEXT NOT NULL,
      path_json TEXT NOT NULL DEFAULT '[]',
      meta_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE INDEX IF NOT EXISTS idx_cockpit_trace_events_ts
      ON cockpit_trace_events(ts);

    CREATE INDEX IF NOT EXISTS idx_cockpit_trace_events_job
      ON cockpit_trace_events(job_id, ts);

    CREATE INDEX IF NOT EXISTS idx_cockpit_trace_events_prompt
      ON cockpit_trace_events(prompt_id, ts);

    CREATE TABLE IF NOT EXISTS cockpit_trace_prompt_nodes (
      prompt_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      class_type TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      layer INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (prompt_id, node_id)
    );

    CREATE TABLE IF NOT EXISTS telemetry_render_attempts (
      id TEXT PRIMARY KEY,
      job_id TEXT UNIQUE,
      parent_job_id TEXT,
      kind TEXT NOT NULL,
      project_id TEXT,
      project_name TEXT,
      project_slug TEXT,
      shot_id TEXT,
      shot_label TEXT,
      shot_index INTEGER,
      scene_number INTEGER,
      stage TEXT,
      method TEXT,
      engine TEXT,
      template_id TEXT,
      workflow_hash TEXT,
      status TEXT NOT NULL,
      prompt_id TEXT,
      seed INTEGER,
      quality_tier TEXT,
      width INTEGER,
      height INTEGER,
      fps REAL,
      frames INTEGER,
      requested_duration REAL,
      actual_duration REAL,
      queue_seconds REAL,
      render_seconds REAL,
      error TEXT,
      prompt_raw TEXT,
      prompt_compiled TEXT,
      negative_prompt TEXT,
      mood TEXT,
      color_world TEXT,
      camera_move TEXT,
      energy TEXT,
      character_description TEXT,
      character_look_name TEXT,
      character_look_description TEXT,
      location_description TEXT,
      location_look_description TEXT,
      design_assets_json TEXT NOT NULL DEFAULT '[]',
      context_json TEXT NOT NULL DEFAULT '{}',
      artifact_keyframe_json TEXT NOT NULL DEFAULT '{}',
      artifact_clip_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_render_attempts_project
      ON telemetry_render_attempts(project_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_telemetry_render_attempts_shot
      ON telemetry_render_attempts(shot_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_telemetry_render_attempts_engine
      ON telemetry_render_attempts(engine, stage, created_at);

    CREATE TABLE IF NOT EXISTS telemetry_workflow_snapshots (
      id TEXT PRIMARY KEY,
      render_attempt_id TEXT NOT NULL,
      template_id TEXT NOT NULL,
      workflow_hash TEXT NOT NULL,
      workflow_json TEXT NOT NULL,
      node_count INTEGER NOT NULL,
      node_types_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_workflow_snapshots_attempt
      ON telemetry_workflow_snapshots(render_attempt_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_telemetry_workflow_snapshots_template
      ON telemetry_workflow_snapshots(template_id, workflow_hash);

    CREATE TABLE IF NOT EXISTS telemetry_keyframe_reviews (
      id TEXT PRIMARY KEY,
      render_attempt_id TEXT,
      project_id TEXT,
      shot_id TEXT,
      method TEXT,
      seed INTEGER,
      attempt INTEGER,
      verdict TEXT NOT NULL,
      score REAL NOT NULL,
      reasons_json TEXT NOT NULL DEFAULT '[]',
      measured_json TEXT NOT NULL DEFAULT '{}',
      keyframe_filename TEXT,
      phash TEXT,
      gate_version TEXT,
      thresholds_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_keyframe_reviews_project
      ON telemetry_keyframe_reviews(project_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_telemetry_keyframe_reviews_shot
      ON telemetry_keyframe_reviews(shot_id, created_at);

    CREATE TABLE IF NOT EXISTS telemetry_vlm_reviews (
      id TEXT PRIMARY KEY,
      render_attempt_id TEXT,
      project_id TEXT,
      shot_id TEXT,
      keyframe_filename TEXT,
      seed INTEGER,
      score REAL NOT NULL,
      problems_json TEXT NOT NULL DEFAULT '[]',
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_vlm_reviews_project
      ON telemetry_vlm_reviews(project_id, created_at);

    CREATE TABLE IF NOT EXISTS telemetry_clip_metrics (
      id TEXT PRIMARY KEY,
      render_attempt_id TEXT,
      project_id TEXT,
      shot_id TEXT,
      clip_filename TEXT,
      method TEXT,
      engine TEXT,
      label TEXT,
      frames INTEGER,
      fps REAL,
      seconds REAL,
      width INTEGER,
      height INTEGER,
      motion_mean REAL,
      face_motion_mean REAL,
      per_second_motion_json TEXT NOT NULL DEFAULT '[]',
      dead_seconds INTEGER,
      max_jumps_json TEXT NOT NULL DEFAULT '[]',
      color_spread REAL,
      color_jump_max REAL,
      identity_self REAL,
      identity_anchor REAL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_clip_metrics_project
      ON telemetry_clip_metrics(project_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_telemetry_clip_metrics_shot
      ON telemetry_clip_metrics(shot_id, created_at);

    CREATE TABLE IF NOT EXISTS telemetry_preferences (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      render_attempt_id TEXT,
      project_id TEXT,
      shot_id TEXT,
      prompt TEXT,
      seed INTEGER,
      artifact_filename TEXT,
      event_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_preferences_project
      ON telemetry_preferences(project_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_telemetry_preferences_kind
      ON telemetry_preferences(kind, created_at);

    -- THE ROOM PASS RECORD (2026-09-03): one row per brain call under the
    -- script, the prompt and the raw answer whole, so how and why a board
    -- came out the way it did can be read back. See lib/brain/room-pass.ts.
    CREATE TABLE IF NOT EXISTS room_passes (
      id TEXT PRIMARY KEY,
      pass_id TEXT NOT NULL,
      ts TEXT NOT NULL,
      project_id TEXT NOT NULL,
      pass TEXT NOT NULL,
      scene_number INTEGER,
      call_index INTEGER NOT NULL,
      attempt INTEGER NOT NULL,
      status TEXT NOT NULL,
      ms INTEGER NOT NULL,
      prompt_chars INTEGER NOT NULL,
      answer_chars INTEGER NOT NULL,
      prompt_json TEXT NOT NULL,
      answer_text TEXT,
      error TEXT,
      result_json TEXT,
      dropped_json TEXT,
      thinking TEXT,
      summary TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_room_passes_project
      ON room_passes(project_id, ts);

    CREATE INDEX IF NOT EXISTS idx_room_passes_pass
      ON room_passes(pass_id, call_index);

    CREATE TABLE IF NOT EXISTS telemetry_artifacts (
      id TEXT PRIMARY KEY,
      render_attempt_id TEXT,
      project_id TEXT,
      shot_id TEXT,
      role TEXT NOT NULL,
      filename TEXT NOT NULL,
      subfolder TEXT,
      type TEXT,
      media_kind TEXT,
      width INTEGER,
      height INTEGER,
      fps REAL,
      seconds REAL,
      file_size INTEGER,
      phash TEXT,
      exists_on_disk INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_telemetry_artifacts_unique_role
      ON telemetry_artifacts(render_attempt_id, role, filename);

    -- Recommendation lifecycle: the case file suggests a tweak; the user marks
    -- it tried/worked/failed, and the system learns which of its own
    -- suggestions are any good (knob-efficacy panel).
    CREATE TABLE IF NOT EXISTS telemetry_recommendations (
      id TEXT PRIMARY KEY,
      render_attempt_id TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_recommendations_attempt
      ON telemetry_recommendations(render_attempt_id);

    -- signal_live_takes was removed 2026-08-19 with the Live Code Room. It
    -- recorded TidalCycles performance takes, and both its writer
    -- (lib/signal/live-takes.ts) and its routes (/api/signal/live/*) are gone,
    -- so nothing reads or writes it. Only the DDL is withdrawn: existing rows in
    -- an existing database are left exactly where they are, unreferenced, rather
    -- than dropped — deleting a producer's recorded work to tidy a schema is not
    -- this migration's call to make.

    -- The AI Director's own glass box: every observation, finding,
    -- recommendation, action, and chat turn — with WHY (thought) and the
    -- evidence it looked at. The reward column is the human-in-the-middle
    -- training signal ("solid execution" / "that's bad, be more careful").
    -- The Director is monitored like everything else it monitors.
    CREATE TABLE IF NOT EXISTS director_ledger (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,            -- review | finding | recommendation | action | chat-user | chat-director
      severity TEXT,                 -- block | warn | info (findings only)
      project_id TEXT,
      shot_id TEXT,
      scene_number INTEGER,
      title TEXT NOT NULL,           -- WHAT
      thought TEXT,                  -- WHY — the reasoning, in plain language
      evidence_json TEXT NOT NULL DEFAULT '[]',  -- what it looked at (checks, telemetry refs, counts)
      recommendation TEXT,           -- what it suggests doing
      action_json TEXT,              -- what it actually did / proposes to do
      status TEXT NOT NULL DEFAULT 'open',       -- open | approved | dismissed | executed | resolved
      reward INTEGER,                -- null = unrated · 1 = solid · -1 = bad, be more careful
      reward_note TEXT,
      outcome_json TEXT,             -- what happened after (gate delta, resolved-by)
      where_stage TEXT,             -- WHERE in the workflow (audio/design/storyboard/keyframes/gate/animate/export)
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_director_ledger_created
      ON director_ledger(created_at);

    CREATE INDEX IF NOT EXISTS idx_director_ledger_project
      ON director_ledger(project_id, created_at);
  `);
  // Additive migration for DBs created before where_stage existed.
  try {
    db.exec("ALTER TABLE director_ledger ADD COLUMN where_stage TEXT");
  } catch {
    /* column already exists */
  }
  // Within-take identity receipts (the morph detector) — additive.
  for (const col of ["identity_self REAL", "identity_anchor REAL"]) {
    try {
      db.exec(`ALTER TABLE telemetry_clip_metrics ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  /*
   * The `training_weights` activation migration used to run here. The Training
   * Playground's six tables left the schema with the LoRA stack on 2026-08-18,
   * so on any database created since then this ALTER throws "no such table"
   * straight into the swallowing catch. An older database still HAS the table
   * and its columns; removing the migration drops nothing, because a migration
   * only ever ADDS. `scripts/reset-cockpit.mjs` and
   * `scripts/reset-recovery-baseline.mjs` still name `training_weights` on
   * purpose: they operate on whatever a producer's database actually contains,
   * which is the reader-outlives-writer case.
   */
  // Which trained weight was live when this frame rendered (null = base model).
  for (const col of ["active_weight_ref TEXT", "active_weight_id TEXT"]) {
    try {
      db.exec(`ALTER TABLE telemetry_render_attempts ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  /*
   * WHICH BRAIN ANSWERED, AND HOW IT STOPPED (2026-09-24, design §3.6). Since
   * the planner role a room pass can be answered by the 35B or the 4B, so the
   * row names the endpoint's own model (its /props `model_path`) and the role
   * that routed it, keeps the server's `finish_reason`, and marks an answer
   * that stopped short (`truncated`: "length" | "no-done"). The model's own
   * reasoning (`reasoning_content`) is kept apart from `thinking`, which has
   * always been the pass's stated reasoning from its outcome, so neither
   * overwrites the other. Rows written before this keep NULL.
   */
  for (const col of ["model TEXT", "role TEXT", "finish_reason TEXT", "truncated TEXT", "reasoning_tokens INTEGER", "reasoning_text TEXT"]) {
    try {
      db.exec(`ALTER TABLE room_passes ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  /*
   * THE SERVER'S OWN TOKEN COUNTS (2026-11-25, Director gap analysis M2/P8). Each call's `usage` and llama-server's
   * `timings`, as the server sent them (JSON, `lib/brain/room-pass.ts`), so a planning prompt's size is read from the
   * server instead of estimated from its characters. Measurement only. Rows written before this keep NULL.
   */
  for (const col of ["usage_json TEXT", "timings_json TEXT"]) {
    try {
      db.exec(`ALTER TABLE room_passes ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  db.exec(`
    -- THE PLANNING RUNTIME (2026-09-24, docs/ARTIST_DIRECTOR_DESIGN.md §3.1,
    -- owner decision D13). Each Director planning pass writes one versioned
    -- artifact recording the content sha of every accepted input it read, so
    -- staleness is COMPUTED from these rows and never stored. The two CREATE
    -- TABLE statements are the design's columns verbatim; the rules the design
    -- states in prose (append-only content, status only moves forward) are the
    -- triggers below, so they hold for every writer rather than for the one
    -- store module that happens to know them. See lib/projects/planning/.
    CREATE TABLE IF NOT EXISTS planning_artifacts (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      key TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL, schema_version INTEGER NOT NULL,
      pass_version TEXT NOT NULL,
      inputs_json TEXT NOT NULL, inputs_sha TEXT NOT NULL,
      content_json TEXT NOT NULL, content_sha TEXT NOT NULL,
      findings_json TEXT NOT NULL DEFAULT '[]', metrics_json TEXT NOT NULL DEFAULT '{}',
      origin TEXT NOT NULL,
      model TEXT, room_pass_id TEXT, planning_job_id TEXT,
      status TEXT NOT NULL,
      locked INTEGER NOT NULL DEFAULT 0,
      decided_by TEXT, decision_id TEXT, created_at TEXT NOT NULL, decided_at TEXT
    );

    -- One accepted version per (project, kind, key). Accepting a draft moves
    -- the previous accepted row to 'superseded' first, in the same transaction.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_planning_one_accepted
      ON planning_artifacts(project_id, kind, key) WHERE status = 'accepted';

    -- Versions count up per (project, kind, key); two writers can never both
    -- claim version n.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_planning_artifacts_version
      ON planning_artifacts(project_id, kind, key, version);

    -- The runner's "identical inputs never make a duplicate" lookup.
    CREATE INDEX IF NOT EXISTS idx_planning_artifacts_inputs
      ON planning_artifacts(project_id, kind, key, inputs_sha, pass_version);

    DROP TRIGGER IF EXISTS planning_artifacts_validate_insert;
    CREATE TRIGGER planning_artifacts_validate_insert
    BEFORE INSERT ON planning_artifacts
    WHEN NEW.status NOT IN ('draft', 'accepted')
      OR NEW.origin NOT IN ('brain', 'code', 'vlm', 'artist-edit', 'import')
      OR NEW.locked NOT IN (0, 1)
      OR typeof(NEW.version) != 'integer' OR NEW.version < 1
      OR length(trim(NEW.kind)) = 0
      OR length(NEW.content_sha) != 64 OR NEW.content_sha GLOB '*[^0-9a-f]*'
      OR length(NEW.inputs_sha) != 64 OR NEW.inputs_sha GLOB '*[^0-9a-f]*'
      OR NOT json_valid(NEW.content_json)
      OR NOT json_valid(NEW.inputs_json) OR json_type(NEW.inputs_json) != 'object'
      OR NOT json_valid(NEW.findings_json) OR json_type(NEW.findings_json) != 'array'
      OR NOT json_valid(NEW.metrics_json) OR json_type(NEW.metrics_json) != 'object'
    BEGIN
      SELECT RAISE(ABORT, 'malformed planning artifact');
    END;

    -- Append-only content: what a pass wrote, and what it read to write it, is
    -- evidence. A new version is a new row.
    DROP TRIGGER IF EXISTS planning_artifacts_reject_content_update;
    CREATE TRIGGER planning_artifacts_reject_content_update
    BEFORE UPDATE ON planning_artifacts
    WHEN NEW.id IS NOT OLD.id
      OR NEW.project_id IS NOT OLD.project_id
      OR NEW.kind IS NOT OLD.kind
      OR NEW.key IS NOT OLD.key
      OR NEW.version IS NOT OLD.version
      OR NEW.schema_version IS NOT OLD.schema_version
      OR NEW.pass_version IS NOT OLD.pass_version
      OR NEW.inputs_json IS NOT OLD.inputs_json
      OR NEW.inputs_sha IS NOT OLD.inputs_sha
      OR NEW.content_json IS NOT OLD.content_json
      OR NEW.content_sha IS NOT OLD.content_sha
      OR NEW.origin IS NOT OLD.origin
      OR NEW.created_at IS NOT OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'a planning artifact''s content is append-only');
    END;

    -- Status only moves forward: draft -> accepted | rejected, and
    -- accepted -> superseded. Nothing comes back from rejected or superseded.
    DROP TRIGGER IF EXISTS planning_artifacts_status_forward;
    CREATE TRIGGER planning_artifacts_status_forward
    BEFORE UPDATE OF status ON planning_artifacts
    WHEN NEW.status IS NOT OLD.status AND NOT (
      (OLD.status = 'draft' AND NEW.status IN ('accepted', 'rejected'))
      OR (OLD.status = 'accepted' AND NEW.status = 'superseded')
    )
    BEGIN
      SELECT RAISE(ABORT, 'a planning artifact''s status only moves forward');
    END;

    DROP TRIGGER IF EXISTS planning_artifacts_reject_delete;
    CREATE TRIGGER planning_artifacts_reject_delete
    BEFORE DELETE ON planning_artifacts
    BEGIN
      SELECT RAISE(ABORT, 'a planning artifact''s content is append-only');
    END;

    -- THE REPLACE ESCAPE, closed as the receipt tables close it (above). A
    -- REPLACE conflict performs an implicit DELETE that runs no DELETE trigger
    -- on a connection with recursive_triggers OFF, SQLite's default and what
    -- the sqlite3 CLI, a Python tool and scripts/reset-recovery-baseline.mjs
    -- all open with. Measured before these existed: INSERT OR REPLACE on an
    -- accepted row's id rewrote its content, UPDATE OR REPLACE made a draft
    -- accepted by DELETING the accepted row instead of superseding it, and a
    -- version collision erased the original version. So every uniqueness
    -- collision is refused BEFORE conflict resolution can remove anything.
    DROP TRIGGER IF EXISTS planning_artifacts_reject_replacement;
    CREATE TRIGGER planning_artifacts_reject_replacement
    BEFORE INSERT ON planning_artifacts
    WHEN EXISTS (
      SELECT 1 FROM planning_artifacts AS existing
      WHERE existing.id = NEW.id
         OR (existing.project_id = NEW.project_id AND existing.kind = NEW.kind AND existing.key = NEW.key
             AND (existing.version = NEW.version
                  OR (NEW.status = 'accepted' AND existing.status = 'accepted')))
    )
    BEGIN
      SELECT RAISE(ABORT, 'planning artifacts are append-only; replacement rejected');
    END;

    -- Identity cannot change on UPDATE (the content trigger), so the one
    -- collision an UPDATE can make is a second accepted version, and only a
    -- draft can become accepted (the status trigger refuses the rest).
    DROP TRIGGER IF EXISTS planning_artifacts_reject_update_replacement;
    CREATE TRIGGER planning_artifacts_reject_update_replacement
    BEFORE UPDATE OF status ON planning_artifacts
    WHEN OLD.status = 'draft' AND NEW.status = 'accepted' AND EXISTS (
      SELECT 1 FROM planning_artifacts AS other
      WHERE other.rowid != OLD.rowid AND other.status = 'accepted'
        AND other.project_id = NEW.project_id AND other.kind = NEW.kind AND other.key = NEW.key
    )
    BEGIN
      SELECT RAISE(ABORT, 'one accepted planning artifact per (project, kind, key); supersede the current one first');
    END;

    -- Planning passes are a CPU queue of their own, deliberately OUTSIDE
    -- cockpit_jobs: that table's project and library fences
    -- (destructive-admission.ts) would refuse character, location and song
    -- edits for the hours a plan runs, and its rows read as "render".
    CREATE TABLE IF NOT EXISTS planning_jobs (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, stage TEXT NOT NULL, key TEXT NOT NULL DEFAULT '',
      inputs_sha TEXT NOT NULL, pass_version TEXT NOT NULL,
      status TEXT NOT NULL,
      runner_id TEXT, heartbeat_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      artifact_id TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );

    -- One live job per (project, stage, key): asking twice is refused, not queued twice.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_planning_jobs_one_active
      ON planning_jobs(project_id, stage, key) WHERE status IN ('queued', 'running');

    CREATE INDEX IF NOT EXISTS idx_planning_jobs_status
      ON planning_jobs(status, created_at);

    CREATE INDEX IF NOT EXISTS idx_planning_jobs_project
      ON planning_jobs(project_id, stage, key, created_at);

    DROP TRIGGER IF EXISTS planning_jobs_validate_insert;
    CREATE TRIGGER planning_jobs_validate_insert
    BEFORE INSERT ON planning_jobs
    WHEN NEW.status != 'queued' OR length(trim(NEW.stage)) = 0
    BEGIN
      SELECT RAISE(ABORT, 'a planning job starts queued');
    END;

    -- queued -> running | cancelled | failed; running -> queued (a runner that
    -- died, re-queued) | done | failed | cancelled. done, failed and cancelled
    -- are final.
    DROP TRIGGER IF EXISTS planning_jobs_status_transition;
    CREATE TRIGGER planning_jobs_status_transition
    BEFORE UPDATE OF status ON planning_jobs
    WHEN NEW.status IS NOT OLD.status AND NOT (
      (OLD.status = 'queued' AND NEW.status IN ('running', 'cancelled', 'failed'))
      OR (OLD.status = 'running' AND NEW.status IN ('queued', 'done', 'failed', 'cancelled'))
    )
    BEGIN
      SELECT RAISE(ABORT, 'illegal planning job status transition');
    END;

    -- The same REPLACE escape on the job table: INSERT OR REPLACE on a
    -- cancelled job's id brought it back 'queued', walking a final status
    -- back where the transition trigger refuses a plain UPDATE.
    DROP TRIGGER IF EXISTS planning_jobs_reject_replacement;
    CREATE TRIGGER planning_jobs_reject_replacement
    BEFORE INSERT ON planning_jobs
    WHEN EXISTS (
      SELECT 1 FROM planning_jobs AS existing
      WHERE existing.id = NEW.id
         OR (existing.status IN ('queued', 'running') AND NEW.status IN ('queued', 'running')
             AND existing.project_id = NEW.project_id AND existing.stage = NEW.stage AND existing.key = NEW.key)
    )
    BEGIN
      SELECT RAISE(ABORT, 'planning jobs are not replaced; replacement rejected');
    END;

    DROP TRIGGER IF EXISTS planning_jobs_reject_update_replacement;
    CREATE TRIGGER planning_jobs_reject_update_replacement
    BEFORE UPDATE ON planning_jobs
    WHEN NEW.id IS NOT OLD.id
      OR NEW.project_id IS NOT OLD.project_id
      OR NEW.stage IS NOT OLD.stage
      OR NEW.key IS NOT OLD.key
      OR NEW.created_at IS NOT OLD.created_at
      OR (NEW.status IN ('queued', 'running') AND EXISTS (
        SELECT 1 FROM planning_jobs AS other
        WHERE other.rowid != OLD.rowid AND other.status IN ('queued', 'running')
          AND other.project_id = NEW.project_id AND other.stage = NEW.stage AND other.key = NEW.key
      ))
    BEGIN
      SELECT RAISE(ABORT, 'a planning job''s identity is fixed and one is live per (project, stage, key); replacement rejected');
    END;

    -- BOARD FINDINGS (2026-09-24, docs/ARTIST_DIRECTOR_DESIGN.md §3.1, R1). The
    -- deterministic board checks' snapshots, keyed by the board's CONTENT sha
    -- (the one an approval binds to). Deliberately NOT director_ledger rows of
    -- kind 'finding': runDirectorReview resolves every marked open finding its
    -- own validators did not re-emit, about every 30 s, and these are not its
    -- findings to resolve. A finding is open while the snapshot for the board's
    -- current content contains it, and cleared only when a later snapshot does
    -- not. See lib/projects/board-findings-store.ts.
    CREATE TABLE IF NOT EXISTS board_finding_snapshots (
      project_id TEXT NOT NULL,
      board_content_sha TEXT NOT NULL,
      lint_version TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('director', 'artist')),
      findings_sha TEXT NOT NULL,
      finding_count INTEGER NOT NULL,
      taken_at TEXT NOT NULL,
      PRIMARY KEY (project_id, board_content_sha)
    );

    CREATE TABLE IF NOT EXISTS board_findings (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      board_content_sha TEXT NOT NULL,
      finding_key TEXT NOT NULL,
      code TEXT NOT NULL,
      layer TEXT NOT NULL,
      severity TEXT NOT NULL CHECK (severity IN ('block', 'gate', 'report')),
      scope_kind TEXT NOT NULL,
      scope_id TEXT,
      segment TEXT,
      match TEXT,
      message TEXT NOT NULL,
      observed TEXT,
      expected TEXT,
      measured_ref TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'cleared')),
      acknowledged_by TEXT,
      note TEXT,
      ordinal INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_board_findings_key
      ON board_findings(project_id, finding_key);

    CREATE INDEX IF NOT EXISTS idx_board_findings_status
      ON board_findings(project_id, status);
  `);
  // Reusable-library Workflow Package Runs use resource identity instead of
  // project/shot ownership. Project-keyframe packages intentionally own both:
  // their resource key and the exact project Shot they will adopt into.
  for (const col of ["resource_type TEXT", "resource_id TEXT"]) {
    try {
      db.exec(`ALTER TABLE cockpit_jobs ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  // A NEW TAKE (2026-09-24): a planning job the artist asked to run although a
  // version already answers its exact inputs. Without it "Run again" linked the
  // same answer every time and a disliked draft could never be re-asked.
  try {
    db.exec("ALTER TABLE planning_jobs ADD COLUMN fresh INTEGER NOT NULL DEFAULT 0");
  } catch {
    /* column already exists */
  }
  // Add before installing the note guards, including on an old live table.
  // Do not backfill activity text: those historical notes never reached the model.
  const planningJobColumns = db.prepare("PRAGMA table_info(planning_jobs)").all() as { name: string }[];
  if (!planningJobColumns.some((column) => column.name === "note")) db.exec("ALTER TABLE planning_jobs ADD COLUMN note TEXT");
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS planning_jobs_guidance_insert
    BEFORE INSERT ON planning_jobs
    WHEN NEW.note IS NOT NULL AND (typeof(NEW.note) != 'text' OR length(NEW.note) > 2000 OR length(trim(NEW.note)) = 0)
    BEGIN SELECT RAISE(ABORT, 'invalid planning request guidance'); END;
    CREATE TRIGGER IF NOT EXISTS planning_jobs_guidance_immutable
    BEFORE UPDATE OF note ON planning_jobs
    WHEN NEW.note IS NOT OLD.note
    BEGIN SELECT RAISE(ABORT, 'planning request guidance is immutable'); END;
  `);
  // THE VERSION A CORRECTION REVISES (2026-11-20, staleness.ts `planningBaseInput`): the recorded planning artifact a
  // pass revises, by id, frozen at admission like the note. Additive and nullable: every older job reads as revising
  // nothing, and no row is rewritten.
  if (!planningJobColumns.some((column) => column.name === "base_artifact_id")) db.exec("ALTER TABLE planning_jobs ADD COLUMN base_artifact_id TEXT");
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS planning_jobs_base_insert
    BEFORE INSERT ON planning_jobs
    WHEN NEW.base_artifact_id IS NOT NULL AND (typeof(NEW.base_artifact_id) != 'text' OR length(NEW.base_artifact_id) > 200 OR length(trim(NEW.base_artifact_id)) = 0)
    BEGIN SELECT RAISE(ABORT, 'invalid planning revision base'); END;
    CREATE TRIGGER IF NOT EXISTS planning_jobs_base_immutable
    BEFORE UPDATE OF base_artifact_id ON planning_jobs
    WHEN NEW.base_artifact_id IS NOT OLD.base_artifact_id
    BEGIN SELECT RAISE(ABORT, 'a planning revision base is immutable'); END;
  `);
  db.exec(`
    -- THE R&D LAB'S CURATION (2026-09-26, lib/lab/lab-store.ts). One row per
    -- lab-run Run, written in the SAME transaction that creates the Run and its
    -- receipt. What a Run was and what it made live in cockpit_jobs and the
    -- Generation Receipt; this holds only what the artist adds (a star, tags,
    -- a note), the lineage edge's knob and a copy of the bound prompt for
    -- search. Deleting curation deletes no evidence.
    CREATE TABLE IF NOT EXISTS lab_runs (
      run_id TEXT PRIMARY KEY CHECK (length(run_id) = 36),
      mode TEXT NOT NULL CHECK (length(trim(mode)) > 0),
      package_id TEXT NOT NULL CHECK (length(trim(package_id)) > 0),
      source_sha256 TEXT NOT NULL CHECK (length(source_sha256) = 64),
      prompt TEXT NOT NULL,
      seed INTEGER NOT NULL,
      parent_run_id TEXT,
      relation TEXT CHECK (relation IS NULL OR relation IN ('variant-of', 'retry-of')),
      varied_knob TEXT,
      starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1)),
      tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json) AND json_type(tags_json) = 'array'),
      note TEXT NOT NULL DEFAULT '',
      settled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lab_runs_created ON lab_runs(created_at);
    CREATE INDEX IF NOT EXISTS idx_lab_runs_parent ON lab_runs(parent_run_id);
    -- The Runs browser pages by (created_at, run_id), a total order stable under
    -- equal timestamps (lib/lab/lab-take-cursor.ts).
    CREATE INDEX IF NOT EXISTS idx_lab_runs_created_run ON lab_runs(created_at, run_id);

    -- THE R&D LAB'S LADDERS (2026-09-26, lib/lab/lab-ladder-store.ts). One row
    -- per ladder: its frozen spec and SHA, its state, and the durable cursor
    -- (the cell whose Run the runner waits on, and which attempt). A cell row
    -- is written ONLY in the transaction that creates the cell's Run, keyed
    -- (ladder, cell, attempt), so a restarted runner finds the Run it admitted
    -- and a racing one cannot admit the same cell twice.
    CREATE TABLE IF NOT EXISTS lab_ladders (
      ladder_id TEXT PRIMARY KEY CHECK (length(ladder_id) = 36),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      template_id TEXT,
      spec_json TEXT NOT NULL CHECK (json_valid(spec_json) AND json_type(spec_json) = 'object'),
      spec_sha256 TEXT NOT NULL CHECK (length(spec_sha256) = 64),
      cell_count INTEGER NOT NULL CHECK (cell_count > 0),
      state TEXT NOT NULL CHECK (state IN ('running', 'stopping', 'completed', 'stopped', 'halted', 'failed')),
      cursor INTEGER NOT NULL DEFAULT 0 CHECK (cursor >= 0),
      cursor_attempt INTEGER NOT NULL DEFAULT 1 CHECK (cursor_attempt >= 1),
      terminal_reason TEXT,
      waiting TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lab_ladders_state ON lab_ladders(state, created_at);

    CREATE TABLE IF NOT EXISTS lab_ladder_cells (
      ladder_id TEXT NOT NULL REFERENCES lab_ladders(ladder_id),
      ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
      attempt INTEGER NOT NULL CHECK (attempt >= 1),
      run_id TEXT NOT NULL UNIQUE CHECK (length(run_id) = 36),
      created_at TEXT NOT NULL,
      PRIMARY KEY (ladder_id, ordinal, attempt)
    );

    -- A VERDICT the artist gave on a pair of Lab Runs in Compare, stored once
    -- and read against either Run. The comparison it was given under
    -- (same recipe, controlled on one knob, or not controlled) is computed
    -- from both receipts on the server when it is saved, never taken from the
    -- page.
    CREATE TABLE IF NOT EXISTS lab_verdicts (
      verdict_id TEXT PRIMARY KEY CHECK (length(verdict_id) = 36),
      run_a TEXT NOT NULL CHECK (length(run_a) = 36),
      run_b TEXT NOT NULL CHECK (length(run_b) = 36 AND run_b != run_a),
      verdict TEXT NOT NULL CHECK (verdict IN ('a-better', 'b-better', 'same', 'both-bad')),
      note TEXT NOT NULL DEFAULT '',
      comparison TEXT NOT NULL CHECK (comparison IN ('same-recipe', 'controlled', 'not-controlled', 'unreadable')),
      knob TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lab_verdicts_a ON lab_verdicts(run_a, created_at);
    CREATE INDEX IF NOT EXISTS idx_lab_verdicts_b ON lab_verdicts(run_b, created_at);
  `);
  // THE LAB'S TRASH (2026-09-28, lib/lab/lab-delete-server.ts). A take the
  // artist deleted is TRASHED first (hidden from every listing and picker,
  // restorable, nothing removed), then PURGED: its files and its mutable rows
  // go, and this row stays as the tombstone that says so, because the Run's
  // ledger row and its Generation Receipt are append-only in the database
  // itself and a child, a shot's provenance link and a verdict file may still
  // name it. Nullable, so every existing row reads as live.
  for (const col of ["trashed_at TEXT", "purged_at TEXT"]) {
    try {
      db.exec(`ALTER TABLE lab_runs ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  db.exec(`
    -- THE LAB'S TOOL CHAINS (2026-09-26, lib/lab/lab-chain-store.ts): one row
    -- per Upscale or Video -> Video job. It is the durable cursor a long clip's
    -- windows advance, one ordinary lab-run Run at a time, and the record of
    -- the CPU steps around them (a derived silent track, the join, the master
    -- and its proxy). Each window's Run, receipt and output live where every
    -- Lab Run's do; this row names them. Nothing here is a source record: the
    -- source is copied in by its SHA-256 and never written.
    CREATE TABLE IF NOT EXISTS lab_chains (
      chain_id TEXT PRIMARY KEY CHECK (length(chain_id) = 36),
      tool TEXT NOT NULL CHECK (tool IN ('upscale', 'v2v')),
      engine TEXT NOT NULL CHECK (length(trim(engine)) > 0),
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'stopped')),
      step TEXT NOT NULL,
      stop_requested INTEGER NOT NULL DEFAULT 0 CHECK (stop_requested IN (0, 1)),
      source_json TEXT NOT NULL CHECK (json_valid(source_json)),
      spec_json TEXT NOT NULL CHECK (json_valid(spec_json)),
      windows_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(windows_json) AND json_type(windows_json) = 'array'),
      result_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(result_json) AND json_type(result_json) = 'object'),
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lab_chains_created ON lab_chains(created_at);
    CREATE INDEX IF NOT EXISTS idx_lab_chains_status ON lab_chains(status);

    -- THE PROMPT TAB'S RECORD (2026-09-26, lib/lab/lab-text-store.ts): every
    -- rewrite or description the CPU brains wrote for the artist, with the
    -- exact instruction (and its SHA-256), the parameters, the input and the
    -- answer. It is read by the Prompt tab only: no Lab admission reads it, so
    -- an answer reaches a render only when the artist pastes it into a box and
    -- presses Render (tests/lab-prompt.test.mjs holds that line).
    CREATE TABLE IF NOT EXISTS lab_text_runs (
      text_run_id TEXT PRIMARY KEY CHECK (length(text_run_id) = 36),
      task TEXT NOT NULL CHECK (task IN ('rewrite', 'describe-image', 'describe-clip')),
      preset_id TEXT NOT NULL,
      preset_version INTEGER NOT NULL,
      instruction TEXT NOT NULL,
      instruction_sha256 TEXT NOT NULL CHECK (length(instruction_sha256) = 64),
      engine_role TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      model TEXT,
      params_json TEXT NOT NULL CHECK (json_valid(params_json)),
      input_json TEXT NOT NULL CHECK (json_valid(input_json)),
      status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
      output TEXT,
      reasoning TEXT,
      finish_reason TEXT,
      error TEXT,
      duration_ms INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lab_text_runs_created ON lab_text_runs(created_at);

    -- THE WORD TEST'S READINGS (2026-11-21, issue #241, lib/lab/lab-word-readings-store.ts): for each cell Run of a
    -- Word test ladder, what the picture reader listed in its picture (a clip's first, middle and last frames) and
    -- how many faces face_census.py found in each, by the output's digest and the instruction's SHA-256, with the
    -- reader's own record in lab_text_runs. Measured evidence a later change may promote into the Word check, by a
    -- human; nothing reads it to render, and a failed reading is kept with its error until it is read again.
    CREATE TABLE IF NOT EXISTS lab_word_readings (
      ladder_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      instruction_sha256 TEXT NOT NULL CHECK (length(instruction_sha256) = 64),
      output_sha256 TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('read', 'failed')),
      objects_json TEXT NOT NULL CHECK (json_valid(objects_json)),
      faces_json TEXT NOT NULL CHECK (json_valid(faces_json)),
      frames_json TEXT NOT NULL CHECK (json_valid(frames_json)),
      text_run_id TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (ladder_id, run_id, instruction_sha256)
    );
  `);
  db.exec(`
    -- THE LAB FLIGHT RECORD (2026-09-26, lib/lab/lab-flight-recorder-server.ts):
    -- every ComfyUI execution message a Lab Run's prompt produced, frozen, so
    -- its node spans and sampler step times outlive cockpit_trace_events (48 h
    -- or 5,000 rows, and it never stored a step). One row per message, in the
    -- order it arrived (seq, dense from 0, capped at 5,000 a Run). t_ms is on
    -- the named clock; source says who wrote it ('live' as it arrived,
    -- 'trace-backfill' copied from the trace table), and a backfilled row keeps
    -- its trace row's id in source_ref, whose unique index makes the backfill
    -- idempotent. Evidence: nothing here changes a Run or its receipt. clock,
    -- type and source are deliberately unconstrained beyond non-empty, so a
    -- later writer (ComfyUI's own history timestamps) needs no rebuild.
    CREATE TABLE IF NOT EXISTS lab_run_flight_events (
      run_id TEXT NOT NULL CHECK (length(run_id) = 36),
      seq INTEGER NOT NULL CHECK (seq >= 0),
      t_ms INTEGER NOT NULL,
      clock TEXT NOT NULL CHECK (length(trim(clock)) > 0),
      type TEXT NOT NULL CHECK (length(trim(type)) > 0),
      node_id TEXT,
      value REAL,
      max REAL,
      payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
      source TEXT NOT NULL CHECK (length(trim(source)) > 0),
      source_ref TEXT,
      PRIMARY KEY (run_id, seq)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_lab_run_flight_events_source_ref
      ON lab_run_flight_events(run_id, source, source_ref)
      WHERE source_ref IS NOT NULL;

    -- The backfill asks, for every Lab Run in the trace table, whether the live
    -- recorder saw it start: one indexed probe instead of a scan of its rows.
    CREATE INDEX IF NOT EXISTS idx_lab_run_flight_events_type
      ON lab_run_flight_events(run_id, type, source);
  `);
  db.exec(`
    -- THE DIRECTOR TURN TRACE (2026-11-29, lib/director/turn-trace-server.ts):
    -- one row per Director turn (project conversation, first reply, header
    -- chat) with its events in order, for the Director Brain (/director).
    -- Observation only: no route, check, model context or hash reads it. Each
    -- row is inserted "running" when the turn starts and written once when it
    -- answers; bounded to 200 events a turn, pruned to 30 days and the newest
    -- 4,000 turns (every 25th write). It holds no artist or model words.
    CREATE TABLE IF NOT EXISTS director_turn_traces (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      project_id TEXT,
      surface TEXT NOT NULL,
      origin TEXT NOT NULL,
      state TEXT NOT NULL,
      request_id TEXT,
      user_message_id TEXT,
      assistant_message_id TEXT,
      row_json TEXT NOT NULL CHECK (json_valid(row_json)),
      events_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(events_json)),
      bytes INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_director_turn_traces_project ON director_turn_traces(project_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_director_turn_traces_started ON director_turn_traces(started_at);
    CREATE INDEX IF NOT EXISTS idx_director_turn_traces_assistant ON director_turn_traces(assistant_message_id);
    CREATE INDEX IF NOT EXISTS idx_director_turn_traces_user ON director_turn_traces(user_message_id);
  `);
  db.exec(`
    -- THE FLIGHT SEAL (2026-09-27, lib/lab/lab-flight-seal-server.ts): what
    -- ComfyUI itself said about one prompt, read once when it settles and
    -- before anything may restart ComfyUI (the idle return, a memory-policy
    -- switch), because a restart empties both sources: /history's status
    -- messages with ComfyUI's own timestamps, the log ring's model-load and
    -- "Prompt executed in" lines (its 't' is ComfyUI's naive local time, kept
    -- raw beside the UTC it was read as and the offset used), and the torch
    -- allocator series the status polls sampled. One row per prompt (a Lab
    -- Run's and a shot clip's prompt id is its Run id). A 'sealed' row is never
    -- replaced; a 'partial' or 'unavailable' one may be by a later, fuller
    -- read. Evidence: nothing here changes a Run or a receipt.
    CREATE TABLE IF NOT EXISTS lab_run_flight_seals (
      prompt_id TEXT PRIMARY KEY CHECK (length(prompt_id) = 36),
      sealed_at TEXT NOT NULL,
      trigger TEXT NOT NULL CHECK (length(trim(trigger)) > 0),
      outcome TEXT NOT NULL CHECK (outcome IN ('sealed', 'partial', 'unavailable')),
      history_status TEXT,
      history_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(history_json) AND json_type(history_json) = 'array'),
      log_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(log_json) AND json_type(log_json) = 'array'),
      log_offset_minutes INTEGER,
      log_basis TEXT,
      torch_json TEXT CHECK (torch_json IS NULL OR json_valid(torch_json)),
      notes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(notes_json) AND json_type(notes_json) = 'array')
    );

    -- THE SPARK'S OWN MEMORY RECORDS (2026-09-27, lib/system/host-log-import-server.ts),
    -- imported by hand through POST /api/system/host-logs/{memwatch,journal}
    -- before the sampler empties its file or the journal rotates. Machine
    -- records about the owner's box: they stay in this database and are never
    -- part of any export (tests/host-log-import.test.mjs holds which modules
    -- may name these tables). An import is identified by its kind, source name
    -- and the sha256 of the text it read, so a second import of the same text
    -- writes nothing.
    CREATE TABLE IF NOT EXISTS host_log_imports (
      import_id TEXT PRIMARY KEY CHECK (length(import_id) = 36),
      kind TEXT NOT NULL CHECK (kind IN ('memwatch', 'journal')),
      source_name TEXT NOT NULL CHECK (length(trim(source_name)) > 0),
      content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
      imported_at TEXT NOT NULL,
      time_basis TEXT NOT NULL,
      first_at TEXT,
      last_at TEXT,
      lines_total INTEGER NOT NULL CHECK (lines_total >= 0),
      rows_written INTEGER NOT NULL CHECK (rows_written >= 0),
      rows_already_held INTEGER NOT NULL CHECK (rows_already_held >= 0),
      lines_dropped INTEGER NOT NULL CHECK (lines_dropped >= 0),
      lines_refused INTEGER NOT NULL CHECK (lines_refused >= 0),
      provenance TEXT NOT NULL,
      UNIQUE (kind, source_name, content_sha256)
    );

    -- One memwatch line: MiB as the sampler printed them; a NULL process
    -- field was not read (the process was gone mid-sample, or the unit had
    -- no main process and the script printed its default 0).
    CREATE TABLE IF NOT EXISTS host_memwatch_samples (
      source_name TEXT NOT NULL,
      t_ms INTEGER NOT NULL,
      import_id TEXT NOT NULL,
      local_time TEXT NOT NULL,
      mem_available_mb INTEGER NOT NULL,
      swap_free_mb INTEGER NOT NULL,
      comfy_pid INTEGER,
      comfy_rss_mb INTEGER,
      comfy_swap_mb INTEGER,
      note TEXT,
      PRIMARY KEY (source_name, t_ms)
    );

    -- One kept journal line, keyed by its own microsecond stamp, kind and
    -- the digest of its words, so overlapping journal dumps add nothing twice.
    CREATE TABLE IF NOT EXISTS host_journal_events (
      t_us INTEGER NOT NULL,
      kind TEXT NOT NULL,
      message_sha256 TEXT NOT NULL CHECK (length(message_sha256) = 64),
      import_id TEXT NOT NULL,
      stamp TEXT NOT NULL,
      identifier TEXT NOT NULL CHECK (identifier IN ('kernel', 'systemd')),
      pid INTEGER,
      unit TEXT,
      message TEXT NOT NULL,
      PRIMARY KEY (t_us, kind, message_sha256)
    );

    CREATE INDEX IF NOT EXISTS idx_host_memwatch_samples_time
      ON host_memwatch_samples(t_ms);
  `);
  db.exec(`
    -- WHERE A LAB INPUT CAME FROM (2026-09-27, lib/lab/lab-input-origins-store.ts),
    -- when the Lab made the input itself rather than being handed a file: a
    -- frame decoded from a take ("Use this frame": the take's Run, the frame
    -- index, its presentation time and the take's own digest) or a copy of a
    -- character's adopted reference. The input's bytes live in the
    -- content-addressed store under their SHA-256; this row only says how
    -- they got there. One row per (bytes, origin): the same frame saved twice
    -- is one row, and the same bytes from two frames are two. kind is left
    -- open beyond non-empty so a later origin needs no table rebuild.
    CREATE TABLE IF NOT EXISTS lab_input_origins (
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
      origin_key TEXT NOT NULL CHECK (length(trim(origin_key)) > 0),
      kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
      origin_json TEXT NOT NULL CHECK (json_valid(origin_json) AND json_type(origin_json) = 'object'),
      created_at TEXT NOT NULL,
      PRIMARY KEY (sha256, origin_key)
    );

    CREATE INDEX IF NOT EXISTS idx_lab_input_origins_kind
      ON lab_input_origins(kind, created_at);
  `);
  db.exec(`
    -- SUBJECT TRAINING (issue #181, 2026-09-28). A TRAINING SET is the
    -- artist's pick of LTX-drawn material of one subject, with the subject's
    -- trigger as the artist typed it (lib/training/training-set-store.ts).
    -- Every item is bound to the SHA-256 of the bytes the trainer will read,
    -- taken from a Lab take its receipt names and re-hashed when the item was
    -- added and again when a Training Run materialises it. The set's digest
    -- (the dataset hash) is computed from these rows, never stored, so it can
    -- never disagree with them.
    CREATE TABLE IF NOT EXISTS subject_training_sets (
      set_id TEXT PRIMARY KEY CHECK (length(set_id) = 36),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      subject_kind TEXT NOT NULL CHECK (subject_kind IN ('character')),
      subject_id TEXT NOT NULL CHECK (length(trim(subject_id)) > 0),
      subject_name TEXT NOT NULL,
      trigger_word TEXT NOT NULL CHECK (length(trigger_word) > 0 AND trigger_word = trim(trigger_word)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subject_training_set_items (
      item_id TEXT PRIMARY KEY CHECK (length(item_id) = 36),
      set_id TEXT NOT NULL REFERENCES subject_training_sets(set_id),
      position INTEGER NOT NULL CHECK (position >= 1),
      kind TEXT NOT NULL CHECK (kind IN ('take-frame', 'take-clip', 'take-still', 'character-view')),
      source_json TEXT NOT NULL CHECK (json_valid(source_json) AND json_type(source_json) = 'object'),
      bytes_sha256 TEXT NOT NULL CHECK (length(bytes_sha256) = 64),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      extension TEXT NOT NULL CHECK (length(trim(extension)) > 0),
      caption TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('train', 'held-out', 'dropped')),
      dropped_reason TEXT CHECK (
        (role = 'dropped' AND dropped_reason IS NOT NULL AND length(trim(dropped_reason)) > 0)
        OR (role != 'dropped' AND dropped_reason IS NULL)
      ),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (set_id, position),
      UNIQUE (set_id, bytes_sha256)
    );

    CREATE INDEX IF NOT EXISTS idx_subject_training_set_items_set
      ON subject_training_set_items(set_id, position);

    -- A TRAINING RUN (lib/training/training-run-store.ts): one adapter being
    -- trained from one frozen snapshot of a set under one versioned recipe.
    -- manifest_json is that snapshot (every item's bytes, caption and role in
    -- order) and set_digest is its digest; both are written once, at enqueue.
    -- Each GPU attempt at it (the first start, each resume) is a cockpit_jobs
    -- row of kind 'training' whose resource_id is this run_id. record_json is
    -- the Training Run record the GPU worker writes: provenance, attempts,
    -- every checkpoint's SHA-256 and key check, memory, the log's path.
    CREATE TABLE IF NOT EXISTS subject_training_runs (
      run_id TEXT PRIMARY KEY CHECK (length(run_id) = 36),
      set_id TEXT NOT NULL REFERENCES subject_training_sets(set_id),
      set_digest TEXT NOT NULL CHECK (length(set_digest) = 64),
      manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json) AND json_type(manifest_json) = 'object'),
      subject_id TEXT NOT NULL,
      subject_name TEXT NOT NULL,
      trigger_word TEXT NOT NULL,
      recipe_id TEXT NOT NULL,
      recipe_version INTEGER NOT NULL,
      recipe_digest TEXT NOT NULL CHECK (length(recipe_digest) = 64),
      recipe_json TEXT NOT NULL CHECK (json_valid(recipe_json) AND json_type(recipe_json) = 'object'),
      backend_id TEXT NOT NULL,
      run_dir TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'stopped', 'succeeded', 'failed')),
      record_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(record_json) AND json_type(record_json) = 'object'),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_subject_training_runs_created
      ON subject_training_runs(created_at);

    -- One training Run on the ledger at a time, across every set: it holds the
    -- whole GPU pool for hours, and a second one could only queue behind it.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_training
      ON cockpit_jobs(kind)
      WHERE kind = 'training' AND status IN ('queued', 'claimed', 'running');
    -- THE ADAPTER REGISTRY (2026-09-28, #181 Phase 3, lib/adapters/adapter-store.ts):
    -- one row per registered LoRA file, keyed by its own SHA-256, which also
    -- names its content-addressed copy (loras/cockpit/<sha256>.safetensors).
    -- Only POST /api/adapters/import inserts; only the state route updates,
    -- and only the state columns: the identity, the trigger and the evidence
    -- read at import never change (a different trigger is different training,
    -- so different bytes), and revoked is terminal. Nothing deletes a row: an
    -- old receipt's adapter stays explained.
    CREATE TABLE IF NOT EXISTS adapters (
      sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      locator TEXT NOT NULL UNIQUE CHECK (locator = 'loras/cockpit/' || sha256 || '.safetensors'),
      subject TEXT NOT NULL CHECK (length(trim(subject)) > 0),
      engine_family TEXT NOT NULL CHECK (length(trim(engine_family)) > 0),
      base_sha256 TEXT NOT NULL CHECK (length(base_sha256) = 64),
      trigger_word TEXT NOT NULL CHECK (length(trigger_word) > 0),
      licence TEXT NOT NULL CHECK (length(trim(licence)) > 0),
      state TEXT NOT NULL CHECK (state IN ('candidate', 'available', 'retired', 'revoked')),
      state_reason TEXT,
      state_changed_at TEXT NOT NULL,
      record_json TEXT NOT NULL CHECK (json_valid(record_json) AND json_type(record_json) = 'object'),
      imported_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_adapters_state
      ON adapters(state, imported_at);

    DROP TRIGGER IF EXISTS adapters_identity_immutable;
    CREATE TRIGGER adapters_identity_immutable
    BEFORE UPDATE ON adapters
    WHEN NEW.sha256 IS NOT OLD.sha256
      OR NEW.byte_length IS NOT OLD.byte_length
      OR NEW.locator IS NOT OLD.locator
      OR NEW.subject IS NOT OLD.subject
      OR NEW.engine_family IS NOT OLD.engine_family
      OR NEW.base_sha256 IS NOT OLD.base_sha256
      OR NEW.trigger_word IS NOT OLD.trigger_word
      OR NEW.licence IS NOT OLD.licence
      OR NEW.record_json IS NOT OLD.record_json
      OR NEW.imported_at IS NOT OLD.imported_at
    BEGIN
      SELECT RAISE(ABORT, 'ADAPTER_IDENTITY_IMMUTABLE');
    END;

    DROP TRIGGER IF EXISTS adapters_revoked_terminal;
    CREATE TRIGGER adapters_revoked_terminal
    BEFORE UPDATE ON adapters
    WHEN OLD.state = 'revoked' AND NEW.state IS NOT 'revoked'
    BEGIN
      SELECT RAISE(ABORT, 'ADAPTER_REVOKED_TERMINAL');
    END;

    DROP TRIGGER IF EXISTS adapters_no_delete;
    CREATE TRIGGER adapters_no_delete
    BEFORE DELETE ON adapters
    BEGIN
      SELECT RAISE(ABORT, 'ADAPTER_ROWS_ARE_EVIDENCE');
    END;
  `);
  // THE TRAINING STUDIO'S ADDITIONS (2026-09-28, #181, revision 2026092804).
  // Every one is nullable, so a row written before them reads as "none": a run
  // with no preview plan draws no previews, a set with no brief has none, an
  // item with no lineage was added before lineage was derived.
  for (const [table, col] of [
    ["subject_training_runs", "preview_plan_json TEXT CHECK (preview_plan_json IS NULL OR (json_valid(preview_plan_json) AND json_type(preview_plan_json) = 'object'))"],
    ["subject_training_runs", "preview_plan_digest TEXT CHECK (preview_plan_digest IS NULL OR length(preview_plan_digest) = 64)"],
    ["subject_training_sets", "brief_json TEXT CHECK (brief_json IS NULL OR (json_valid(brief_json) AND json_type(brief_json) = 'object'))"],
    ["subject_training_set_items", "why TEXT CHECK (why IS NULL OR length(why) <= 200)"],
    ["subject_training_set_items", "tags_json TEXT CHECK (tags_json IS NULL OR (json_valid(tags_json) AND json_type(tags_json) = 'object'))"],
    ["subject_training_set_items", "lineage_json TEXT CHECK (lineage_json IS NULL OR (json_valid(lineage_json) AND json_type(lineage_json) = 'object'))"],
  ] as const) {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  // After the columns above, so a table made before them is rebuilt WITH them (revision 2026092901).
  migrateTrainingItemKindCheck(db);
  db.exec(`
    -- The short guarded LTX admission phase owns the same shot key as queued
    -- render-stage/chain work, so another HTTP reader cannot reserve a second
    -- Run while receipt + db.json ownership are being composed.
    DROP INDEX IF EXISTS idx_cockpit_jobs_one_active_render_per_shot;
    CREATE UNIQUE INDEX idx_cockpit_jobs_one_active_render_per_shot
      ON cockpit_jobs(project_id, shot_id)
      WHERE status IN ('admitting', 'queued', 'claimed', 'running')
        AND (
          kind IN ('render-stage', 'render-chain')
          OR (kind = 'workflow-package' AND resource_type = 'project-keyframe')
        )
        AND shot_id IS NOT NULL;

    -- Library resources are globally keyed by type + id. Project keyframes are
    -- instead keyed by project + Shot through the active-Shot index above;
    -- imported/copied projects may legitimately reuse a Shot id.
    DROP INDEX IF EXISTS idx_cockpit_jobs_one_active_workflow_package_per_resource;
    CREATE UNIQUE INDEX idx_cockpit_jobs_one_active_workflow_package_per_resource
      ON cockpit_jobs(resource_type, resource_id)
      WHERE kind = 'workflow-package'
        AND status IN ('admitting', 'queued', 'claimed', 'running')
        AND resource_type IS NOT NULL
        AND resource_id IS NOT NULL
        AND resource_type != 'project-keyframe';

    CREATE INDEX IF NOT EXISTS idx_cockpit_jobs_workflow_package_resource
      ON cockpit_jobs(kind, resource_type, resource_id, updated_at);

    CREATE INDEX IF NOT EXISTS idx_cockpit_jobs_workflow_package_project_resource
      ON cockpit_jobs(
        kind,
        project_id,
        shot_id,
        stage,
        resource_type,
        resource_id,
        updated_at
      );

    -- Created only after the additive resource columns above exist, so an old
    -- cockpit_jobs table can migrate without referencing not-yet-added fields.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_character_description
      ON cockpit_jobs(kind, resource_type, resource_id)
      WHERE status IN ('queued', 'claimed', 'running')
        AND kind = 'character-description'
        AND resource_type = 'character'
        AND resource_id IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_scene_builder_analysis
      ON cockpit_jobs(project_id, kind)
      WHERE status IN ('queued', 'claimed', 'running')
        AND kind = 'scene-builder-analysis';

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_scene_builder_shot_plan
      ON cockpit_jobs(project_id, resource_id)
      WHERE status IN ('queued', 'claimed', 'running')
        AND kind = 'scene-builder-shot-plan'
        AND resource_type = 'scene-builder-shot-plan'
        AND resource_id IS NOT NULL;

    -- OR REPLACE must not turn the shared active-Shot index into an ownership
    -- deletion primitive. This guard is independent of receipt presence and
    -- covers both insertion orders across package, stage, and chain Runs.
    DROP TRIGGER IF EXISTS active_shot_runs_reject_replacement;
    CREATE TRIGGER active_shot_runs_reject_replacement
    BEFORE INSERT ON cockpit_jobs
    WHEN NEW.status IN ('admitting', 'queued', 'claimed', 'running')
      AND NEW.shot_id IS NOT NULL
      AND (
        NEW.kind IN ('render-stage', 'render-chain')
        OR (
          NEW.kind = 'workflow-package'
          AND NEW.resource_type IN ('project-keyframe', 'ltx-clip-candidate')
        )
      )
      AND EXISTS (
        SELECT 1 FROM cockpit_jobs AS existing
        WHERE existing.status IN ('admitting', 'queued', 'claimed', 'running')
          AND existing.project_id = NEW.project_id
          AND existing.shot_id = NEW.shot_id
          AND (
            existing.kind IN ('render-stage', 'render-chain')
            OR (
              existing.kind = 'workflow-package'
              AND existing.resource_type IN ('project-keyframe', 'ltx-clip-candidate')
            )
          )
      )
    BEGIN
      SELECT RAISE(ABORT, 'an active Run already owns this Shot');
    END;

    DROP TRIGGER IF EXISTS active_shot_runs_reject_update_replacement;
    CREATE TRIGGER active_shot_runs_reject_update_replacement
    BEFORE UPDATE ON cockpit_jobs
    WHEN NEW.status IN ('admitting', 'queued', 'claimed', 'running')
      AND NEW.shot_id IS NOT NULL
      AND (
        NEW.kind IN ('render-stage', 'render-chain')
        OR (
          NEW.kind = 'workflow-package'
          AND NEW.resource_type IN ('project-keyframe', 'ltx-clip-candidate')
        )
      )
      AND EXISTS (
        SELECT 1 FROM cockpit_jobs AS existing
        WHERE existing.rowid != OLD.rowid
          AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
          AND existing.project_id = NEW.project_id
          AND existing.shot_id = NEW.shot_id
          AND (
            existing.kind IN ('render-stage', 'render-chain')
            OR (
              existing.kind = 'workflow-package'
              AND existing.resource_type IN ('project-keyframe', 'ltx-clip-candidate')
            )
          )
      )
    BEGIN
      SELECT RAISE(ABORT, 'an active Run already owns this Shot');
    END;

    -- admitting reserves an exact resource while receipt/source ownership is
    -- established, but it is deliberately not a worker-claimable state.
    -- Project Style Proofs are project-scoped without claiming a Shot. LTX clip
    -- candidates are project+Shot clip-scoped and own exactly one generated
    -- candidate resource. Storyboard panels are project-scoped and claim no
    -- Shot either: a panel is a PLANNING record and has no legal stage, so it
    -- takes the Style Proof shape plus a check that the payload panelId is the
    -- resource it claims. Every other non-keyframe package remains
    -- library-scoped, because the ELSE branch below demands the library
    -- sentinel. A project-scoped resource type that forgets to add a branch
    -- here is ABORTED at the database rather than failing somewhere legible.
    DROP TRIGGER IF EXISTS workflow_package_runs_validate_insert;
    CREATE TRIGGER workflow_package_runs_validate_insert
    BEFORE INSERT ON cockpit_jobs
    WHEN NEW.kind = 'workflow-package' AND (
      NEW.job_class != 'gpu'
      OR NEW.status != 'admitting'
      OR typeof(NEW.resource_type) != 'text'
      OR length(trim(NEW.resource_type)) = 0
      OR typeof(NEW.resource_id) != 'text'
      OR length(trim(NEW.resource_id)) = 0
      OR CASE
        WHEN json_valid(NEW.payload_json) THEN json_type(NEW.payload_json) != 'object'
        ELSE 1
      END
      OR CASE
        WHEN NEW.resource_type = 'project-keyframe' THEN (
          typeof(NEW.project_id) != 'text'
          OR length(trim(NEW.project_id)) = 0
          OR NEW.project_id = '__library__'
          OR typeof(NEW.shot_id) != 'text'
          OR length(trim(NEW.shot_id)) = 0
          OR NEW.stage IS NOT 'keyframe'
          OR NEW.resource_id IS NOT NEW.shot_id
          OR json_extract(NEW.payload_json, '$.resource.type') IS NOT NEW.resource_type
          OR json_extract(NEW.payload_json, '$.resource.id') IS NOT NEW.resource_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.projectId'
          ) IS NOT NEW.project_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.shotId'
          ) IS NOT NEW.shot_id
        )
        WHEN NEW.resource_type = 'project-style-proof' THEN (
          typeof(NEW.project_id) != 'text'
          OR length(trim(NEW.project_id)) = 0
          OR NEW.project_id = '__library__'
          OR NEW.shot_id IS NOT NULL
          OR NEW.stage IS NOT NULL
          OR json_extract(NEW.payload_json, '$.resource.type') IS NOT NEW.resource_type
          OR json_extract(NEW.payload_json, '$.resource.id') IS NOT NEW.resource_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.projectId'
          ) IS NOT NEW.project_id
        )
        WHEN NEW.resource_type = 'storyboard-panel' THEN (
          typeof(NEW.project_id) != 'text'
          OR length(trim(NEW.project_id)) = 0
          OR NEW.project_id = '__library__'
          OR NEW.shot_id IS NOT NULL
          OR NEW.stage IS NOT NULL
          OR json_extract(NEW.payload_json, '$.resource.type') IS NOT NEW.resource_type
          OR json_extract(NEW.payload_json, '$.resource.id') IS NOT NEW.resource_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.projectId'
          ) IS NOT NEW.project_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.panelId'
          ) IS NOT NEW.resource_id
        )
        WHEN NEW.resource_type = 'storyboard-concept' THEN (
          typeof(NEW.project_id) != 'text'
          OR length(trim(NEW.project_id)) = 0
          OR NEW.project_id = '__library__'
          OR NEW.shot_id IS NOT NULL
          OR NEW.stage IS NOT NULL
          OR json_extract(NEW.payload_json, '$.resource.type') IS NOT NEW.resource_type
          OR json_extract(NEW.payload_json, '$.resource.id') IS NOT NEW.resource_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.projectId'
          ) IS NOT NEW.project_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.conceptId'
          ) IS NOT NEW.resource_id
        )
        WHEN NEW.resource_type = 'ltx-clip-candidate' THEN (
          typeof(NEW.project_id) != 'text'
          OR length(trim(NEW.project_id)) = 0
          OR NEW.project_id = '__library__'
          OR typeof(NEW.shot_id) != 'text'
          OR length(trim(NEW.shot_id)) = 0
          OR NEW.stage IS NOT 'clip'
          OR json_extract(NEW.payload_json, '$.resource.type') IS NOT NEW.resource_type
          OR json_extract(NEW.payload_json, '$.resource.id') IS NOT NEW.resource_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.projectId'
          ) IS NOT NEW.project_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.shotId'
          ) IS NOT NEW.shot_id
          OR json_extract(
            NEW.payload_json,
            '$.resource.sourceSnapshot.candidateId'
          ) IS NOT NEW.resource_id
        )
        ELSE (
          NEW.project_id IS NOT '__library__'
          OR NEW.shot_id IS NOT NULL
          OR NEW.stage IS NOT NULL
        )
      END
    )
    BEGIN
      SELECT RAISE(ABORT, 'malformed Workflow Package Run admission');
    END;

    DROP TRIGGER IF EXISTS cockpit_jobs_reject_foreign_admitting_status;
    CREATE TRIGGER cockpit_jobs_reject_foreign_admitting_status
    BEFORE INSERT ON cockpit_jobs
    WHEN NEW.status = 'admitting' AND CASE
      WHEN NEW.kind = 'workflow-package' THEN 0
      WHEN NEW.kind = 'render-stage'
        AND NEW.stage = 'clip'
        AND json_valid(NEW.payload_json)
        AND json_extract(NEW.payload_json, '$.lane') = 'ltx-template-reference'
      THEN 0
      ELSE 1
    END
    BEGIN
      SELECT RAISE(ABORT, 'admitting is reserved for guarded GPU Run admission');
    END;

    DROP TRIGGER IF EXISTS cockpit_jobs_reject_foreign_admitting_update;
    CREATE TRIGGER cockpit_jobs_reject_foreign_admitting_update
    BEFORE UPDATE OF kind, status ON cockpit_jobs
    WHEN NEW.status = 'admitting' AND CASE
      WHEN NEW.kind = 'workflow-package' THEN 0
      WHEN NEW.kind = 'render-stage'
        AND NEW.stage = 'clip'
        AND json_valid(NEW.payload_json)
        AND json_extract(NEW.payload_json, '$.lane') = 'ltx-template-reference'
      THEN 0
      ELSE 1
    END
    BEGIN
      SELECT RAISE(ABORT, 'admitting is reserved for guarded GPU Run admission');
    END;

    DROP TRIGGER IF EXISTS ltx_reference_runs_validate_admitting_insert;
    CREATE TRIGGER ltx_reference_runs_validate_admitting_insert
    BEFORE INSERT ON cockpit_jobs
    WHEN NEW.kind = 'render-stage' AND NEW.status = 'admitting' AND (
      NEW.job_class != 'gpu'
      OR NEW.stage != 'clip'
      OR typeof(NEW.project_id) != 'text'
      OR length(trim(NEW.project_id)) = 0
      OR typeof(NEW.shot_id) != 'text'
      OR length(trim(NEW.shot_id)) = 0
      OR CASE
        WHEN json_valid(NEW.payload_json) THEN (
          json_type(NEW.payload_json) != 'object'
          OR json_extract(NEW.payload_json, '$.lane') IS NOT 'ltx-template-reference'
          OR json_extract(NEW.payload_json, '$.referenceSnapshot.version') IS NOT 3
          OR json_extract(
            NEW.payload_json,
            '$.referenceSnapshot.intent.runEvidence.currentInputs.run.runId'
          ) IS NOT NEW.id
          OR json_extract(
            NEW.payload_json,
            '$.referenceSnapshot.intent.runEvidence.currentInputs.run.projectId'
          ) IS NOT NEW.project_id
          OR json_extract(
            NEW.payload_json,
            '$.referenceSnapshot.intent.runEvidence.currentInputs.run.shotId'
          ) IS NOT NEW.shot_id
        )
        ELSE 1
      END
    )
    BEGIN
      SELECT RAISE(ABORT, 'malformed LTX reference Run admission');
    END;

    -- Direct SQL cannot evade the v3-only admission contract by creating a
    -- generic row first and changing it into admitting afterward. Existing
    -- legacy-v2 Runs remain recoverable because their next transition leaves
    -- admitting rather than entering it.
    DROP TRIGGER IF EXISTS ltx_reference_runs_validate_admitting_update;
    CREATE TRIGGER ltx_reference_runs_validate_admitting_update
    BEFORE UPDATE OF kind, job_class, status, project_id, shot_id, stage, payload_json
      ON cockpit_jobs
    WHEN NEW.kind = 'render-stage' AND NEW.status = 'admitting' AND (
      NEW.job_class != 'gpu'
      OR NEW.stage != 'clip'
      OR typeof(NEW.project_id) != 'text'
      OR length(trim(NEW.project_id)) = 0
      OR typeof(NEW.shot_id) != 'text'
      OR length(trim(NEW.shot_id)) = 0
      OR CASE
        WHEN json_valid(NEW.payload_json) THEN (
          json_type(NEW.payload_json) != 'object'
          OR json_extract(NEW.payload_json, '$.lane') IS NOT 'ltx-template-reference'
          OR json_extract(NEW.payload_json, '$.referenceSnapshot.version') IS NOT 3
          OR json_extract(
            NEW.payload_json,
            '$.referenceSnapshot.intent.runEvidence.currentInputs.run.runId'
          ) IS NOT NEW.id
          OR json_extract(
            NEW.payload_json,
            '$.referenceSnapshot.intent.runEvidence.currentInputs.run.projectId'
          ) IS NOT NEW.project_id
          OR json_extract(
            NEW.payload_json,
            '$.referenceSnapshot.intent.runEvidence.currentInputs.run.shotId'
          ) IS NOT NEW.shot_id
        )
        ELSE 1
      END
    )
    BEGIN
      SELECT RAISE(ABORT, 'malformed LTX reference Run admission');
    END;

    DROP TRIGGER IF EXISTS ltx_reference_runs_reject_admitting_identity_update;
    CREATE TRIGGER ltx_reference_runs_reject_admitting_identity_update
    BEFORE UPDATE OF id, kind, job_class, project_id, shot_id, stage,
      parent_id, payload_json, created_at ON cockpit_jobs
    WHEN OLD.kind = 'render-stage'
      AND OLD.status = 'admitting'
      AND json_valid(OLD.payload_json)
      AND json_extract(OLD.payload_json, '$.lane') = 'ltx-template-reference'
      AND (
        NEW.id IS NOT OLD.id
        OR NEW.kind IS NOT OLD.kind
        OR NEW.job_class IS NOT OLD.job_class
        OR NEW.project_id IS NOT OLD.project_id
        OR NEW.shot_id IS NOT OLD.shot_id
        OR NEW.stage IS NOT OLD.stage
        OR NEW.parent_id IS NOT OLD.parent_id
        OR NEW.payload_json IS NOT OLD.payload_json
        OR NEW.created_at IS NOT OLD.created_at
      )
    BEGIN
      SELECT RAISE(ABORT, 'LTX reference admission identity and payload are immutable');
    END;

    DROP TRIGGER IF EXISTS ltx_reference_runs_validate_shot_claim;
    CREATE TRIGGER ltx_reference_runs_validate_shot_claim
    BEFORE UPDATE OF result_json ON cockpit_jobs
    WHEN OLD.kind = 'render-stage'
      AND OLD.status = 'admitting'
      AND json_valid(OLD.payload_json)
      AND json_extract(OLD.payload_json, '$.lane') = 'ltx-template-reference'
      AND json_type(NEW.result_json, '$.ltxReferenceShotClaim') IS NOT NULL
      AND (
        json_type(NEW.result_json, '$.ltxReferenceShotClaim') != 'object'
        OR json_extract(NEW.result_json, '$.ltxReferenceShotClaim.runId') IS NOT OLD.id
        OR json_extract(NEW.result_json, '$.ltxReferenceShotClaim.projectId') IS NOT OLD.project_id
        OR json_extract(NEW.result_json, '$.ltxReferenceShotClaim.shotId') IS NOT OLD.shot_id
      )
    BEGIN
      SELECT RAISE(ABORT, 'malformed LTX reference shot-claim proof');
    END;

    DROP TRIGGER IF EXISTS ltx_reference_runs_reject_shot_claim_rewrite;
    CREATE TRIGGER ltx_reference_runs_reject_shot_claim_rewrite
    BEFORE UPDATE OF result_json ON cockpit_jobs
    WHEN OLD.kind = 'render-stage'
      AND OLD.status = 'admitting'
      AND json_valid(OLD.payload_json)
      AND json_extract(OLD.payload_json, '$.lane') = 'ltx-template-reference'
      AND json_type(OLD.result_json, '$.ltxReferenceShotClaim') IS NOT NULL
      AND json_extract(NEW.result_json, '$.ltxReferenceShotClaim')
        IS NOT json_extract(OLD.result_json, '$.ltxReferenceShotClaim')
    BEGIN
      SELECT RAISE(ABORT, 'LTX reference shot-claim proof is immutable');
    END;

    -- Package identity and compiled admission payload never change in place,
    -- including before receipt evidence has been initialized. Lifecycle fields
    -- remain mutable through the exact admission/worker transitions.
    DROP TRIGGER IF EXISTS workflow_package_runs_reject_identity_update;
    CREATE TRIGGER workflow_package_runs_reject_identity_update
    BEFORE UPDATE OF id, kind, job_class, project_id, resource_type, resource_id,
      shot_id, stage, parent_id, mode, payload_json, created_at ON cockpit_jobs
    WHEN (OLD.kind = 'workflow-package' OR NEW.kind = 'workflow-package') AND (
      NEW.id IS NOT OLD.id
      OR NEW.kind IS NOT OLD.kind
      OR NEW.job_class IS NOT OLD.job_class
      OR NEW.project_id IS NOT OLD.project_id
      OR NEW.resource_type IS NOT OLD.resource_type
      OR NEW.resource_id IS NOT OLD.resource_id
      OR NEW.shot_id IS NOT OLD.shot_id
      OR NEW.stage IS NOT OLD.stage
      OR NEW.parent_id IS NOT OLD.parent_id
      OR NEW.mode IS NOT OLD.mode
      OR NEW.payload_json IS NOT OLD.payload_json
      OR NEW.created_at IS NOT OLD.created_at
    )
    BEGIN
      SELECT RAISE(ABORT, 'Workflow Package Run identity and payload are immutable');
    END;

    -- SQLite REPLACE can otherwise delete an unreceipted admitting owner before
    -- the partial unique index resolves the collision.
    DROP TRIGGER IF EXISTS workflow_package_runs_reject_replacement;
    CREATE TRIGGER workflow_package_runs_reject_replacement
    BEFORE INSERT ON cockpit_jobs
    WHEN NEW.kind = 'workflow-package' AND EXISTS (
      SELECT 1 FROM cockpit_jobs AS existing
      WHERE existing.id = NEW.id
         OR (
           NEW.status IN ('admitting', 'queued', 'claimed', 'running')
           AND existing.kind = 'workflow-package'
           AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
           AND existing.resource_type = NEW.resource_type
           AND existing.resource_id = NEW.resource_id
           AND (
             NEW.resource_type != 'project-keyframe'
             OR (
               existing.project_id = NEW.project_id
               AND existing.shot_id = NEW.shot_id
             )
           )
         )
    )
    BEGIN
      SELECT RAISE(ABORT, 'an active Workflow Package Run already owns this resource');
    END;
  `);
  // Additive compatibility for databases opened by an earlier development
  // build of the receipt ledger before the per-event version became explicit.
  try {
    db.exec(
      "ALTER TABLE generation_receipt_events ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1",
    );
  } catch {
    /* column already exists */
  }
  // Existing development databases predate the strict table CHECK clauses,
  // and CREATE TABLE IF NOT EXISTS cannot retrofit them. Recreate an equivalent
  // insert gate after the additive schema_version migration so old and fresh
  // databases enforce the same evidence shape.
  db.exec(`
    -- Earlier development builds protected only cockpit_jobs.id. Recreate the
    -- guard so an existing database cannot silently retain the narrower Run
    -- identity contract. Lifecycle state remains mutable; provenance identity
    -- does not after the first receipt event exists.
    DROP TRIGGER IF EXISTS generation_receipt_runs_reject_id_update;
    CREATE TRIGGER generation_receipt_runs_reject_id_update
    BEFORE UPDATE OF id, kind, job_class, project_id, resource_type, resource_id,
      shot_id, stage, parent_id, mode, payload_json, created_at ON cockpit_jobs
    WHEN (
      NEW.id IS NOT OLD.id
      OR NEW.kind IS NOT OLD.kind
      OR NEW.job_class IS NOT OLD.job_class
      OR NEW.project_id IS NOT OLD.project_id
      OR NEW.resource_type IS NOT OLD.resource_type
      OR NEW.resource_id IS NOT OLD.resource_id
      OR NEW.shot_id IS NOT OLD.shot_id
      OR NEW.stage IS NOT OLD.stage
      OR NEW.parent_id IS NOT OLD.parent_id
      OR NEW.mode IS NOT OLD.mode
      OR NEW.payload_json IS NOT OLD.payload_json
      OR NEW.created_at IS NOT OLD.created_at
    ) AND EXISTS (
      SELECT 1 FROM generation_receipt_events WHERE run_id = OLD.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only');
    END;

    -- Recreate the REPLACE guards after the additive resource columns exist.
    -- Resource identity participates in the same receipt-bound Run identity as
    -- project/shot identity, including partial-index collision victims.
    DROP TRIGGER IF EXISTS generation_receipt_runs_reject_replacement;
    CREATE TRIGGER generation_receipt_runs_reject_replacement
    BEFORE INSERT ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1
      FROM cockpit_jobs AS existing
      JOIN generation_receipt_events AS receipt ON receipt.run_id = existing.id
      WHERE existing.id = NEW.id
         OR (
           NEW.status IN ('queued', 'claimed', 'running')
           AND NEW.kind IN ('render-batch', 'audio-separation')
           AND existing.status IN ('queued', 'claimed', 'running')
           AND existing.kind = NEW.kind
           AND existing.project_id = NEW.project_id
         )
         OR (
           NEW.status IN ('admitting', 'queued', 'claimed', 'running')
           AND NEW.kind IN ('render-stage', 'render-chain')
           AND NEW.shot_id IS NOT NULL
           AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
           AND existing.kind IN ('render-stage', 'render-chain')
           AND existing.project_id = NEW.project_id
           AND existing.shot_id = NEW.shot_id
         )
         OR (
           NEW.status IN ('admitting', 'queued', 'claimed', 'running')
           AND NEW.kind = 'workflow-package'
           AND NEW.resource_type IS NOT NULL
           AND NEW.resource_id IS NOT NULL
           AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
           AND existing.kind = 'workflow-package'
           AND existing.resource_type = NEW.resource_type
           AND existing.resource_id = NEW.resource_id
           AND (
             NEW.resource_type != 'project-keyframe'
             OR (
               existing.project_id = NEW.project_id
               AND existing.shot_id = NEW.shot_id
             )
           )
         )
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only; replacement rejected');
    END;

    DROP TRIGGER IF EXISTS generation_receipt_runs_reject_update_replacement;
    CREATE TRIGGER generation_receipt_runs_reject_update_replacement
    BEFORE UPDATE ON cockpit_jobs
    WHEN EXISTS (
      SELECT 1
      FROM cockpit_jobs AS existing
      JOIN generation_receipt_events AS receipt ON receipt.run_id = existing.id
      WHERE existing.rowid != OLD.rowid
        AND (
          existing.id = NEW.id
          OR (
            NEW.status IN ('queued', 'claimed', 'running')
            AND NEW.kind IN ('render-batch', 'audio-separation')
            AND existing.status IN ('queued', 'claimed', 'running')
            AND existing.kind = NEW.kind
            AND existing.project_id = NEW.project_id
          )
          OR (
            NEW.status IN ('admitting', 'queued', 'claimed', 'running')
            AND NEW.kind IN ('render-stage', 'render-chain')
            AND NEW.shot_id IS NOT NULL
            AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
            AND existing.kind IN ('render-stage', 'render-chain')
            AND existing.project_id = NEW.project_id
            AND existing.shot_id = NEW.shot_id
          )
          OR (
            NEW.status IN ('admitting', 'queued', 'claimed', 'running')
            AND NEW.kind = 'workflow-package'
            AND NEW.resource_type IS NOT NULL
            AND NEW.resource_id IS NOT NULL
            AND existing.status IN ('admitting', 'queued', 'claimed', 'running')
            AND existing.kind = 'workflow-package'
            AND existing.resource_type = NEW.resource_type
            AND existing.resource_id = NEW.resource_id
            AND (
              NEW.resource_type != 'project-keyframe'
              OR (
                existing.project_id = NEW.project_id
                AND existing.shot_id = NEW.shot_id
              )
            )
          )
        )
    )
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only; replacement rejected');
    END;

    DROP TRIGGER IF EXISTS generation_receipt_events_validate_insert;
    CREATE TRIGGER generation_receipt_events_validate_insert
    BEFORE INSERT ON generation_receipt_events
    WHEN typeof(NEW.schema_version) != 'integer'
      OR NEW.schema_version < 1
      OR typeof(NEW.event_id) != 'text'
      OR length(NEW.event_id) != 64
      OR NEW.event_id GLOB '*[^0-9a-f]*'
      OR typeof(NEW.event_key) != 'text'
      OR length(trim(NEW.event_key)) = 0
      OR typeof(NEW.run_id) != 'text'
      OR length(trim(NEW.run_id)) = 0
      OR typeof(NEW.evidence_epoch) != 'text'
      OR length(trim(NEW.evidence_epoch)) = 0
      OR NEW.link NOT IN (
        'intent', 'workflow-package', 'declared-bindings', 'submitted-graph',
        'executed-graph', 'input-artifact', 'output-artifact', 'measurements',
        'human-verdict'
      )
      OR NEW.state NOT IN ('present', 'missing', 'not-applicable', 'failed', 'not-run')
      OR typeof(NEW.payload_sha256) != 'text'
      OR length(NEW.payload_sha256) != 64
      OR NEW.payload_sha256 GLOB '*[^0-9a-f]*'
      OR typeof(NEW.payload_json) != 'text'
      OR NOT json_valid(NEW.payload_json)
      OR CASE
        WHEN json_valid(NEW.payload_json) AND NEW.state IN ('present', 'failed')
          THEN json_type(NEW.payload_json) = 'null'
        ELSE 0
      END
      OR typeof(NEW.recorded_at) != 'text'
      OR length(trim(NEW.recorded_at)) = 0
    BEGIN
      SELECT RAISE(ABORT, 'malformed generation receipt event');
    END;

    DROP TRIGGER IF EXISTS generation_receipt_events_require_run;
    CREATE TRIGGER generation_receipt_events_require_run
    BEFORE INSERT ON generation_receipt_events
    WHEN NOT EXISTS (SELECT 1 FROM cockpit_jobs WHERE id = NEW.run_id)
    BEGIN
      SELECT RAISE(ABORT, 'generation receipt evidence requires an existing Run');
    END;
  `);
}

function registerEvidenceValidators(db: SqliteDatabase): void {
  db.function("zb_forensic_record_valid", (table, json, digest) => {
    const parsers: Record<string, (value: unknown) => unknown> = {
      forensic_cases: parseForensicCase, forensic_evidence: parseEvidenceItem,
      forensic_experiments: parseExperimentSpec, forensic_attempts: parseExperimentAttempt,
      forensic_derivations: parseDerivation, forensic_receipts: parseForensicReceipt,
      forensic_audit: parseForensicAudit,
      forensic_camera_admissions: parseGeneratorCameraAdmission,
      forensic_camera_datasets: parseGeneratorSpatialDataset,
      forensic_oracle_reconciliations: parseOracleReconciliationAuthority,
      forensic_oracle_stage_bindings: parseOracleStageAuthorityBinding,
    };
    if (typeof table !== "string" || typeof json !== "string" || typeof digest !== "string" || !parsers[table]) return 0;
    try { const value = JSON.parse(json); parsers[table](value); return forensicHash(value) === digest ? 1 : 0; } catch { return 0; }
  });
  db.function("zb_generator_camera_dataset_join_valid", (dataset, admission) => {
    if (typeof dataset !== "string" || typeof admission !== "string") return 0;
    try { validateDatasetAdmissionJoin(JSON.parse(dataset), JSON.parse(admission)); return 1; } catch { return 0; }
  });
  db.function("zb_oracle_reconciliation_intent", value => {
    try { return typeof value === "string" ? semanticOracleReconciliationCandidateSha256(JSON.parse(value)) : null; } catch { return null; }
  });
  db.function("zb_oracle_stage_key", (value, logical) => {
    try { const b = parseOracleStageAuthorityBinding(JSON.parse(String(value))); return logical === 1 ? oracleReconciliationLogicalStageKey(b) : oracleReconciliationStageKey(b); } catch { return null; }
  });
  db.function("zb_oracle_stage_ordinal", value => {
    try { const b = parseOracleStageAuthorityBinding(JSON.parse(String(value))); return ORACLE_RECONCILIATION_SUFFIX.findIndex(t => canonicalForensicJson(t) === canonicalForensicJson(b.stage)); } catch { return -1; }
  });
  db.function("zb_oracle_spec_stage_key", value => { try { return oracleStoredSpecLogicalStageKey(JSON.parse(String(value))); } catch { return null; } });
  db.function("zb_oracle_stage_receipt", (binding, authority, receipt) => {
    try { validateOracleStageReceiptCitation(JSON.parse(String(binding)), JSON.parse(String(authority)), JSON.parse(String(receipt))); return 1; } catch { return 0; }
  });
  db.function("zb_oracle_child_lineage", (binding, authority, spec, attempt, parentReceipt, parentSpec, parentBinding) => {
    try { const parse = (v: unknown) => v === null ? undefined : JSON.parse(String(v)); validateOracleReconciliationChild({ binding: parse(binding), authority: parse(authority), spec: parse(spec), attempt: parse(attempt), parentReceipt: parse(parentReceipt), parentSpec: parse(parentSpec), parentBinding: parse(parentBinding) }); return 1; } catch { return 0; }
  });
  db.function("zb_oracle_subject_join", (authority, receipt, spec, attempt, derivations, job) => {
    const values = [authority, receipt, spec, attempt, derivations, job];
    try { const v = values.map(x => JSON.parse(String(x))); validateOracleReconciliationSubjectJoin(v[0],v[1],v[2],v[3],v[4],v[5]); return 1; } catch { return 0; }
  });
  db.function("zb_oracle_stage_join", (binding, authority, spec, attempt, job, parent) => {
    const values = [binding, authority, spec, attempt, job, parent];
    try { const v = values.map(x => x === null ? null : JSON.parse(String(x))); validateOracleStageStorageJoin(v[0],v[1],v[2],v[3],v[4],v[5],true); return 1; } catch { return 0; }
  });
  // These deterministic, target-aware validators make the append-only Managed
  // Reference tables reject parser-invalid JSON before it can become
  // irreparable evidence. An unregistered connection fails closed on INSERT
  // because the schema trigger cannot resolve the function.
  db.function(
    "zb_character_managed_reference_candidate_valid",
    (targetView, value) => {
      const definition = characterManagedReferenceRecipeForTarget(targetView);
      return definition
        && typeof value === "string"
        && registeredCharacterManagedReferenceCandidateJsonIsValid(value)
        ? 1
        : 0;
    },
  );
  db.function(
    "zb_character_managed_reference_acceptance_valid",
    (targetView, value) => {
      const definition = characterManagedReferenceRecipeForTarget(targetView);
      return definition
        && typeof value === "string"
        && parseStoredCharacterManagedReferenceAcceptanceJson(definition, value)
        ? 1
        : 0;
    },
  );
  db.function(
    "zb_character_managed_reference_output_candidate_valid",
    (targetView, value) => {
      const definition = characterManagedReferenceRecipeForTarget(targetView);
      return definition
        && typeof value === "string"
        && parseStoredCharacterManagedReferenceOutputCandidateJson(
          definition,
          value,
        )
        ? 1
        : 0;
    },
  );
  db.function(
    "zb_character_managed_reference_adoption_valid",
    (targetView, value) => {
      const definition = characterManagedReferenceRecipeForTarget(targetView);
      return definition
        && typeof value === "string"
        && parseStoredCharacterManagedReferenceAdoptionRecordJson(
          definition,
          value,
        )
        ? 1
        : 0;
    },
  );
  db.function("zb_project_keyframe_adoption_valid", (value) => (
    typeof value === "string"
    && parseStoredProjectKeyframeConditionedAdoptionRecordJson(value)
      ? 1
      : 0
  ));
  db.function("zb_prism_attention_measurement_valid", (eventKey,runId,state,value,payloadSha256,historyJson,promptId) => {
    if (typeof eventKey !== "string" || typeof runId !== "string" || typeof state !== "string" || typeof value !== "string" || typeof historyJson !== "string" || typeof promptId !== "string") return 0;
    try {
      const event = {link:"measurements",state,eventKey,runId,payload:JSON.parse(value)};
      if (!isPrismAttentionMeasurementEvent(event) || stableJsonSha256(event.payload as unknown as JsonValue) !== payloadSha256) return 0;
      const history = JSON.parse(historyJson);
      return Array.isArray(history) && foldPrismAttentionObservations(history, {id:runId,promptId}).some(entry => stableJsonSha256(entry as unknown as JsonValue) === payloadSha256) ? 1 : 0;
    } catch { return 0; }
  });
  db.function("zb_prism_face_measurement_valid", (eventKey,runId,state,value,payloadSha256,historyJson,promptId) => {
    if (typeof eventKey!=="string"||typeof runId!=="string"||typeof state!=="string"||typeof value!=="string"||typeof historyJson!=="string"||typeof promptId!=="string") return 0;
    try {
      const event={link:"measurements",state,eventKey,runId,payload:JSON.parse(value)};
      if((!isPrismFaceMeasurementEvent(event)&&!isPrismFaceStopEvent(event))||stableJsonSha256(event.payload as unknown as JsonValue)!==payloadSha256)return 0;
      const history=JSON.parse(historyJson);
      return Array.isArray(history)&&(isPrismFaceStopEvent(event)?foldPrismFaceStops:foldPrismFaceObservations)(history,{id:runId,promptId}).some(entry=>stableJsonSha256(entry as unknown as JsonValue)===payloadSha256)?1:0;
    }catch{return 0;}
  });
  db.function("zb_execution_memory_measurement_valid", (eventKey, runId, state, value, payloadSha256, submittedJson, executedJson, packageJson, bindingsJson) => {
    if (typeof eventKey !== "string" || typeof runId !== "string" || typeof state !== "string"
      || typeof value !== "string" || typeof submittedJson !== "string" || typeof executedJson !== "string" || typeof packageJson !== "string" || typeof bindingsJson !== "string") return 0;
    try {
      const event = { link: "measurements" as const, state, eventKey, runId, payload: JSON.parse(value) };
      if (!isExecutionMemoryMeasurementEvent(event) || stableJsonSha256(event.payload) !== payloadSha256) return 0;
      const submitted = JSON.parse(submittedJson);
      foldExecutionMemoryObservations([
        { ...event, state: "present" },
        { link: "submitted-graph", state: "present", eventKey: "qualification:submitted", runId, payload: submitted },
        { link: "executed-graph", state: "present", eventKey: "qualification:executed", runId, payload: JSON.parse(executedJson) },
        { link: "workflow-package", state: "present", eventKey: "qualification:package", runId, payload: JSON.parse(packageJson) },
        { link: "declared-bindings", state: "present", eventKey: "qualification:bindings", runId, payload: JSON.parse(bindingsJson) },
      ], { id: runId, promptId: submitted.promptId });
      return 1;
    } catch { return 0; }
  });
  db.function("zb_recipe_qualification_record_valid", (value) => (
    typeof value === "string"
    && parseStoredRecipeQualificationRecordJson(value)
      ? 1
      : 0
  ));
  db.function("zb_run_relationship_valid", (value) => (
    typeof value === "string"
    && parseStoredRunRelationshipJson(value)
      ? 1
      : 0
  ));
}

export function cockpitDb(): SqliteDatabase {
  const g = globalThis as typeof globalThis & {
    [KEY]?: SqliteDatabase;
    [SCHEMA_REVISION_KEY]?: number;
  };
  if (g[KEY]) {
    // Next.js HMR preserves this process-global connection while replacing the
    // module. Re-register connection-local functions and apply each schema
    // revision once before returning the cached handle.
    registerEvidenceValidators(g[KEY]);
    if (g[SCHEMA_REVISION_KEY] !== SQLITE_RUNTIME_SCHEMA_REVISION) {
      // Forensic admission can nest inside the existing job transaction. SQLite
      // cannot safely switch synchronous mode inside that transaction, so the
      // shared writer owns FULL durability rather than a per-feature override.
      g[KEY].exec("PRAGMA synchronous = FULL;");
      migrate(g[KEY]);
      g[SCHEMA_REVISION_KEY] = SQLITE_RUNTIME_SCHEMA_REVISION;
    }
    return g[KEY];
  }

  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const DatabaseSync = databaseSyncCtor();
  const db = new DatabaseSync(DB_FILE);
  registerEvidenceValidators(db);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  // Durable forensic journal/receipt commits also cover nested worker admission.
  // FULL syncs the WAL at every commit; the deliberate cost is one durable sync
  // per write transaction, shared with production evidence rather than bypassed.
  db.exec("PRAGMA synchronous = FULL;");
  db.exec("PRAGMA foreign_keys = ON;");
  // Defence in depth for SQLite's implicit DELETE during REPLACE. The receipt
  // collision trigger also rejects replacement for clients that omit this
  // connection-local pragma.
  db.exec("PRAGMA recursive_triggers = ON;");
  migrate(db);
  g[KEY] = db;
  g[SCHEMA_REVISION_KEY] = SQLITE_RUNTIME_SCHEMA_REVISION;
  return db;
}

export function cockpitDbPath(): string {
  return DB_FILE;
}
