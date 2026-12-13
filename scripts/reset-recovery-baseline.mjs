#!/usr/bin/env node
/**
 * Selective recovery reset.
 *
 * This is intentionally separate from reset-cockpit.mjs. It preserves all
 * source/project/media/training state and the approved LTX Receipt baseline,
 * then quarantines mutable observability logs and transactionally clears only
 * runtime/telemetry history. Nothing outside that narrow boundary is moved.
 *
 * Default: inventory only (no writes).
 * Apply:   --apply --confirm RESET-TO-RUN-284c9293-4350-4834-b78d-3e3d6c845ef4
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const RECOVERY_BASELINE = Object.freeze({
  runId: "284c9293-4350-4834-b78d-3e3d6c845ef4",
  projectId: "80d11e20-cfd1-411c-82ec-9ed426ef07a3",
  shotId: "6d9fbb85-202d-4448-afba-676c4e4d9566",
  receiptEventCount: 18,
  confirmation: "RESET-TO-RUN-284c9293-4350-4834-b78d-3e3d6c845ef4",
  templateSha256: "f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37",
  inputSha256: "8b880ed58e1de598e76551f94ea1699492945ab7fa712538ca87394d609f3ca1",
  outputSha256: "c0fc35dc386f43e62635614df6c6ffac332d59b9394f3b6b13b492642a5fcd3a",
  manualBaselineSha256: "46ff605831684a904885cb81462679a0094187e68a0964c29381fd65eefd4a02",
  snapshotFilename: "ltx_reference_284c9293-4350-4834-b78d-3e3d6c845ef4.png",
  approvedOutputRelative:
    "video/ltx-reference-canary-2026-07-13/receipt-canary_ltx_reference_00001_.mp4",
  manualBaselineRelative: "video/ltx_00001_.mp4",
  approvedOutputDirectory: "video/ltx-reference-canary-2026-07-13",
});

/**
 * Every producer-authored store the reset must preserve before it quarantines.
 *
 * EXPORTED since 2026-08-23 so the test can assert the backup actually contains
 * each one. It could not before, and a mutation proved the consequence: gutting
 * this list to ["db.json"] left the whole suite GREEN while the backup silently
 * stopped copying characters, items, locations, voices and signal. The reset is
 * the one operation that quarantines a producer's work, so "we backed it up" has
 * to be checked rather than assumed.
 */
export const SOURCE_STORE_NAMES = Object.freeze([
  "db.json",
  "characters.json",
  "items.json",
  "locations.json",
  "signal.json",
  "voices.json",
]);

const RECEIPT_LINKS = Object.freeze([
  "intent",
  "workflow-package",
  "declared-bindings",
  "submitted-graph",
  "executed-graph",
  "input-artifact",
  "output-artifact",
  "measurements",
  "human-verdict",
]);
const RECEIPT_STATES = new Set(["present", "missing", "not-applicable", "failed", "not-run"]);
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

/*
 * Every table a recovery reset knows how to preserve. `assertKnownDatabaseShape`
 * throws on anything here it does not recognise, which is the right instinct: a
 * reset that silently drops a table it has never heard of destroys a producer's
 * evidence.
 *
 * Re-derived on 2026-08-21 against a database this build actually creates, and
 * it was TWELVE tables behind: the four character-reference lifecycle tables,
 * the project-keyframe adoption table, recipe qualification, run relationships,
 * workflow-package run inputs and the four camera-qualification tables were all
 * unknown, so the script threw before doing anything on any current database.
 * It had drifted silently because nothing compares this list to the schema.
 *
 * Entries fall into two kinds and both belong here:
 *
 *   LIVE, created by lib/server/sqlite.ts on boot.
 *   LEGACY, no longer created but present in a producer's older database. A
 *     reset must still preserve those rows. Every read below is guarded by
 *     `tables.has(...)`, so naming a table that does not exist costs nothing.
 */
