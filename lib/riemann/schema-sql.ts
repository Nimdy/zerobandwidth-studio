/**
 * Riemann Engine (ZRE) tables, executed by the central migration owner (lib/server/sqlite.ts `migrate`, inside its
 * one BEGIN IMMEDIATE). Pure text, no imports: this module never opens a database.
 *
 * Every statement is idempotent (CREATE ... IF NOT EXISTS), so a fresh database, an upgraded one and an HMR-cached
 * connection all converge on the same schema, and an older reader that never names these tables is unaffected.
 *
 * Authority (docs/riemann/06-api-and-data-contracts.md §4): cockpit_jobs stays the execution/lease owner; these rows
 * are the domain record. Specs, artifacts, admissions, events and receipts are append-only (UPDATE, DELETE and
 * replacement are refused). A run moves only along the legal transitions of lib/riemann/contracts.ts, with a row
 * revision that must advance by exactly one per write, and a terminal run row can never be rewritten.
 */

const TERMINAL = "('completed','refused','failed','cancelled')";
const ACTIVE = "('requested','queued','claimed','running','finalizing')";

function appendOnly(table: string, identity: string): string {
  return `
    CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS ${table}_no_replace BEFORE INSERT ON ${table}
    WHEN EXISTS(SELECT 1 FROM ${table} WHERE ${identity})
    BEGIN SELECT RAISE(ABORT, '${table} replacement refused'); END;`;
}