const SQLITE_TABLES = new Set([
  "character_reference_candidate_acceptances",
  "character_reference_candidates",
  "character_reference_output_candidates",
  "character_reference_reviewed_adoptions",
  "cockpit_jobs",
  "cockpit_kv",
  "cockpit_trace_events",
  "cockpit_trace_prompt_nodes",
  "cockpit_worker_instances",
  /* The room pass record (2026-09-03): every brain pass's prompt and answer; evidence, preserved like telemetry. */
  "room_passes",
  /* The planning runtime (2026-09-24, design §3.1): Director planning artifacts and their jobs; evidence, preserved. */
  "planning_artifacts",
  "planning_jobs",
  /* The board checks' findings (2026-09-24, design §3.1): snapshots keyed by board content; evidence, preserved. */
  "board_finding_snapshots",
  "board_findings",
  /* The R&D Lab's curation (2026-09-26): stars, tags, notes and lineage labels over lab-run Runs; preserved. */
  "lab_runs",
  /* The Lab's ladders and Compare verdicts (2026-09-26): a ladder's frozen plan and cursor, the Run each cell admitted, and the artist's verdicts; preserved. A ladder whose cell Run a reset removed fails as "lost its Run" when resumed, and admits nothing. */
  "lab_ladders",
  "lab_ladder_cells",
  "lab_verdicts",
  /* The Lab's tool chains and the Prompt tab's text runs (2026-09-26): records over Runs and CPU answers; preserved. */
  "lab_chains",
  "lab_text_runs",
  /* The Word test's readings (2026-11-21, #241): what the picture reader listed in each cell of a Word test and the faces counted; evidence, preserved. */
  "lab_word_readings",
  /* The Lab flight record (2026-09-26): each Lab Run's ComfyUI execution messages, frozen past the trace table's 48 hours; evidence, preserved. */
  "lab_run_flight_events",
  /* The Director turn trace (2026-11-29): one row per Director turn with its events; observation evidence, preserved (it prunes itself to 30 days / 4,000 turns). */
  "director_turn_traces",
  /* The flight seal (2026-09-27): each ComfyUI prompt's history timestamps, log-ring load lines and torch allocator series, read at settle; evidence, preserved. */
  "lab_run_flight_seals",
  /* Where a Lab input the Lab made itself came from (2026-09-27): a frame saved from a take, a character's adopted picture handed to the Lab; evidence about inputs, preserved. */
  "lab_input_origins",
  // Forensic records survive a production recovery reset. Their separate private
  // artifact root is not part of Comfy output cleanup.
  "forensic_cases",
  "forensic_evidence",
  "forensic_experiments",
  "forensic_attempts",
  "forensic_derivations",
  "forensic_receipts",
  "forensic_audit",
  "forensic_acquisitions",
  "forensic_exports",
  "forensic_admissions",
  "forensic_camera_admissions",
  "forensic_camera_datasets",
  "forensic_oracle_reconciliations",
  "forensic_oracle_stage_bindings",
  "forensic_oracle_stage_claims",
  "forensic_oracle_reconciliation_requests",
  /* The Riemann Lab (2026-12-01, docs/riemann/02-architecture-and-ownership.md §3): specs, content-addressed artifacts and their
   * provenance, uploads, Runs, attempts, admissions, events, receipts, request keys, datasets and their revisions,
   * experiment revisions, experiment Runs, trials, benchmark reports, split-access events and export recipients.
   * Research evidence, preserved like the forensic records above: lib/riemann/schema-sql.ts makes most of them
   * append-only or transition-guarded by trigger, and the reset never deletes from them (only CLEAR_TABLES, the
   * telemetry children and runtime kv keys are cleared). Their private artifact root (data/riemann or
   * COCKPIT_RIEMANN_ROOT) is not among the paths the reset quarantines. */
  "riemann_admissions",
  "riemann_artifact_provenance",
  "riemann_artifacts",
  "riemann_attempts",
  "riemann_benchmark_reports",
  "riemann_dataset_revisions",
  "riemann_datasets",
  "riemann_events",
  "riemann_experiment_revisions",
  "riemann_experiment_runs",
  "riemann_receipts",
  "riemann_recipients",
  "riemann_request_keys",
  "riemann_runs",
  "riemann_specs",
  "riemann_split_access_events",
  "riemann_trials",
  "riemann_uploads",
  /* The Riemann Lab's governed P08/P09 lanes (2026-12-01, schema revision 2026120104): frozen-protocol experiment
   * revisions, research Runs (frozen-protocol experiments and zeta-zero computations), their records and verified
   * reports, the frozen protocols' held-out access ledger, and upload display labels. Research evidence, append-only by
   * trigger and preserved like the Riemann tables above; the reset never deletes from them. */
  "riemann_protocol_access_events",
  "riemann_protocol_experiments",
  "riemann_research_records",
  "riemann_research_reports",
  "riemann_research_runs",
  "riemann_upload_labels",
  /* Riemann operator profile decisions (2026-12-01, schema revision 2026120105): admit_profile / retire_profile records
   * and the artifacts made under a profile. Audit evidence, append-only by trigger and preserved. */
  "riemann_profile_artifacts",
  "riemann_profile_decisions",
  /* Riemann operator cleanup records (2026-12-01, schema revision 2026120106): what an explicit cleanup of a settled
   * run's attempt directory removed (name, size, SHA-256) and kept. Audit evidence, append-only by trigger and preserved. */
  "riemann_attempt_cleanups",
  /* Riemann hybrid post-quantum public recipients (2026-12-02, schema revision 2026120201): age1pq1… public keys for the
   * age-mlkem768x25519/v1 export profile, write-once and retire-only like riemann_recipients; preserved. */
  "riemann_pq_recipients",
  /* Subject training (2026-09-28, issue #181): the artist's Training Sets and the Training Run records, each run's frozen dataset and its checkpoints' evidence; preserved. Prefixed `subject_` so they never meet the legacy training_* six below. */
  "subject_training_sets",
  "subject_training_set_items",
  "subject_training_runs",
  /* The adapter registry (2026-09-28, #181): one row per registered LoRA file, keyed by its SHA-256; evidence a receipt's model manifest names, preserved. */
  "adapters",
  /* The Spark's hand-run memory logs and the journal's OOM-kill and ComfyUI unit lines (2026-09-27), imported before they are lost; evidence about the machine, preserved, never exported. */
  "host_log_imports",
  "host_memwatch_samples",
  "host_journal_events",
  "cockpit_worker",
  "director_ledger",
  "generation_receipt_events",
  "project_keyframe_reviewed_adoptions",
  "recipe_qualification_records",
  "run_relationships",
  "workflow_package_run_inputs",
  // LEGACY: no longer created. signal_live_takes went with the Live Code Room on
  // 2026-08-19 and the four camera_qualification_* tables with the 2.3 purge in
  // 0dec826; the training_* six went with the LoRA stack on 2026-08-18. Rows in
  // an older database are preserved, not dropped.
  "camera_qualification_arm_runs",
  "camera_qualification_arms",
  "camera_qualification_experiments",
  "camera_qualification_gate_decisions",
  "signal_live_takes",
  "telemetry_artifacts",
  "telemetry_clip_metrics",
  "telemetry_keyframe_reviews",
  "telemetry_preferences",
  "telemetry_recommendations",
  "telemetry_render_attempts",
  "telemetry_vlm_reviews",
  "telemetry_workflow_snapshots",
  "training_activations",
  "training_dataset_items",
  "training_datasets",
  "training_eval_sets",
  "training_runs",
  "training_weights",
]);

const REQUIRED_EVIDENCE_TABLES = Object.freeze([
  "cockpit_jobs",
  "generation_receipt_events",
]);

const TELEMETRY_CHILD_TABLES = Object.freeze([
  "telemetry_workflow_snapshots",
  "telemetry_keyframe_reviews",
  "telemetry_vlm_reviews",
  "telemetry_clip_metrics",
  "telemetry_preferences",
  "telemetry_artifacts",
  "telemetry_recommendations",
]);

const TRAINING_TABLES = Object.freeze([
  "training_activations",
  "training_dataset_items",
  "training_datasets",
  "training_eval_sets",
  "training_runs",
  "training_weights",
]);

const CLEAR_TABLES = Object.freeze([
  "director_ledger",
  "cockpit_worker",
  "cockpit_worker_instances",
]);

const RUNTIME_KV_KEYS = Object.freeze([
  "ltx-slot",
  "heavy-library-jobs",
  "resident-engine",
  "last_cold_start",
  "telemetry_dead_letters",
  "telemetry_backfill_v1",
]);

function normalizeTimestamp(value) {
  return value.toISOString().replace(/[:.]/g, "-");
}

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..");
}

function normalizeRelative(relative) {
  return relative.split(path.sep).join("/");
}

function quoteIdentifier(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

async function pathExists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export async function sha256File(filename) {
  const hash = createHash("sha256");
  const handle = await fs.open(filename, "r");
  try {
    for await (const chunk of handle.readableWebStream()) hash.update(Buffer.from(chunk));
  } finally {
    await handle.close().catch(() => {});
  }
  return hash.digest("hex");
}

function sha256Text(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalJson(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Receipt payload contains a non-finite number.");
    return Object.is(value, -0) ? "-0" : JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value !== "object") throw new Error("Receipt payload is not JSON data.");
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

function stableJsonSha256(value) {
  return sha256Text(canonicalJson(value));
}

function receiptObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Generation Receipt ${label} must be an object.`);
  }
  return value;
}

function receiptText(object, key, label) {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Generation Receipt ${label}.${key} must be a non-empty string.`);
  }
  return value;
}

function receiptSha(object, key, label) {
  const value = receiptText(object, key, label);
  if (!SHA256_PATTERN.test(value)) {
    throw new Error(`Generation Receipt ${label}.${key} is not a lowercase SHA-256.`);
  }
  return value;
}

function validatePresentReceiptPayload(link, payload) {
  const object = receiptObject(payload, link);
  if (object.contractVersion !== 1) {
    throw new Error(`Generation Receipt ${link} has an unsupported payload contract.`);
  }
  if (link === "intent") {
    if (Object.keys(object).length < 2) throw new Error("Generation Receipt intent has no explicit fact.");
    return;
  }
  if (link === "workflow-package") {
    const packageId = receiptText(object, "packageId", link);
    const raw = receiptSha(object, "rawSourceSha256", link);
    receiptSha(object, "sourceGraphSha256", link);
    if (receiptText(object, "revisionId", link) !== `${packageId}@sha256:${raw}`) {
      throw new Error("Generation Receipt workflow-package revisionId is inconsistent.");
    }
    return;
  }
  if (link === "declared-bindings") {
    if (!Array.isArray(object.slots)) throw new Error("Generation Receipt bindings have no slots array.");
    const names = new Set();
    const paths = new Set();
    for (const candidate of object.slots) {
      const slot = receiptObject(candidate, "declared-bindings slot");
      const name = receiptText(slot, "name", link);
      if (names.has(name)) throw new Error(`Generation Receipt binding name is duplicated: ${name}`);
      names.add(name);
      if (!Array.isArray(slot.path) || slot.path.length === 0) {
        throw new Error(`Generation Receipt binding ${name} has no path.`);
      }
      for (const segment of slot.path) {
        if (
          typeof segment !== "string"
          && !(typeof segment === "number" && Number.isSafeInteger(segment) && segment >= 0)
        ) throw new Error(`Generation Receipt binding ${name} has an invalid path.`);
      }
      const pathKey = canonicalJson(slot.path);
      if (paths.has(pathKey)) throw new Error(`Generation Receipt binding path is duplicated: ${pathKey}`);
      paths.add(pathKey);
      if (!Object.hasOwn(slot, "expected")) {
        throw new Error(`Generation Receipt binding ${name} has no expected value.`);
      }
    }
    return;
  }
  if (link === "submitted-graph" || link === "executed-graph") {
    const claimed = receiptSha(object, "graphSha256", link);
    const graph = receiptObject(object.graph, `${link}.graph`);
    if (Object.keys(graph).length === 0 || stableJsonSha256(graph) !== claimed) {
      throw new Error(`Generation Receipt ${link} graph hash is inconsistent.`);
    }
    return;
  }
  if (link === "input-artifact" || link === "output-artifact") {
    const digest = receiptSha(object, "sha256", link);
    if (receiptText(object, "artifactId", link) !== `sha256:${digest}`) {
      throw new Error(`Generation Receipt ${link} artifactId is inconsistent.`);
    }
    if (!Number.isSafeInteger(object.byteLength) || object.byteLength < 0) {
      throw new Error(`Generation Receipt ${link}.byteLength is invalid.`);
    }
    receiptText(object, "mediaKind", link);
    if (Object.keys(receiptObject(object.locator, `${link}.locator`)).length === 0) {
      throw new Error(`Generation Receipt ${link} locator is empty.`);
    }
    return;
  }
  if (link === "measurements") {
    receiptSha(object, "artifactSha256", link);
    if (!Array.isArray(object.measurements) || object.measurements.length === 0) {
      throw new Error("Generation Receipt measurements has no instrument result.");
    }
    for (const candidate of object.measurements) {
      const measurement = receiptObject(candidate, "measurement");
      const instrument = receiptObject(measurement.instrument, "measurement.instrument");
      receiptText(instrument, "id", link);
      receiptText(instrument, "version", link);
      receiptText(measurement, "name", link);
      if (!Object.hasOwn(measurement, "value") || !Object.hasOwn(measurement, "visibilityLimits")) {
        throw new Error("Generation Receipt measurement is missing value or visibilityLimits.");
      }
    }
    return;
  }
  if (link === "human-verdict") {
    receiptSha(object, "artifactSha256", link);
    receiptText(object, "verdict", link);
    receiptText(object, "actor", link);
    if (Object.hasOwn(object, "note") && object.note !== null && typeof object.note !== "string") {
      throw new Error("Generation Receipt verdict note is invalid.");
    }
  }
}

function validateAbsentReceiptPayload(link, state, payload) {
  if (payload === null) {
    if (state === "failed") throw new Error(`Generation Receipt ${link} failed without evidence.`);
    return;
  }
  if (typeof payload === "string" && payload.trim().length > 0) return;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (Object.keys(payload).length === 0) {
      throw new Error(`Generation Receipt ${link} ${state} payload is empty.`);
    }
    if (state === "failed") {
      const hasReason = typeof payload.reason === "string" && payload.reason.trim().length > 0;
      if (!hasReason && !Object.hasOwn(payload, "evidence")) {
        throw new Error(`Generation Receipt ${link} failed without a reason or evidence field.`);
      }
    } else if (typeof payload.reason !== "string" || payload.reason.trim().length === 0) {
      throw new Error(`Generation Receipt ${link} ${state} payload has no reason.`);
    }
    return;
  }
  throw new Error(`Generation Receipt ${link} ${state} payload is invalid.`);
}

function validateReceiptRow(row, runId) {
  if (
    row.run_id !== runId
    || row.schema_version !== 1
    || !RECEIPT_LINKS.includes(row.link)
    || !RECEIPT_STATES.has(row.state)
    || typeof row.event_key !== "string"
    || row.event_key.trim().length === 0
    || typeof row.evidence_epoch !== "string"
    || row.evidence_epoch.trim().length === 0
    || !SHA256_PATTERN.test(row.event_id)
    || !SHA256_PATTERN.test(row.payload_sha256)
    || !Number.isSafeInteger(row.sequence)
    || row.sequence < 1
    || typeof row.recorded_at !== "string"
    || !Number.isFinite(Date.parse(row.recorded_at))
  ) throw new Error(`Malformed Generation Receipt event at sequence ${String(row.sequence)}.`);

  let payload;
  try {
    payload = JSON.parse(row.payload_json);
  } catch {
    throw new Error(`Malformed Generation Receipt payload at sequence ${row.sequence}.`);
  }
  if (canonicalJson(payload) !== row.payload_json) {
    throw new Error(`Generation Receipt payload is not canonically stored at sequence ${row.sequence}.`);
  }
  if ((row.state === "present" || row.state === "failed") && payload === null) {
    throw new Error(`Generation Receipt ${row.state} event has no payload at sequence ${row.sequence}.`);
  }
  if (row.state === "present") validatePresentReceiptPayload(row.link, payload);
  else validateAbsentReceiptPayload(row.link, row.state, payload);
  if (stableJsonSha256(payload) !== row.payload_sha256) {
    throw new Error(`Generation Receipt payload hash mismatch at sequence ${row.sequence}.`);
  }
  const content = {
    schemaVersion: row.schema_version,
    runId: row.run_id,
    evidenceEpoch: row.evidence_epoch,
    eventKey: row.event_key,
    link: row.link,
    state: row.state,
    payloadSha256: row.payload_sha256,
  };
  if (stableJsonSha256(content) !== row.event_id) {
    throw new Error(`Generation Receipt event hash mismatch at sequence ${row.sequence}.`);
  }
  return { row, payload };
}