export const RIEMANN_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS riemann_specs (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    schema TEXT NOT NULL,
    canonical_json TEXT NOT NULL CHECK(json_valid(canonical_json) AND json_type(canonical_json) = 'object'),
    sha256 TEXT NOT NULL UNIQUE CHECK(length(sha256) = 64),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_specs", "id = NEW.id OR sha256 = NEW.sha256")}

  CREATE TABLE IF NOT EXISTS riemann_artifacts (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
    byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
    kind TEXT NOT NULL CHECK(kind IN ('opaque-source','forensic-export','zre','zre-age','restored-file','benchmark-report','proof-report')),
    owner TEXT NOT NULL CHECK(owner IN ('riemann','studio','forensics')),
    locator TEXT NOT NULL,
    parents_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(parents_json) AND json_type(parents_json) = 'array'),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_artifacts", "id = NEW.id")}
  CREATE INDEX IF NOT EXISTS idx_riemann_artifacts_sha ON riemann_artifacts(sha256);

  CREATE TABLE IF NOT EXISTS riemann_uploads (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    state TEXT NOT NULL CHECK(state IN ('reserved','receiving','complete','failed','expired')),
    purpose TEXT NOT NULL CHECK(purpose IN ('input','archive')),
    declared_bytes INTEGER NOT NULL CHECK(declared_bytes >= 0),
    expected_sha256 TEXT CHECK(expected_sha256 IS NULL OR length(expected_sha256) = 64),
    observed_bytes INTEGER,
    observed_sha256 TEXT,
    writer_token TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL CHECK(length(request_sha256) = 64),
    artifact_id TEXT REFERENCES riemann_artifacts(id),
    error_code TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS riemann_uploads_guard BEFORE UPDATE ON riemann_uploads
  WHEN NEW.id IS NOT OLD.id OR NEW.purpose IS NOT OLD.purpose OR NEW.declared_bytes IS NOT OLD.declared_bytes
    OR NEW.expected_sha256 IS NOT OLD.expected_sha256 OR NEW.created_at IS NOT OLD.created_at
    OR NEW.idempotency_key IS NOT OLD.idempotency_key OR NEW.request_sha256 IS NOT OLD.request_sha256
    OR (OLD.writer_token IS NOT NULL AND NEW.writer_token IS NOT OLD.writer_token)
    OR OLD.state IN ('complete','failed','expired')
    OR (OLD.artifact_id IS NOT NULL AND NEW.artifact_id IS NOT OLD.artifact_id)
    OR (NEW.state = 'complete') <> (NEW.artifact_id IS NOT NULL)
    OR (NEW.state <> OLD.state AND NOT (
      (OLD.state = 'reserved' AND NEW.state IN ('receiving','failed','expired'))
      OR (OLD.state = 'receiving' AND NEW.state IN ('complete','failed','expired'))))
  BEGIN SELECT RAISE(ABORT, 'riemann upload transition refused'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_uploads_no_delete BEFORE DELETE ON riemann_uploads
  BEGIN SELECT RAISE(ABORT, 'riemann upload records are retained'); END;

  CREATE TABLE IF NOT EXISTS riemann_runs (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    spec_id TEXT NOT NULL REFERENCES riemann_specs(id),
    job_id TEXT NOT NULL UNIQUE CHECK(length(job_id) = 36),
    attempt_id TEXT NOT NULL UNIQUE CHECK(length(attempt_id) = 36),
    operation TEXT NOT NULL CHECK(operation IN ('pack','verify','restore','benchmark','proof-check')),
    state TEXT NOT NULL CHECK(state IN ('requested','queued','claimed','running','finalizing','completed','refused','failed','cancelled')),
    stage TEXT CHECK(stage IS NULL OR stage IN ('preflight','compressing','encrypting','decrypting','decoding','verifying','benchmarking','publishing')),
    stop_requested INTEGER NOT NULL DEFAULT 0 CHECK(stop_requested IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
    processed_bytes INTEGER NOT NULL DEFAULT 0 CHECK(processed_bytes >= 0),
    total_bytes INTEGER CHECK(total_bytes IS NULL OR total_bytes >= 0),
    output_artifact_id TEXT REFERENCES riemann_artifacts(id),
    receipt_id TEXT,
    reason_json TEXT CHECK(reason_json IS NULL OR json_valid(reason_json)),
    retry_of_run_id TEXT REFERENCES riemann_runs(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS riemann_runs_insert_guard BEFORE INSERT ON riemann_runs
  WHEN NEW.state NOT IN ('requested','queued') OR NEW.revision <> 0 OR NEW.stop_requested <> 0
    OR NEW.output_artifact_id IS NOT NULL OR NEW.receipt_id IS NOT NULL
    OR EXISTS(SELECT 1 FROM riemann_runs WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'riemann run must be admitted fresh'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_runs_guard BEFORE UPDATE ON riemann_runs
  WHEN OLD.state IN ${TERMINAL}
    OR NEW.id IS NOT OLD.id OR NEW.spec_id IS NOT OLD.spec_id OR NEW.job_id IS NOT OLD.job_id
    OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.operation IS NOT OLD.operation
    OR NEW.created_at IS NOT OLD.created_at OR NEW.retry_of_run_id IS NOT OLD.retry_of_run_id
    OR NEW.revision <> OLD.revision + 1
    OR (OLD.stop_requested = 1 AND NEW.stop_requested = 0)
    OR (OLD.output_artifact_id IS NOT NULL AND NEW.output_artifact_id IS NOT OLD.output_artifact_id)
    OR (NEW.output_artifact_id IS NOT NULL AND NEW.state NOT IN ('completed'))
    OR (NEW.state <> OLD.state AND NOT (
      (OLD.state = 'requested' AND NEW.state IN ('queued','refused'))
      OR (OLD.state = 'queued' AND NEW.state IN ('claimed','cancelled','refused'))
      OR (OLD.state = 'claimed' AND NEW.state IN ('running','refused','failed','cancelled'))
      OR (OLD.state = 'running' AND NEW.state IN ('finalizing','failed','cancelled'))
      OR (OLD.state = 'finalizing' AND NEW.state IN ('completed','failed','cancelled'))))
  BEGIN SELECT RAISE(ABORT, 'riemann run transition refused'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_runs_no_delete BEFORE DELETE ON riemann_runs
  BEGIN SELECT RAISE(ABORT, 'riemann runs are retained'); END;
  CREATE INDEX IF NOT EXISTS idx_riemann_runs_created ON riemann_runs(created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_riemann_runs_state_created ON riemann_runs(state, created_at DESC, id DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_riemann_one_active_spec ON riemann_runs(spec_id) WHERE state IN ${ACTIVE};

  CREATE TABLE IF NOT EXISTS riemann_attempts (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    run_id TEXT NOT NULL UNIQUE REFERENCES riemann_runs(id),
    attempt_number INTEGER NOT NULL CHECK(attempt_number = 1),
    launch_json TEXT CHECK(launch_json IS NULL OR json_valid(launch_json)),
    child_json TEXT CHECK(child_json IS NULL OR json_valid(child_json)),
    process_state TEXT NOT NULL DEFAULT 'not-launched'
      CHECK(process_state IN ('not-launched','launch-intended','running','exited','terminated','unresolved')),
    outcome TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS riemann_attempts_guard BEFORE UPDATE ON riemann_attempts
  WHEN NEW.id IS NOT OLD.id OR NEW.run_id IS NOT OLD.run_id OR NEW.attempt_number IS NOT OLD.attempt_number
    OR NEW.created_at IS NOT OLD.created_at
    OR (OLD.launch_json IS NOT NULL AND NEW.launch_json IS NOT OLD.launch_json)
    OR (OLD.child_json IS NOT NULL AND NEW.child_json IS NOT OLD.child_json)
    OR (OLD.outcome IS NOT NULL)
    OR (NEW.process_state = 'not-launched' AND OLD.process_state <> 'not-launched')
  BEGIN SELECT RAISE(ABORT, 'riemann attempt identity is write-once'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_attempts_no_delete BEFORE DELETE ON riemann_attempts
  BEGIN SELECT RAISE(ABORT, 'riemann attempts are retained'); END;

  CREATE TABLE IF NOT EXISTS riemann_admissions (
    scope TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_sha256 TEXT NOT NULL CHECK(length(request_sha256) = 64),
    run_id TEXT NOT NULL REFERENCES riemann_runs(id),
    created_at TEXT NOT NULL,
    PRIMARY KEY(scope, idempotency_key)
  );
  ${appendOnly("riemann_admissions", "scope = NEW.scope AND idempotency_key = NEW.idempotency_key")}

  CREATE TABLE IF NOT EXISTS riemann_events (
    run_id TEXT NOT NULL REFERENCES riemann_runs(id),
    sequence INTEGER NOT NULL CHECK(sequence >= 1),
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json) = 'object'),
    created_at TEXT NOT NULL,
    PRIMARY KEY(run_id, sequence)
  );
  ${appendOnly("riemann_events", "run_id = NEW.run_id AND sequence = NEW.sequence")}
  CREATE INDEX IF NOT EXISTS idx_riemann_events_run_sequence ON riemann_events(run_id, sequence);

  CREATE TABLE IF NOT EXISTS riemann_receipts (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    run_id TEXT NOT NULL REFERENCES riemann_runs(id),
    attempt_id TEXT NOT NULL UNIQUE REFERENCES riemann_attempts(id),
    schema TEXT NOT NULL,
    canonical_json TEXT NOT NULL CHECK(json_valid(canonical_json) AND json_type(canonical_json) = 'object'),
    sha256 TEXT NOT NULL UNIQUE CHECK(length(sha256) = 64),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_receipts", "id = NEW.id OR attempt_id = NEW.attempt_id")}

  CREATE UNIQUE INDEX IF NOT EXISTS idx_cockpit_jobs_one_active_riemann ON cockpit_jobs(resource_id)
    WHERE kind = 'riemann-task' AND status IN ('admitting','queued','claimed','running');

  -- P03/P07 wiring (revision 2026120102; every statement below is CREATE ... IF NOT EXISTS, no column is altered).

  -- Recorded provenance of an artifact the server generated (a fixture), immutable beside its artifact row.
  CREATE TABLE IF NOT EXISTS riemann_artifact_provenance (
    artifact_id TEXT PRIMARY KEY REFERENCES riemann_artifacts(id),
    label TEXT CHECK(label IS NULL OR length(label) BETWEEN 1 AND 200),
    provenance_json TEXT NOT NULL CHECK(json_valid(provenance_json) AND json_type(provenance_json) = 'object'),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_artifact_provenance", "artifact_id = NEW.artifact_id")}

  -- Idempotency for JSON mutations that create a record but no run (fixtures, datasets, revisions, experiments).
  CREATE TABLE IF NOT EXISTS riemann_request_keys (
    scope TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_sha256 TEXT NOT NULL CHECK(length(request_sha256) = 64),
    subject_id TEXT NOT NULL CHECK(length(subject_id) = 36),
    created_at TEXT NOT NULL,
    PRIMARY KEY(scope, idempotency_key)
  );
  ${appendOnly("riemann_request_keys", "scope = NEW.scope AND idempotency_key = NEW.idempotency_key")}

  CREATE TABLE IF NOT EXISTS riemann_datasets (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 200),
    purpose TEXT NOT NULL CHECK(purpose IN ('benchmark')),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_datasets", "id = NEW.id")}
  CREATE INDEX IF NOT EXISTS idx_riemann_datasets_created ON riemann_datasets(created_at DESC, id DESC);

  -- One linear history per dataset: one root, and one child per parent (the expected-parent compare-and-set).
  CREATE TABLE IF NOT EXISTS riemann_dataset_revisions (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    dataset_id TEXT NOT NULL REFERENCES riemann_datasets(id),
    parent_revision_id TEXT REFERENCES riemann_dataset_revisions(id),
    schema TEXT NOT NULL,
    manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json) AND json_type(manifest_json) = 'object'),
    manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256) = 64),
    bindings_json TEXT NOT NULL CHECK(json_valid(bindings_json) AND json_type(bindings_json) = 'array'),
    created_at TEXT NOT NULL,
    UNIQUE(dataset_id, manifest_sha256)
  );
  ${appendOnly("riemann_dataset_revisions", "id = NEW.id")}
  CREATE UNIQUE INDEX IF NOT EXISTS idx_riemann_dataset_revisions_linear ON riemann_dataset_revisions(dataset_id, COALESCE(parent_revision_id, ''));

  CREATE TABLE IF NOT EXISTS riemann_experiment_revisions (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    experiment_id TEXT NOT NULL CHECK(length(experiment_id) = 36),
    hypothesis_id TEXT NOT NULL,
    dataset_revision_id TEXT NOT NULL REFERENCES riemann_dataset_revisions(id),
    purpose TEXT NOT NULL CHECK(purpose IN ('development','qualification')),
    config_json TEXT NOT NULL CHECK(json_valid(config_json) AND json_type(config_json) = 'object'),
    config_sha256 TEXT NOT NULL UNIQUE CHECK(length(config_sha256) = 64),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_experiment_revisions", "id = NEW.id OR config_sha256 = NEW.config_sha256")}
  CREATE INDEX IF NOT EXISTS idx_riemann_experiment_revisions_created ON riemann_experiment_revisions(created_at DESC, id DESC);

  CREATE TABLE IF NOT EXISTS riemann_experiment_runs (
    run_id TEXT PRIMARY KEY REFERENCES riemann_runs(id),
    experiment_revision_id TEXT NOT NULL REFERENCES riemann_experiment_revisions(id),
    purpose TEXT NOT NULL CHECK(purpose IN ('development','qualification')),
    splits_json TEXT NOT NULL CHECK(json_valid(splits_json) AND json_type(splits_json) = 'array'),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_experiment_runs", "run_id = NEW.run_id")}

  -- Every planned cell of a benchmark run, as the verified report recorded it, including failed and cancelled cells.
  CREATE TABLE IF NOT EXISTS riemann_trials (
    run_id TEXT NOT NULL REFERENCES riemann_experiment_runs(run_id),
    trial_index INTEGER NOT NULL CHECK(trial_index >= 0),
    arm_id TEXT NOT NULL,
    file_id TEXT NOT NULL,
    phase TEXT NOT NULL CHECK(phase IN ('warmup','timed')),
    repetition INTEGER NOT NULL CHECK(repetition >= 0),
    outcome TEXT NOT NULL CHECK(outcome IN ('ok','failed','timeout','cancelled')),
    canonical_json TEXT NOT NULL CHECK(json_valid(canonical_json) AND json_type(canonical_json) = 'object'),
    PRIMARY KEY(run_id, trial_index),
    UNIQUE(run_id, file_id, arm_id, phase, repetition)
  );
  ${appendOnly("riemann_trials", "run_id = NEW.run_id AND trial_index = NEW.trial_index")}
  CREATE INDEX IF NOT EXISTS idx_riemann_trials_experiment_arm ON riemann_trials(run_id, arm_id, trial_index);

  -- The verified report of a benchmark run (complete, partial or cancelled), as a published benchmark-report artifact.
  CREATE TABLE IF NOT EXISTS riemann_benchmark_reports (
    run_id TEXT PRIMARY KEY REFERENCES riemann_experiment_runs(run_id),
    artifact_id TEXT NOT NULL UNIQUE REFERENCES riemann_artifacts(id),
    trials_sha256 TEXT NOT NULL CHECK(length(trials_sha256) = 64),
    trial_count INTEGER NOT NULL CHECK(trial_count >= 0),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_benchmark_reports", "run_id = NEW.run_id")}

  -- Held-out access (03 §6.1): every request naming held_out, granted or refused, per manifest revision.
  CREATE TABLE IF NOT EXISTS riemann_split_access_events (
    manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256) = 64),
    sequence INTEGER NOT NULL CHECK(sequence >= 0),
    run_id TEXT REFERENCES riemann_runs(id),
    experiment_revision_id TEXT NOT NULL REFERENCES riemann_experiment_revisions(id),
    purpose TEXT NOT NULL CHECK(purpose IN ('tuning','development_evaluation','qualification')),
    splits_json TEXT NOT NULL CHECK(json_valid(splits_json) AND json_type(splits_json) = 'array'),
    held_out INTEGER NOT NULL CHECK(held_out IN (0,1)),
    outcome TEXT NOT NULL CHECK(outcome IN ('granted','refused')),
    label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY(manifest_sha256, sequence)
  );
  ${appendOnly("riemann_split_access_events", "manifest_sha256 = NEW.manifest_sha256 AND sequence = NEW.sequence")}

  -- P05 public recipients (revision 2026120103; additive). A recipient is PUBLIC key material only: there is no column
  -- for a private identity, and none may be added (identities live as 0600 files outside data/, crypto/identities-server).
  -- Identity columns are write-once; the only mutation is retirement (retired_at set once, revision + 1). Never deleted,
  -- so a historical receipt's recipient ID always resolves.
  CREATE TABLE IF NOT EXISTS riemann_recipients (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    recipient TEXT NOT NULL UNIQUE CHECK(length(recipient) = 62 AND substr(recipient, 1, 4) = 'age1'),
    fingerprint TEXT NOT NULL UNIQUE CHECK(length(fingerprint) = 64),
    label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
    retired_at TEXT,
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS riemann_recipients_insert_guard BEFORE INSERT ON riemann_recipients
  WHEN NEW.revision <> 0 OR NEW.retired_at IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'riemann recipient must be registered fresh'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_recipients_guard BEFORE UPDATE ON riemann_recipients
  WHEN NEW.id IS NOT OLD.id OR NEW.recipient IS NOT OLD.recipient OR NEW.fingerprint IS NOT OLD.fingerprint
    OR NEW.label IS NOT OLD.label OR NEW.created_at IS NOT OLD.created_at
    OR NEW.revision <> OLD.revision + 1
    OR OLD.retired_at IS NOT NULL OR NEW.retired_at IS NULL
  BEGIN SELECT RAISE(ABORT, 'riemann recipient identity is write-once; only retirement is allowed'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_recipients_no_delete BEFORE DELETE ON riemann_recipients
  BEGIN SELECT RAISE(ABORT, 'riemann recipients are retained'); END;
  CREATE INDEX IF NOT EXISTS idx_riemann_recipients_created ON riemann_recipients(created_at DESC, id DESC);

  -- Hybrid post-quantum public recipients (revision 2026120201; additive, CREATE ... IF NOT EXISTS only, no column or
  -- CHECK of riemann_recipients altered, no row rewritten). riemann_recipients admits only the 62-character native
  -- X25519 form and SQLite cannot alter a CHECK, so upstream age's hybrid recipient (age1pq1…, exactly 1,959
  -- characters: the 1,216-byte ML-KEM-768 + X25519 key; profile age-mlkem768x25519/v1) is its own table under the same
  -- rules: public key material only, identity columns write-once, retirement the only mutation, never deleted.
  -- Recipient IDs are UUID v4 in one space with riemann_recipients (recipients-server reads both).
  CREATE TABLE IF NOT EXISTS riemann_pq_recipients (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    recipient TEXT NOT NULL UNIQUE CHECK(length(recipient) = 1959 AND substr(recipient, 1, 7) = 'age1pq1'),
    fingerprint TEXT NOT NULL UNIQUE CHECK(length(fingerprint) = 64),
    label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
    retired_at TEXT,
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS riemann_pq_recipients_insert_guard BEFORE INSERT ON riemann_pq_recipients
  WHEN NEW.revision <> 0 OR NEW.retired_at IS NOT NULL OR EXISTS(SELECT 1 FROM riemann_recipients WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'riemann recipient must be registered fresh'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_pq_recipients_guard BEFORE UPDATE ON riemann_pq_recipients
  WHEN NEW.id IS NOT OLD.id OR NEW.recipient IS NOT OLD.recipient OR NEW.fingerprint IS NOT OLD.fingerprint
    OR NEW.label IS NOT OLD.label OR NEW.created_at IS NOT OLD.created_at
    OR NEW.revision <> OLD.revision + 1
    OR OLD.retired_at IS NOT NULL OR NEW.retired_at IS NULL
  BEGIN SELECT RAISE(ABORT, 'riemann recipient identity is write-once; only retirement is allowed'); END;
  CREATE TRIGGER IF NOT EXISTS riemann_pq_recipients_no_delete BEFORE DELETE ON riemann_pq_recipients
  BEGIN SELECT RAISE(ABORT, 'riemann recipients are retained'); END;
  CREATE INDEX IF NOT EXISTS idx_riemann_pq_recipients_created ON riemann_pq_recipients(created_at DESC, id DESC);

  -- P08/P09 governed lanes (revision 2026120104; additive, CREATE ... IF NOT EXISTS only, no column altered).
  -- A frozen-protocol experiment has no dataset revision (riemann_experiment_revisions requires one, by NOT NULL and a
  -- foreign key), so it is its own append-only record: hypothesis, the research module's frozen protocol and its
  -- SHA-256, purpose, and the frozen configuration whose SHA-256 is its identity.
  CREATE TABLE IF NOT EXISTS riemann_protocol_experiments (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    experiment_id TEXT NOT NULL CHECK(length(experiment_id) = 36),
    hypothesis_id TEXT NOT NULL,
    hypothesis_version INTEGER NOT NULL CHECK(hypothesis_version >= 1),
    protocol_sha256 TEXT NOT NULL CHECK(length(protocol_sha256) = 64),
    purpose TEXT NOT NULL CHECK(purpose IN ('development','qualification')),
    config_json TEXT NOT NULL CHECK(json_valid(config_json) AND json_type(config_json) = 'object'),
    config_sha256 TEXT NOT NULL UNIQUE CHECK(length(config_sha256) = 64),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_protocol_experiments", "id = NEW.id OR config_sha256 = NEW.config_sha256")}
  CREATE INDEX IF NOT EXISTS idx_riemann_protocol_experiments_created ON riemann_protocol_experiments(created_at DESC, id DESC);

  -- A Run of a frozen-protocol experiment or of a computation (zeta zeros), with the configuration it froze.
  CREATE TABLE IF NOT EXISTS riemann_research_runs (
    run_id TEXT PRIMARY KEY REFERENCES riemann_runs(id),
    kind TEXT NOT NULL CHECK(kind IN ('protocol-experiment','computation')),
    lane TEXT NOT NULL CHECK(length(lane) BETWEEN 1 AND 64),
    protocol_experiment_id TEXT REFERENCES riemann_protocol_experiments(id),
    purpose TEXT NOT NULL CHECK(purpose IN ('development','qualification','computation')),
    config_json TEXT NOT NULL CHECK(json_valid(config_json) AND json_type(config_json) = 'object'),
    config_sha256 TEXT NOT NULL CHECK(length(config_sha256) = 64),
    created_at TEXT NOT NULL,
    CHECK((kind = 'protocol-experiment') = (protocol_experiment_id IS NOT NULL)),
    CHECK((kind = 'computation') = (purpose = 'computation'))
  );
  ${appendOnly("riemann_research_runs", "run_id = NEW.run_id")}
  CREATE INDEX IF NOT EXISTS idx_riemann_research_runs_lane ON riemann_research_runs(lane, created_at DESC, run_id DESC);

  -- Every record (trial or zero) of a research Run, as its verified report counted and digested them.
  CREATE TABLE IF NOT EXISTS riemann_research_records (
    run_id TEXT NOT NULL REFERENCES riemann_research_runs(run_id),
    record_index INTEGER NOT NULL CHECK(record_index >= 0),
    canonical_json TEXT NOT NULL CHECK(json_valid(canonical_json) AND json_type(canonical_json) = 'object'),
    PRIMARY KEY(run_id, record_index)
  );
  ${appendOnly("riemann_research_records", "run_id = NEW.run_id AND record_index = NEW.record_index")}

  -- The verified report of a research Run, published as a Riemann artifact.
  CREATE TABLE IF NOT EXISTS riemann_research_reports (
    run_id TEXT PRIMARY KEY REFERENCES riemann_research_runs(run_id),
    artifact_id TEXT NOT NULL UNIQUE REFERENCES riemann_artifacts(id),
    report_schema TEXT NOT NULL,
    records_sha256 TEXT NOT NULL CHECK(length(records_sha256) = 64),
    record_count INTEGER NOT NULL CHECK(record_count >= 0),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_research_reports", "run_id = NEW.run_id")}

  -- Held-out access of a frozen protocol (its own ledger: riemann_split_access_events is keyed to dataset-backed
  -- experiment revisions by a foreign key). Every qualification access, per protocol, append-only.
  CREATE TABLE IF NOT EXISTS riemann_protocol_access_events (
    protocol_sha256 TEXT NOT NULL CHECK(length(protocol_sha256) = 64),
    sequence INTEGER NOT NULL CHECK(sequence >= 0),
    run_id TEXT REFERENCES riemann_runs(id),
    protocol_experiment_id TEXT NOT NULL REFERENCES riemann_protocol_experiments(id),
    hypothesis_id TEXT NOT NULL,
    hypothesis_version INTEGER NOT NULL CHECK(hypothesis_version >= 1),
    purpose TEXT NOT NULL CHECK(purpose IN ('development_evaluation','qualification')),
    held_out INTEGER NOT NULL CHECK(held_out IN (0,1)),
    outcome TEXT NOT NULL CHECK(outcome IN ('granted','refused')),
    label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY(protocol_sha256, sequence)
  );
  ${appendOnly("riemann_protocol_access_events", "protocol_sha256 = NEW.protocol_sha256 AND sequence = NEW.sequence")}
  CREATE INDEX IF NOT EXISTS idx_riemann_protocol_access_hypothesis ON riemann_protocol_access_events(hypothesis_id, hypothesis_version, created_at);

  -- An upload's display label (1-255 UTF-8 bytes, never a path), written once with the reservation; the artifact list
  -- reads it through the upload's artifact.
  CREATE TABLE IF NOT EXISTS riemann_upload_labels (
    upload_id TEXT PRIMARY KEY REFERENCES riemann_uploads(id),
    label TEXT NOT NULL CHECK(length(CAST(label AS BLOB)) BETWEEN 1 AND 255),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_upload_labels", "upload_id = NEW.upload_id")}

  -- Operator profile decisions (revision 2026120105; additive, CREATE ... IF NOT EXISTS only, no column altered).
  -- 06 §5 admit_profile / retire_profile: one append-only, LINEAR chain per profile (each decision names the decision it
  -- follows; the unique index admits one successor per decision), so the current state is the chain's tail and a stale
  -- writer conflicts. An admission cites its verified evidence Run; a retirement names the admission it ends. Operator
  -- labels are audit annotations under Studio's single-operator trust model, not authenticated signatures.
  CREATE TABLE IF NOT EXISTS riemann_profile_decisions (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    profile_id TEXT NOT NULL CHECK(length(profile_id) BETWEEN 1 AND 64),
    decision TEXT NOT NULL CHECK(decision IN ('admit_profile','retire_profile')),
    previous_decision_id TEXT REFERENCES riemann_profile_decisions(id),
    admission_id TEXT REFERENCES riemann_profile_decisions(id),
    data_class TEXT NOT NULL CHECK(length(data_class) BETWEEN 1 AND 64),
    evidence_run_id TEXT REFERENCES riemann_runs(id),
    evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json) = 'object'),
    scope_json TEXT NOT NULL CHECK(json_valid(scope_json) AND json_type(scope_json) = 'object'),
    operator TEXT NOT NULL CHECK(length(operator) BETWEEN 1 AND 80),
    rationale TEXT NOT NULL CHECK(length(rationale) BETWEEN 1 AND 1000),
    created_at TEXT NOT NULL,
    CHECK((decision = 'admit_profile') = (evidence_run_id IS NOT NULL AND admission_id IS NULL)),
    CHECK((decision = 'retire_profile') = (admission_id IS NOT NULL AND evidence_run_id IS NULL))
  );
  ${appendOnly("riemann_profile_decisions", "id = NEW.id")}
  CREATE UNIQUE INDEX IF NOT EXISTS idx_riemann_profile_decisions_linear ON riemann_profile_decisions(profile_id, COALESCE(previous_decision_id, ''));

  -- A published artifact made under a profile: which profile and admission, the run that made it, and the source it
  -- must restore to (the profile file itself carries no digest of the restored bytes; docs/riemann/11 §2).
  CREATE TABLE IF NOT EXISTS riemann_profile_artifacts (
    artifact_id TEXT PRIMARY KEY REFERENCES riemann_artifacts(id),
    profile_id TEXT NOT NULL CHECK(length(profile_id) BETWEEN 1 AND 64),
    admission_id TEXT NOT NULL REFERENCES riemann_profile_decisions(id),
    run_id TEXT NOT NULL REFERENCES riemann_runs(id),
    source_artifact_id TEXT NOT NULL REFERENCES riemann_artifacts(id),
    source_sha256 TEXT NOT NULL CHECK(length(source_sha256) = 64),
    source_bytes INTEGER NOT NULL CHECK(source_bytes >= 0),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_profile_artifacts", "artifact_id = NEW.artifact_id")}

  -- Operator cleanup of a SETTLED run's attempt directory (revision 2026120106; additive, CREATE ... IF NOT EXISTS
  -- only, no column altered). P15-T06: an explicit action removes only that attempt's retained partial output and
  -- staging names, never an artifact, an original or anything outside the attempt directory; this record lists every
  -- removed name with its size and SHA-256 (removed_json) and what was left and why (kept_json). The run's receipt is
  -- never rewritten: this row, and a run event, sit beside it.
  CREATE TABLE IF NOT EXISTS riemann_attempt_cleanups (
    id TEXT PRIMARY KEY CHECK(length(id) = 36),
    run_id TEXT NOT NULL REFERENCES riemann_runs(id),
    attempt_id TEXT NOT NULL REFERENCES riemann_attempts(id),
    removed_json TEXT NOT NULL CHECK(json_valid(removed_json) AND json_type(removed_json) = 'array'),
    kept_json TEXT NOT NULL CHECK(json_valid(kept_json) AND json_type(kept_json) = 'array'),
    removed_bytes INTEGER NOT NULL CHECK(removed_bytes >= 0),
    sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
    created_at TEXT NOT NULL
  );
  ${appendOnly("riemann_attempt_cleanups", "id = NEW.id")}
  CREATE INDEX IF NOT EXISTS idx_riemann_attempt_cleanups_run ON riemann_attempt_cleanups(run_id, created_at);
`;