async function fingerprintPath(filename) {
  const stat = await fs.lstat(filename);
  if (stat.isSymbolicLink()) {
    const target = await fs.readlink(filename);
    return {
      kind: "symlink",
      bytes: Buffer.byteLength(target),
      sha256: sha256Text(`symlink:${target}`),
      linkTarget: target,
    };
  }
  if (!stat.isFile()) {
    throw new Error(`Recovery reset refuses non-file recovery entry: ${filename}`);
  }
  return { kind: "file", bytes: stat.size, sha256: await sha256File(filename) };
}

export function createRecoveryConfig(overrides = {}) {
  const root = path.resolve(overrides.root ?? process.cwd());
  const dataDir = path.resolve(overrides.dataDir ?? path.join(root, "data"));
  const comfyRoot = path.resolve(overrides.comfyRoot ?? path.join(os.homedir(), "ComfyUI"));
  const baseline = { ...RECOVERY_BASELINE, ...(overrides.baseline ?? {}) };
  return {
    root,
    dataDir,
    comfyInputDir: path.resolve(overrides.comfyInputDir ?? path.join(comfyRoot, "input")),
    comfyOutputDir: path.resolve(overrides.comfyOutputDir ?? path.join(comfyRoot, "output")),
    templatePath: path.resolve(overrides.templatePath ?? path.join(root, "templates", "ltx25-i2v.json")),
    databasePath: path.resolve(overrides.databasePath ?? path.join(dataDir, "cockpit.db")),
    backupBaseDir: path.resolve(overrides.backupBaseDir ?? path.join(dataDir, "recovery-backups")),
    quarantineBaseDir: path.resolve(overrides.quarantineBaseDir ?? path.join(dataDir, "quarantine")),
    baseline,
    now: overrides.now ?? (() => new Date()),
    services: overrides.services ?? [
      { name: "cockpit", host: "127.0.0.1", port: 3000 },
      { name: "comfyui", host: "127.0.0.1", port: 8188 },
    ],
  };
}

export function probeTcpService(service, timeoutMs = 750) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state, detail) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ...service, state, detail });
    };
    const socket = net.createConnection({ host: service.host, port: service.port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish("reachable", "TCP connection accepted"));
    socket.once("timeout", () => finish("indeterminate", "TCP probe timed out"));
    socket.once("error", (error) => {
      if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(error?.code)) {
        finish("unreachable", error.code);
      } else {
        finish("indeterminate", error?.code ?? error?.message ?? "probe error");
      }
    });
  });
}

export async function inspectServices(config, serviceProbe = probeTcpService) {
  return Promise.all(config.services.map((service) => serviceProbe(service)));
}

export async function assertServicesStopped(config, serviceProbe = probeTcpService) {
  const statuses = await inspectServices(config, serviceProbe);
  const unsafe = statuses.filter((status) => status.state !== "unreachable");
  if (unsafe.length > 0) {
    const detail = unsafe.map((item) => `${item.name}:${item.port}=${item.state}`).join(", ");
    throw new Error(
      `Selective recovery reset refused: services must be stopped and unambiguously unreachable (${detail}).`,
    );
  }
  return statuses;
}

function databaseTables(db) {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String(row.name));
}

function assertKnownDatabaseShape(db) {
  const tables = databaseTables(db);
  const unknown = tables.filter((table) => !SQLITE_TABLES.has(table));
  if (unknown.length > 0) {
    throw new Error(`Recovery reset does not know how to preserve SQLite table(s): ${unknown.join(", ")}`);
  }
  const missing = REQUIRED_EVIDENCE_TABLES.filter((table) => !tables.includes(table));
  if (missing.length > 0) {
    throw new Error(`Recovery evidence table(s) missing: ${missing.join(", ")}`);
  }
  return new Set(tables);
}

function placeholders(values) {
  return values.map(() => "?").join(", ");
}

function sortedRows(db, table, where = "", args = [], orderBy = "rowid") {
  const sql = `SELECT * FROM ${quoteIdentifier(table)}${where ? ` WHERE ${where}` : ""} ORDER BY ${orderBy}`;
  return db.prepare(sql).all(...args);
}

function preservedKvRows(db, tables) {
  if (!tables.has("cockpit_kv")) return [];
  return db
    .prepare(
      `SELECT * FROM cockpit_kv
       WHERE key NOT IN (${placeholders(RUNTIME_KV_KEYS)})
         AND key NOT LIKE 'direct-heavy-watch:%'
       ORDER BY key`,
    )
    .all(...RUNTIME_KV_KEYS);
}

function captureProtectedDatabaseEvidence(db, baseline) {
  const tables = assertKnownDatabaseShape(db);
  const jobRows = sortedRows(db, "cockpit_jobs", "id = ?", [baseline.runId], "id");
  if (jobRows.length !== 1) throw new Error(`Protected Run ${baseline.runId} is missing from cockpit_jobs.`);
  const job = jobRows[0];
  if (job.project_id !== baseline.projectId || job.shot_id !== baseline.shotId) {
    throw new Error("Protected Run no longer belongs to the pinned project and shot.");
  }

  const foreignReceipts = db
    .prepare("SELECT DISTINCT run_id FROM generation_receipt_events WHERE run_id <> ? ORDER BY run_id")
    .all(baseline.runId);
  if (foreignReceipts.length > 0) {
    throw new Error(
      `Additional immutable receipt Run(s) require an explicit recovery decision: ${foreignReceipts
        .map((row) => row.run_id)
        .join(", ")}`,
    );
  }
  const receiptRows = sortedRows(
    db,
    "generation_receipt_events",
    "run_id = ?",
    [baseline.runId],
    "sequence",
  );
  if (receiptRows.length === 0) throw new Error("Protected Run has no generation receipt evidence.");
  if (receiptRows.length !== baseline.receiptEventCount) {
    throw new Error(
      `Protected Run receipt event count changed: expected ${baseline.receiptEventCount}, got ${receiptRows.length}.`,
    );
  }
  const verifiedReceipts = receiptRows.map((row) => validateReceiptRow(row, baseline.runId));
  const eventKeys = new Set();
  const eventIds = new Set();
  const epochs = new Set();
  for (const { row } of verifiedReceipts) {
    if (eventKeys.has(row.event_key)) throw new Error(`Duplicate receipt event key: ${row.event_key}`);
    if (eventIds.has(row.event_id)) throw new Error(`Duplicate receipt event id: ${row.event_id}`);
    eventKeys.add(row.event_key);
    eventIds.add(row.event_id);
    epochs.add(row.evidence_epoch);
  }
  if (epochs.size !== 1) throw new Error("Protected Run spans more than one evidence epoch.");
  if (verifiedReceipts.length < RECEIPT_LINKS.length) {
    throw new Error("Protected Run receipt chain has no complete initial prefix.");
  }
  for (const [index, link] of RECEIPT_LINKS.entries()) {
    const initial = verifiedReceipts[index];
    if (initial.row.event_key !== `initial:${link}` || initial.row.link !== link) {
      throw new Error("Protected Run does not begin with the exact nine-link initial receipt prefix.");
    }
    const expectedState = link === "intent" ? "present" : "not-run";
    if (initial.row.state !== expectedState || (link !== "intent" && initial.payload !== null)) {
      throw new Error(`Protected Run initial ${link} receipt does not match the sealed baseline.`);
    }
  }
  if (verifiedReceipts.slice(RECEIPT_LINKS.length).some(({ row }) => row.event_key.startsWith("initial:"))) {
    throw new Error("Protected Run has an extra initial receipt event after the canonical prefix.");
  }
  const latestByLink = new Map();
  for (const event of verifiedReceipts) latestByLink.set(event.row.link, event);
  const incompleteLinks = RECEIPT_LINKS.filter(
    (link) => latestByLink.get(link)?.row.state !== "present",
  );
  if (incompleteLinks.length > 0) {
    throw new Error(`Protected Run latest receipt state is not present: ${incompleteLinks.join(", ")}`);
  }

  const intent = latestByLink.get("intent").payload;
  if (intent.projectId !== baseline.projectId || intent.shotId !== baseline.shotId) {
    throw new Error("Protected Run intent cites another project or shot.");
  }
  const workflow = latestByLink.get("workflow-package").payload;
  if (workflow.packageId !== "ltx25-i2v" || workflow.rawSourceSha256 !== baseline.templateSha256) {
    throw new Error("Protected Run workflow package does not cite the pinned sovereign template.");
  }
  const bindings = latestByLink.get("declared-bindings").payload;
  const bindingNames = bindings.slots.map((slot) => slot.name).sort();
  if (canonicalJson(bindingNames) !== canonicalJson(["outputPrefix", "prompt", "referenceImage", "seed"])) {
    throw new Error("Protected Run declared bindings are not the sealed four-slot interface.");
  }
  const referenceBinding = bindings.slots.find((slot) => slot.name === "referenceImage");
  if (referenceBinding.expected !== baseline.snapshotFilename) {
    throw new Error("Protected Run reference-image binding cites another snapshot.");
  }
  const submitted = latestByLink.get("submitted-graph").payload;
  const executed = latestByLink.get("executed-graph").payload;
  if (
    submitted.graphSha256 !== executed.graphSha256
    || submitted.promptId !== baseline.runId
    || executed.promptId !== baseline.runId
  ) throw new Error("Protected Run submitted/executed graph authority is inconsistent.");
  const inputArtifact = latestByLink.get("input-artifact").payload;
  if (
    inputArtifact.sha256 !== baseline.inputSha256
    || inputArtifact.locator.filename !== baseline.snapshotFilename
    || inputArtifact.locator.subfolder !== ""
    || inputArtifact.locator.type !== "input"
  ) throw new Error("Protected Run input-artifact receipt does not match the pinned snapshot.");
  const outputArtifact = latestByLink.get("output-artifact").payload;
  const expectedOutputFilename = path.basename(baseline.approvedOutputRelative);
  const expectedOutputSubfolder = normalizeRelative(path.dirname(baseline.approvedOutputRelative));
  if (
    outputArtifact.sha256 !== baseline.outputSha256
    || outputArtifact.locator.filename !== expectedOutputFilename
    || outputArtifact.locator.subfolder !== expectedOutputSubfolder
    || outputArtifact.locator.type !== "output"
  ) throw new Error("Protected Run output-artifact receipt does not match the approved output.");
  const measurements = latestByLink.get("measurements").payload;
  const verdict = latestByLink.get("human-verdict").payload;
  if (
    measurements.artifactSha256 !== baseline.outputSha256
    || verdict.artifactSha256 !== baseline.outputSha256
    || verdict.verdict !== "approved"
    || verdict.actor !== "human"
  ) throw new Error("Protected Run measurement or human verdict cites another output artifact.");

  const rowsByTable = {
    cockpit_jobs: jobRows,
    generation_receipt_events: receiptRows,
  };
  if (tables.has("signal_live_takes")) {
    rowsByTable.signal_live_takes = sortedRows(db, "signal_live_takes", "", [], "id");
  }
  if (tables.has("cockpit_kv")) rowsByTable.cockpit_kv = preservedKvRows(db, tables);
  for (const table of TRAINING_TABLES) {
    if (tables.has(table)) rowsByTable[table] = sortedRows(db, table, "", [], "id");
  }

  const serialized = JSON.stringify(rowsByTable);
  return {
    rowsByTable,
    digest: sha256Text(serialized),
  };
}

async function inspectDatabase(config) {
  // Even a read-only SQLite connection may touch WAL shared-memory lock bytes.
  // Inventory must leave the live target byte-for-byte alone, so inspect a
  // disposable db+WAL snapshot and let SQLite build a private SHM file there.
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-recovery-inventory-"));
  const snapshotPath = path.join(temporaryDirectory, "cockpit.db");
  try {
    let stable = false;
    for (let attempt = 0; attempt < 3 && !stable; attempt += 1) {
      const sourceWal = `${config.databasePath}-wal`;
      const dbBefore = await sha256File(config.databasePath);
      const walPresentBefore = await pathExists(sourceWal);
      const walBefore = walPresentBefore ? await sha256File(sourceWal) : null;
      await fs.copyFile(config.databasePath, snapshotPath);
      if (walPresentBefore) await fs.copyFile(sourceWal, `${snapshotPath}-wal`);
      const dbAfter = await sha256File(config.databasePath);
      const walPresentAfter = await pathExists(sourceWal);
      const walAfter = walPresentAfter ? await sha256File(sourceWal) : null;
      stable =
        dbBefore === dbAfter
        && walPresentBefore === walPresentAfter
        && walBefore === walAfter;
      if (!stable) {
        await fs.rm(snapshotPath, { force: true });
        await fs.rm(`${snapshotPath}-wal`, { force: true });
        await fs.rm(`${snapshotPath}-shm`, { force: true });
      }
    }
    if (!stable) throw new Error("SQLite changed during recovery inventory; retry when writes are idle.");
    const db = new DatabaseSync(snapshotPath);
    try {
      const protectedEvidence = captureProtectedDatabaseEvidence(db, config.baseline);
      const counts = Object.fromEntries(
        databaseTables(db).map((table) => [
          table,
          Number(db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get().count),
        ]),
      );
      return { counts, protectedEvidence };
    } finally {
      db.close();
    }
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function readJson(filename) {
  return JSON.parse(await fs.readFile(filename, "utf8"));
}

async function walkLeafEntries(root) {
  if (!(await pathExists(root))) return [];
  const result = [];
  const visit = async (directory) => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else result.push(absolute);
    }
  };
  await visit(root);
  return result;
}

async function buildQuarantinePlan(config) {
  const entries = [];
  const add = async (source, namespace, base) => {
    if (!(await pathExists(source))) return;
    entries.push({
      source,
      quarantineRelative: normalizeRelative(path.join(namespace, path.relative(base, source))),
    });
  };

  for (const name of ["preferences.jsonl", "telemetry.jsonl", "db-writes.log"]) {
    await add(path.join(config.dataDir, name), "data", config.dataDir);
  }
  for (const directoryName of ["activity", "director"]) {
    const directory = path.join(config.dataDir, directoryName);
    for (const filename of await walkLeafEntries(directory)) {
      await add(filename, "data", config.dataDir);
    }
  }
  entries.sort((a, b) => a.source.localeCompare(b.source));
  return entries;
}

async function inspectPinnedEvidence(config) {
  const pinned = [
    { label: "sovereign template", filename: config.templatePath, expected: config.baseline.templateSha256 },
    {
      label: "approved source input",
      filename: path.join(config.comfyInputDir, "2.png"),
      expected: config.baseline.inputSha256,
    },
    {
      label: "Run-scoped input snapshot",
      filename: path.join(config.comfyInputDir, config.baseline.snapshotFilename),
      expected: config.baseline.inputSha256,
    },
    {
      label: "approved output",
      filename: path.join(config.comfyOutputDir, config.baseline.approvedOutputRelative),
      expected: config.baseline.outputSha256,
    },
    {
      label: "manual ComfyUI baseline",
      filename: path.join(config.comfyOutputDir, config.baseline.manualBaselineRelative),
      expected: config.baseline.manualBaselineSha256,
    },
  ];
  const results = [];
  for (const item of pinned) {
    const exists = await pathExists(item.filename);
    const actual = exists ? await sha256File(item.filename) : null;
    results.push({ ...item, exists, actual, ok: exists && actual === item.expected });
  }
  const requiredUnpinned = [
    path.join(config.comfyOutputDir, config.baseline.approvedOutputDirectory),
    ...SOURCE_STORE_NAMES.map((name) => path.join(config.dataDir, name)),
  ];
  const missingRequired = [];
  for (const filename of requiredUnpinned) if (!(await pathExists(filename))) missingRequired.push(filename);
  return { pinned: results, missingRequired };
}

function assertPinnedEvidence(result) {
  const failures = result.pinned.filter((item) => !item.ok);
  if (failures.length > 0 || result.missingRequired.length > 0) {
    const messages = [
      ...failures.map(
        (item) => `${item.label}: expected ${item.expected}, got ${item.actual ?? "missing"}`,
      ),
      ...result.missingRequired.map((filename) => `required protected path missing: ${filename}`),
    ];
    throw new Error(`Pinned recovery evidence verification failed:\n- ${messages.join("\n- ")}`);
  }
}

async function assertProjectStore(config) {
  const store = await readJson(path.join(config.dataDir, "db.json"));
  if (!Array.isArray(store.projects) || store.projects.length !== 1) {
    throw new Error("Recovery reset requires db.json to contain exactly the one protected project.");
  }
  const project = store.projects[0];
  if (project.id !== config.baseline.projectId) {
    throw new Error(`db.json does not contain protected project ${config.baseline.projectId}.`);
  }
  if (!Array.isArray(project.shots) || !project.shots.some((shot) => shot.id === config.baseline.shotId)) {
    throw new Error(`Protected shot ${config.baseline.shotId} is missing from db.json.`);
  }
  return project;
}

export async function buildRecoveryInventory(configOrOverrides = {}) {
  const config = configOrOverrides.root ? createRecoveryConfig(configOrOverrides) : configOrOverrides;
  const pinnedEvidence = await inspectPinnedEvidence(config);
  const project = await assertProjectStore(config);
  const database = await inspectDatabase(config);
  const quarantinePlan = await buildQuarantinePlan(config);
  let quarantineBytes = 0;
  for (const entry of quarantinePlan) {
    const stat = await fs.lstat(entry.source);
    if (stat.isFile()) quarantineBytes += stat.size;
  }
  return {
    config,
    project: { id: project.id, shotCount: project.shots.length },
    pinnedEvidence,
    database,
    quarantinePlan,
    quarantineBytes,
  };
}

async function copyStableBackup(config, backupDir, databaseEvidenceDigest) {
  const sourceFiles = [
    config.databasePath,
    `${config.databasePath}-wal`,
    `${config.databasePath}-shm`,
    ...SOURCE_STORE_NAMES.map((name) => path.join(config.dataDir, name)),
    path.join(config.dataDir, "ingredients-renders.json"),
    path.join(config.dataDir, "activity", `${config.baseline.projectId}.jsonl`),
  ];
  const initial = [];
  for (const source of sourceFiles) {
    if (!(await pathExists(source))) {
      initial.push({ source, present: false });
      continue;
    }
    initial.push({ source, present: true, ...(await fingerprintPath(source)) });
  }

  const backupDataDir = path.join(backupDir, "data");
  await fs.mkdir(backupDataDir, { recursive: true });
  const copied = [];
  for (const entry of initial) {
    if (!entry.present) {
      copied.push({ ...entry, backupRelative: null });
      continue;
    }
    const relative = inside(config.dataDir, entry.source)
      ? path.relative(config.dataDir, entry.source)
      : path.basename(entry.source);
    const destination = path.join(backupDataDir, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    if (entry.kind === "symlink") await fs.symlink(entry.linkTarget, destination);
    else await fs.copyFile(entry.source, destination);
    copied.push({ ...entry, backupRelative: normalizeRelative(path.relative(backupDir, destination)) });
  }

  for (const entry of copied) {
    const sourceStillExists = await pathExists(entry.source);
    if (!entry.present) {
      if (sourceStillExists) throw new Error(`Backup consistency failure: ${entry.source} appeared while copying.`);
      continue;
    }
    if (!sourceStillExists) throw new Error(`Backup consistency failure: ${entry.source} disappeared while copying.`);
    const sourceAfter = await fingerprintPath(entry.source);
    const destination = path.join(backupDir, entry.backupRelative);
    const backupAfter = await fingerprintPath(destination);
    if (sourceAfter.sha256 !== entry.sha256 || backupAfter.sha256 !== entry.sha256) {
      throw new Error(`Backup consistency failure: ${entry.source} changed while copying.`);
    }
  }

  const createdAt = config.now().toISOString();
  const manifest = {
    schemaVersion: 1,
    kind: "selective-recovery-backup",
    createdAt,
    protected: {
      runId: config.baseline.runId,
      projectId: config.baseline.projectId,
      shotId: config.baseline.shotId,
      databaseEvidenceDigest,
      pinnedFiles: [
        { role: "sovereign-template", source: config.templatePath, sha256: config.baseline.templateSha256 },
        {
          role: "source-input",
          source: path.join(config.comfyInputDir, "2.png"),
          sha256: config.baseline.inputSha256,
        },
        {
          role: "run-input-snapshot",
          source: path.join(config.comfyInputDir, config.baseline.snapshotFilename),
          sha256: config.baseline.inputSha256,
        },
        {
          role: "approved-output",
          source: path.join(config.comfyOutputDir, config.baseline.approvedOutputRelative),
          sha256: config.baseline.outputSha256,
        },
        {
          role: "manual-comfyui-baseline",
          source: path.join(config.comfyOutputDir, config.baseline.manualBaselineRelative),
          sha256: config.baseline.manualBaselineSha256,
        },
      ],
    },
    files: copied.map((entry) => ({
      source: entry.source,
      present: entry.present,
      backupRelative: entry.backupRelative,
      kind: entry.kind ?? null,
      bytes: entry.bytes ?? null,
      sha256: entry.sha256 ?? null,
    })),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestPath = path.join(backupDir, "backup-manifest.json");
  await fs.writeFile(manifestPath, manifestText, "utf8");
  const sums = copied
    .filter((entry) => entry.present)
    .map((entry) => `${entry.sha256}  ${entry.backupRelative}`)
    .concat(`${sha256Text(manifestText)}  backup-manifest.json`)
    .join("\n");
  await fs.writeFile(path.join(backupDir, "SHA256SUMS"), `${sums}\n`, "utf8");
  return manifest;
}

async function moveToQuarantine(
  entries,
  quarantineDir,
  config,
  manifestWriter = writeQuarantineManifest,
) {
  const moved = [];
  try {
    for (const entry of entries) {
      const fingerprint = await fingerprintPath(entry.source);
      const destination = path.join(quarantineDir, entry.quarantineRelative);
      if (!inside(quarantineDir, destination)) throw new Error("Unsafe quarantine destination.");
      if (await pathExists(destination)) throw new Error(`Quarantine collision: ${destination}`);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.rename(entry.source, destination);
      const movedEntry = { ...entry, destination, ...fingerprint };
      // Record the move before any post-rename operation that can throw so the
      // current file participates in rollback too.
      moved.push(movedEntry);
      const after = await fingerprintPath(destination);
      if (after.sha256 !== fingerprint.sha256) {
        throw new Error(`Quarantine integrity check failed for ${entry.source}.`);
      }
    }
    await manifestWriter(quarantineDir, config, moved, "files-moved-db-pending");
  } catch (error) {
    try {
      await rollbackMoves(moved);
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "Quarantine preparation failed and file rollback was incomplete.",
      );
    }
    throw error;
  }
  return moved;
}

async function rollbackMoves(moved) {
  const failures = [];
  for (const entry of [...moved].reverse()) {
    try {
      if (!(await pathExists(entry.destination))) continue;
      if (await pathExists(entry.source)) {
        throw new Error(`original path was recreated: ${entry.source}`);
      }
      await fs.mkdir(path.dirname(entry.source), { recursive: true });
      await fs.rename(entry.destination, entry.source);
    } catch (error) {
      failures.push(`${entry.destination}: ${error.message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`Quarantine rollback was incomplete:\n- ${failures.join("\n- ")}`);
  }
}

export async function writeQuarantineManifest(quarantineDir, config, moved, state, error = null) {
  const manifest = {
    schemaVersion: 1,
    kind: "selective-recovery-quarantine",
    state,
    recordedAt: config.now().toISOString(),
    protectedRunId: config.baseline.runId,
    error,
    files: moved.map((entry) => ({
      source: entry.source,
      quarantineRelative: entry.quarantineRelative,
      kind: entry.kind,
      bytes: entry.bytes,
      sha256: entry.sha256,
    })),
  };
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  await fs.mkdir(quarantineDir, { recursive: true });
  await fs.writeFile(path.join(quarantineDir, "quarantine-manifest.json"), text, "utf8");
  await fs.writeFile(
    path.join(quarantineDir, "quarantine-manifest.sha256"),
    `${sha256Text(text)}  quarantine-manifest.json\n`,
    "utf8",
  );
}

async function captureQuarantineManifestSnapshot(quarantineDir) {
  const filenames = ["quarantine-manifest.json", "quarantine-manifest.sha256"];
  const snapshot = new Map();
  for (const filename of filenames) {
    const absolute = path.join(quarantineDir, filename);
    try {
      snapshot.set(absolute, await fs.readFile(absolute));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      snapshot.set(absolute, null);
    }
  }
  return snapshot;
}

async function restoreQuarantineManifestSnapshot(snapshot) {
  const failures = [];
  for (const [filename, content] of snapshot) {
    try {
      if (content === null) await fs.rm(filename, { force: true });
      else await fs.writeFile(filename, content);
    } catch (error) {
      failures.push(`${filename}: ${error?.message ?? String(error)}`);
    }
  }
  return failures;
}

function deleteAll(db, table, existingTables) {
  if (!existingTables.has(table)) return 0;
  return Number(db.prepare(`DELETE FROM ${quoteIdentifier(table)}`).run().changes);
}

function deleteExcept(db, table, column, values, existingTables) {
  if (!existingTables.has(table)) return 0;
  if (values.length === 0) return deleteAll(db, table, existingTables);
  const sql = `DELETE FROM ${quoteIdentifier(table)} WHERE ${quoteIdentifier(column)} NOT IN (${placeholders(values)})`;
  return Number(db.prepare(sql).run(...values).changes);
}

function clearRuntimeKv(db, existingTables) {
  if (!existingTables.has("cockpit_kv")) return 0;
  const sql = `DELETE FROM cockpit_kv
    WHERE key IN (${placeholders(RUNTIME_KV_KEYS)})
       OR key LIKE 'direct-heavy-watch:%'`;
  return Number(db.prepare(sql).run(...RUNTIME_KV_KEYS).changes);
}

function cleanupDatabase(config, expectedEvidenceDigest) {
  const db = new DatabaseSync(config.databasePath);
  db.exec("PRAGMA busy_timeout = 8000; PRAGMA foreign_keys = ON;");
  const deleted = {};
  try {
    const existingTables = assertKnownDatabaseShape(db);
    const before = captureProtectedDatabaseEvidence(db, config.baseline);
    if (before.digest !== expectedEvidenceDigest) {
      throw new Error("Protected SQLite evidence changed after inventory; reset refused.");
    }
    db.exec("BEGIN IMMEDIATE;");
    try {
      for (const table of TELEMETRY_CHILD_TABLES) {
        deleted[table] = deleteAll(db, table, existingTables);
      }
      deleted.telemetry_render_attempts = deleteAll(db, "telemetry_render_attempts", existingTables);
      deleted.cockpit_trace_prompt_nodes = deleteAll(db, "cockpit_trace_prompt_nodes", existingTables);
      deleted.cockpit_trace_events = deleteAll(db, "cockpit_trace_events", existingTables);
      for (const table of CLEAR_TABLES) deleted[table] = deleteAll(db, table, existingTables);
      deleted.cockpit_kv = clearRuntimeKv(db, existingTables);
      deleted.cockpit_jobs = deleteExcept(
        db,
        "cockpit_jobs",
        "id",
        [config.baseline.runId],
        existingTables,
      );

      const after = captureProtectedDatabaseEvidence(db, config.baseline);
      if (after.digest !== before.digest) {
        throw new Error("Protected SQLite evidence changed during selective cleanup.");
      }
      const remainingJobs = Number(db.prepare("SELECT COUNT(*) AS count FROM cockpit_jobs").get().count);
      if (remainingJobs !== 1) throw new Error("Selective cleanup left unexpected cockpit jobs.");
      db.exec("COMMIT;");
      return { deleted, protectedEvidenceDigest: after.digest };
    } catch (error) {
      db.exec("ROLLBACK;");
      throw error;
    }
  } finally {
    db.close();
  }
}

export async function runRecoveryReset(options = {}) {
  const config = options.config ?? createRecoveryConfig(options);
  const mode = options.mode ?? "dry-run";
  if (!new Set(["dry-run", "apply"]).has(mode)) throw new Error(`Unknown recovery mode: ${mode}`);
  if (mode === "apply" && options.confirmation !== config.baseline.confirmation) {
    throw new Error(
      `Apply refused. Pass the exact confirmation token: ${config.baseline.confirmation}`,
    );
  }

  const serviceProbe = options.serviceProbe ?? probeTcpService;
  const services =
    mode === "apply"
      ? await assertServicesStopped(config, serviceProbe)
      : await inspectServices(config, serviceProbe);
  const inventory = await buildRecoveryInventory(config);
  if (mode === "dry-run") return { mode, mutated: false, services, inventory };

  assertPinnedEvidence(inventory.pinnedEvidence);
  // A second probe narrows the gap between preflight and the first write. The
  // reset remains deliberately operator-coordinated; it never stops services.
  await assertServicesStopped(config, serviceProbe);

  const stamp = normalizeTimestamp(config.now());
  const backupDir = path.join(config.backupBaseDir, `recovery-baseline-${stamp}`);
  const quarantineDir = path.join(config.quarantineBaseDir, `recovery-baseline-${stamp}`);
  if ((await pathExists(backupDir)) || (await pathExists(quarantineDir))) {
    throw new Error(`Recovery destination collision for timestamp ${stamp}.`);
  }
  await fs.mkdir(backupDir, { recursive: true });
  const backup = await copyStableBackup(
    config,
    backupDir,
    inventory.database.protectedEvidence.digest,
  );

  // Backup work can take time. Re-verify the pinned file/project boundary, then
  // probe immediately before the first source move. The tool never assumes the
  // user left either service stopped or the evidence unchanged.
  assertPinnedEvidence(await inspectPinnedEvidence(config));
  await assertProjectStore(config);
  await assertServicesStopped(config, serviceProbe);
  const manifestWriter = options.quarantineManifestWriter ?? writeQuarantineManifest;
  const moved = await moveToQuarantine(
    inventory.quarantinePlan,
    quarantineDir,
    config,
    manifestWriter,
  );
  let database;
  let pendingManifestSnapshot;
  try {
    pendingManifestSnapshot = await captureQuarantineManifestSnapshot(quarantineDir);
    database = cleanupDatabase(config, inventory.database.protectedEvidence.digest);
  } catch (error) {
    let rollbackError = null;
    try {
      await rollbackMoves(moved);
    } catch (caught) {
      rollbackError = caught;
    }
    await manifestWriter(
      quarantineDir,
      config,
      moved,
      rollbackError ? "rollback-incomplete" : "rolled-back",
      error.message,
    );
    if (rollbackError) {
      throw new AggregateError([error, rollbackError], "SQLite cleanup failed and quarantine rollback was incomplete.");
    }
    throw error;
  }
  let manifestWarning = null;
  let manifestState = "complete";
  try {
    await manifestWriter(quarantineDir, config, moved, "complete");
  } catch (error) {
    const restoreFailures = await restoreQuarantineManifestSnapshot(pendingManifestSnapshot);
    manifestState = restoreFailures.length === 0
      ? "files-moved-db-pending"
      : "completion-unconfirmed";
    manifestWarning =
      `Selective recovery reset committed successfully, but the final quarantine manifest update failed: ${
        error?.message ?? String(error)
      }. The database cleanup is committed and the log files remain in ${quarantineDir}.`
      + (restoreFailures.length === 0
        ? " The pre-commit pending manifest was restored."
        : ` Restoring the pending manifest also had errors: ${restoreFailures.join("; ")}`);
  }
  return {
    mode,
    mutated: true,
    services,
    backupDir,
    quarantineDir,
    backup,
    database,
    quarantinedFiles: moved.length,
    manifestState,
    manifestWarning,
  };
}

function parseCli(argv) {
  const apply = argv.includes("--apply");
  let confirmation = null;
  const equalsArg = argv.find((arg) => arg.startsWith("--confirm="));
  if (equalsArg) confirmation = equalsArg.slice("--confirm=".length);
  const confirmIndex = argv.indexOf("--confirm");
  if (confirmIndex >= 0) confirmation = argv[confirmIndex + 1] ?? null;
  return { mode: apply ? "apply" : "dry-run", confirmation };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let index = -1;
  do {
    value /= 1024;
    index += 1;
  } while (value >= 1024 && index < units.length - 1);
  return `${value.toFixed(2)} ${units[index]}`;
}

async function main() {
  const cli = parseCli(process.argv.slice(2));
  const result = await runRecoveryReset(cli);
  if (result.mode === "dry-run") {
    const badPins = result.inventory.pinnedEvidence.pinned.filter((item) => !item.ok);
    console.log("── SELECTIVE RECOVERY INVENTORY (NO WRITES) ──");
    console.log(`Protected Run: ${result.inventory.config.baseline.runId}`);
    console.log(`Protected project: ${result.inventory.project.id}`);
    console.log(
      `Pinned hashes: ${badPins.length === 0 ? "verified" : `${badPins.length} mismatch(es) — apply would refuse`}`,
    );
    console.log(
      `Quarantine plan: ${result.inventory.quarantinePlan.length} files (${formatBytes(
        result.inventory.quarantineBytes,
      )})`,
    );
    console.log(
      `Services: ${result.services.map((item) => `${item.name}=${item.state}`).join(", ")}`,
    );
    console.log("Nothing changed.");
    console.log(
      `Apply only after the user stops both services:\n  node scripts/reset-recovery-baseline.mjs --apply --confirm ${RECOVERY_BASELINE.confirmation}`,
    );
    return;
  }
  console.log("── SELECTIVE RECOVERY RESET COMPLETE ──");
  console.log(`Backup: ${result.backupDir}`);
  console.log(`Quarantine: ${result.quarantineDir}`);
  console.log(`Quarantined files: ${result.quarantinedFiles}`);
  console.log(`Protected Run: ${RECOVERY_BASELINE.runId}`);
  if (result.manifestWarning) console.warn(`WARNING: ${result.manifestWarning}`);
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}
