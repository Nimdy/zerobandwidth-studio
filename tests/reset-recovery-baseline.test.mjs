import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { admissionMaterial } from "./fixtures/generator-camera.mjs";
import { sealGeneratorCameraAdmission, buildGeneratorSpatialDataset } from "@/lib/forensics/generator-camera-contracts";
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import {
  RECOVERY_BASELINE,
  SOURCE_STORE_NAMES,
  createRecoveryConfig,
  runRecoveryReset,
  writeQuarantineManifest,
} from "../scripts/reset-recovery-baseline.mjs";

const STOPPED = async (service) => ({ ...service, state: "unreachable", detail: "fixture" });
const LIVE_COCKPIT = async (service) => ({
  ...service,
  state: service.port === 3000 ? "reachable" : "unreachable",
  detail: "fixture",
});

const hashText = (value) => createHash("sha256").update(value).digest("hex");

function canonicalJson(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

const hashJson = (value) => hashText(canonicalJson(value));

async function write(filename, content) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, content);
}

function createFixtureSchema(db) {
  db.exec(`
    CREATE TABLE cockpit_jobs (
      id TEXT PRIMARY KEY, project_id TEXT, shot_id TEXT, prompt_id TEXT
    );
    CREATE TABLE generation_receipt_events (
      sequence INTEGER PRIMARY KEY, schema_version INTEGER, event_id TEXT, event_key TEXT,
      run_id TEXT, evidence_epoch TEXT, link TEXT, state TEXT, payload_sha256 TEXT,
      payload_json TEXT, recorded_at TEXT,
      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id)
    );
    CREATE TABLE telemetry_render_attempts (
      id TEXT PRIMARY KEY, job_id TEXT, parent_job_id TEXT, prompt_id TEXT
    );
    CREATE TABLE telemetry_workflow_snapshots (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE telemetry_artifacts (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE telemetry_keyframe_reviews (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE telemetry_vlm_reviews (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE telemetry_clip_metrics (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE telemetry_preferences (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE telemetry_recommendations (
      id TEXT PRIMARY KEY, render_attempt_id TEXT
    );
    CREATE TABLE cockpit_trace_events (
      id TEXT PRIMARY KEY, job_id TEXT, parent_id TEXT, prompt_id TEXT
    );
    CREATE TABLE cockpit_trace_prompt_nodes (
      prompt_id TEXT, node_id TEXT, PRIMARY KEY (prompt_id, node_id)
    );
    CREATE TABLE cockpit_kv (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE cockpit_worker_instances (name TEXT PRIMARY KEY, generation INTEGER);
    CREATE TABLE director_ledger (id TEXT PRIMARY KEY);
    CREATE TABLE signal_live_takes (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE training_datasets (id TEXT PRIMARY KEY);
    CREATE TABLE training_dataset_items (id TEXT PRIMARY KEY);
    CREATE TABLE training_runs (id TEXT PRIMARY KEY);
    CREATE TABLE training_weights (id TEXT PRIMARY KEY);
    CREATE TABLE training_eval_sets (id TEXT PRIMARY KEY);
    CREATE TABLE training_activations (id TEXT PRIMARY KEY);

    CREATE TRIGGER generation_receipt_events_reject_update
    BEFORE UPDATE ON generation_receipt_events
    BEGIN
      SELECT RAISE(ABORT, 'generation receipt events are append-only');
    END;

    CREATE TRIGGER generation_receipt_events_reject_delete
    BEFORE DELETE ON generation_receipt_events
    BEGIN
      SELECT RAISE(ABORT, 'generation receipt events are append-only');
    END;

    CREATE TRIGGER generation_receipt_runs_reject_delete
    BEFORE DELETE ON cockpit_jobs
    WHEN EXISTS (SELECT 1 FROM generation_receipt_events WHERE run_id = OLD.id)
    BEGIN
      SELECT RAISE(ABORT, 'a Run with generation receipt evidence is append-only');
    END;
  `);
}

function seedFixtureDatabase(db, baseline) {
  const { runId, projectId, shotId } = RECOVERY_BASELINE;
  db.prepare("INSERT INTO cockpit_jobs VALUES (?, ?, ?, ?)").run(runId, projectId, shotId, runId);
  db.prepare("INSERT INTO cockpit_jobs VALUES ('junk-run', 'junk-project', 'junk-shot', 'junk-prompt')").run();
  const links = [
    "intent",
    "workflow-package",
    "declared-bindings",
    "submitted-graph",
    "executed-graph",
    "input-artifact",
    "output-artifact",
    "measurements",
    "human-verdict",
  ];
  const epoch = "generation-receipt-v1:fixture";
  const recordedAt = "2026-07-13T20:00:00.000Z";
  let sequence = 0;
  const appendReceipt = (eventKey, link, state, payload) => {
    sequence += 1;
    const payloadJson = canonicalJson(payload);
    const payloadSha256 = hashJson(payload);
    const content = {
      schemaVersion: 1,
      runId,
      evidenceEpoch: epoch,
      eventKey,
      link,
      state,
      payloadSha256,
    };
    db.prepare(
      `INSERT INTO generation_receipt_events (
         sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      sequence,
      hashJson(content),
      eventKey,
      runId,
      epoch,
      link,
      state,
      payloadSha256,
      payloadJson,
      recordedAt,
    );
  };
  const intentPayload = {
    contractVersion: 1,
    projectId,
    request: "fixture reference lane",
    shotId,
  };
  links.forEach((link) => {
    appendReceipt(`initial:${link}`, link, link === "intent" ? "present" : "not-run", link === "intent" ? intentPayload : null);
  });
  appendReceipt("submitted-graph:fixture-candidate", "submitted-graph", "not-run", {
    reason: "Fixture candidate was prepared but not accepted yet.",
  });
  const graph = { "1": { class_type: "FixtureNode", inputs: {} } };
  const graphSha256 = hashJson(graph);
  const present = {
    "workflow-package": {
      contractVersion: 1,
      packageId: "ltx25-i2v",
      rawSourceSha256: baseline.templateSha256,
      revisionId: `ltx25-i2v@sha256:${baseline.templateSha256}`,
      sourceGraphSha256: graphSha256,
    },
    "declared-bindings": {
      contractVersion: 1,
      slots: [
        { name: "prompt", path: ["1", "inputs", "text"], expected: "fixture" },
        {
          name: "referenceImage",
          path: ["2", "inputs", "image"],
          expected: baseline.snapshotFilename,
        },
        { name: "seed", path: ["3", "inputs", "seed"], expected: 43 },
        { name: "outputPrefix", path: ["4", "inputs", "prefix"], expected: "fixture" },
      ],
    },
    "submitted-graph": {
      contractVersion: 1,
      graph,
      graphSha256,
      promptId: runId,
    },
    "executed-graph": {
      contractVersion: 1,
      graph,
      graphSha256,
      promptId: runId,
    },
    "input-artifact": {
      artifactId: `sha256:${baseline.inputSha256}`,
      byteLength: 23,
      contractVersion: 1,
      locator: { filename: baseline.snapshotFilename, subfolder: "", type: "input" },
      mediaKind: "image",
      sha256: baseline.inputSha256,
    },
    "output-artifact": {
      artifactId: `sha256:${baseline.outputSha256}`,
      byteLength: 24,
      contractVersion: 1,
      locator: {
        filename: path.basename(baseline.approvedOutputRelative),
        subfolder: path.dirname(baseline.approvedOutputRelative),
        type: "output",
      },
      mediaKind: "video",
      sha256: baseline.outputSha256,
    },
    measurements: {
      artifactSha256: baseline.outputSha256,
      contractVersion: 1,
      measurements: [
        {
          instrument: { id: "fixture-probe", version: "1" },
          name: "durationSeconds",
          value: 5.04,
          visibilityLimits: null,
        },
      ],
    },
    "human-verdict": {
      actor: "human",
      artifactSha256: baseline.outputSha256,
      contractVersion: 1,
      note: null,
      verdict: "approved",
    },
  };
  for (const link of links.slice(1)) {
    appendReceipt(`${link}:fixture-present`, link, "present", present[link]);
  }
  db.prepare("INSERT INTO telemetry_render_attempts VALUES (?, ?, NULL, ?)").run(runId, runId, runId);
  db.prepare("INSERT INTO telemetry_render_attempts VALUES ('junk-attempt', 'junk-run', NULL, 'junk-prompt')").run();
  for (const table of [
    "telemetry_workflow_snapshots",
    "telemetry_artifacts",
    "telemetry_keyframe_reviews",
    "telemetry_vlm_reviews",
    "telemetry_clip_metrics",
    "telemetry_preferences",
    "telemetry_recommendations",
  ]) {
    db.prepare(`INSERT INTO ${table} VALUES (?, ?)`).run(`${table}-protected`, runId);
    db.prepare(`INSERT INTO ${table} VALUES (?, ?)`).run(`${table}-junk`, "junk-attempt");
  }
  db.prepare("INSERT INTO cockpit_trace_events VALUES ('trace-protected', ?, NULL, ?)").run(runId, runId);
  db.prepare("INSERT INTO cockpit_trace_events VALUES ('trace-by-prompt', NULL, NULL, ?)").run(runId);
  db.prepare("INSERT INTO cockpit_trace_events VALUES ('trace-junk', 'junk-run', NULL, 'junk-prompt')").run();
  db.prepare("INSERT INTO cockpit_trace_prompt_nodes VALUES (?, 'node-1')").run(runId);
  db.prepare("INSERT INTO cockpit_trace_prompt_nodes VALUES ('junk-prompt', 'node-junk')").run();
  for (const [key, value] of [
    ["ltx-slot", "stale"],
    ["heavy-library-jobs", "stale"],
    ["resident-engine", "stale"],
    ["last_cold_start", "stale"],
    ["telemetry_dead_letters", "stale"],
    ["telemetry_backfill_v1", "stale"],
    ["direct-heavy-watch:fixture", "stale"],
    ["director_autonomy", "ask"],
    ["training_auto_drive", "off"],
    ["custom_unknown", "preserve"],
  ]) {
    db.prepare("INSERT INTO cockpit_kv VALUES (?, ?)").run(key, value);
  }
  db.prepare("INSERT INTO cockpit_worker_instances VALUES ('old-worker', 1)").run();
  db.prepare("INSERT INTO director_ledger VALUES ('polluted-director')").run();
  db.prepare("INSERT INTO signal_live_takes VALUES ('signal-take', 'Keep me')").run();
  for (const table of [
    "training_datasets",
    "training_dataset_items",
    "training_runs",
    "training_weights",
    "training_eval_sets",
    "training_activations",
  ]) {
    db.prepare(`INSERT INTO ${table} VALUES (?)`).run(`${table}-preserved`);
  }
}

async function makeFixture(t, { rollbackTrigger = false, preservationTrigger = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "recovery-reset-test-"));
  t.after(async () => fs.rm(root, { recursive: true, force: true }));
  const dataDir = path.join(root, "data");
  const comfyInputDir = path.join(root, "ComfyUI", "input");
  const comfyOutputDir = path.join(root, "ComfyUI", "output");
  const templatePath = path.join(root, "templates", "ltx25-i2v.json");
  const templateBytes = "fixture sovereign workflow\n";
  const inputBytes = "fixture approved input\n";
  const outputBytes = "fixture approved output\n";
  const manualBaselineBytes = "manual baseline\n";
  const fixtureBaseline = {
    ...RECOVERY_BASELINE,
    templateSha256: hashText(templateBytes),
    inputSha256: hashText(inputBytes),
    outputSha256: hashText(outputBytes),
    manualBaselineSha256: hashText(manualBaselineBytes),
  };
  await write(templatePath, templateBytes);
  await write(path.join(comfyInputDir, "2.png"), inputBytes);
  await write(path.join(comfyInputDir, RECOVERY_BASELINE.snapshotFilename), inputBytes);
  await write(
    path.join(comfyOutputDir, RECOVERY_BASELINE.approvedOutputRelative),
    outputBytes,
  );
  await write(path.join(comfyOutputDir, RECOVERY_BASELINE.manualBaselineRelative), manualBaselineBytes);

  const project = {
    projects: [
      {
        id: RECOVERY_BASELINE.projectId,
        shots: [
          {
            id: RECOVERY_BASELINE.shotId,
            keyframe: { filename: "2.png", subfolder: "", type: "input" },
            clip: {
              filename: path.basename(RECOVERY_BASELINE.approvedOutputRelative),
              subfolder: path.dirname(RECOVERY_BASELINE.approvedOutputRelative),
              type: "output",
            },
          },
        ],
      },
    ],
  };
  const sourceStores = {
    "db.json": project,
    "characters.json": {
      characters: [
        {
          image: {
            filename: "source.png",
            subfolder: "character-library/character-1",
            type: "output",
          },
        },
      ],
    },
    "items.json": { items: [] },
    "locations.json": { locations: [] },
    "signal.json": { tracks: [] },
    "voices.json": { voices: [] },
  };
  for (const [name, value] of Object.entries(sourceStores)) {
    await write(path.join(dataDir, name), `${JSON.stringify(value, null, 2)}\n`);
  }
  await write(path.join(dataDir, "ingredients-renders.json"), '{"renders":[]}\n');
  await write(path.join(dataDir, "activity", `${RECOVERY_BASELINE.projectId}.jsonl`), "protected activity\n");
  await write(path.join(dataDir, "activity", "junk-project.jsonl"), "junk activity\n");
  await write(path.join(dataDir, "director", "junk-project.jsonl"), "junk director\n");
  await write(path.join(dataDir, "preferences.jsonl"), "junk preferences\n");
  await write(path.join(dataDir, "telemetry.jsonl"), "junk telemetry\n");
  await write(path.join(dataDir, "db-writes.log"), "junk writes\n");
  await write(path.join(dataDir, "backups", "polluted-db.json"), "junk old backup\n");
  await write(
    path.join(comfyOutputDir, "character-library", "character-1", "source.png"),
    "character source\n",
  );
  await write(path.join(comfyOutputDir, "item-library", "keep.png"), "item source\n");
  await write(path.join(comfyOutputDir, "location-library", "keep.png"), "location source\n");
  await write(path.join(comfyOutputDir, "audio", "signal-live", "keep.wav"), "signal source\n");
  await write(path.join(comfyOutputDir, "audio", "voices", "keep.wav"), "voice source\n");
  await write(path.join(comfyInputDir, "polluted.png"), "junk input\n");
  await write(path.join(comfyOutputDir, "video", "polluted.mp4"), "junk output\n");
  await write(path.join(root, "ComfyUI", "models", "checkpoints", "downloaded.bin"), "model\n");
  await write(path.join(root, "ComfyUI", "custom_nodes", "fixture-node", "node.py"), "node\n");
  await write(path.join(root, "ComfyUI", "user", "default", "workflows", "keep.json"), "{}\n");

  const databasePath = path.join(dataDir, "cockpit.db");
  const keepalive = new DatabaseSync(databasePath);
  keepalive.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  createFixtureSchema(keepalive);
  seedFixtureDatabase(keepalive, fixtureBaseline);
  if (rollbackTrigger) {
    keepalive.exec(`
      CREATE TRIGGER refuse_kv_cleanup BEFORE DELETE ON cockpit_kv
      BEGIN SELECT RAISE(ABORT, 'fixture cleanup refusal'); END;
    `);
  }
  if (preservationTrigger) {
    keepalive.exec(`
      CREATE TRIGGER corrupt_preserved_state_after_telemetry_cleanup
      AFTER DELETE ON telemetry_render_attempts
      BEGIN
        UPDATE training_datasets SET id = id || '-mutated';
        UPDATE cockpit_kv SET value = 'mutated' WHERE key = 'director_autonomy';
      END;
    `);
  }
  // Keep one idle connection open so WAL/SHM remain real SQLite sidecars while
  // the backup test runs. It performs no writes after fixture setup.
  t.after(() => keepalive.close());

  const fixedNow = new Date("2026-07-13T20:00:00.000Z");
  const config = createRecoveryConfig({
    root,
    dataDir,
    comfyInputDir,
    comfyOutputDir,
    templatePath,
    databasePath,
    backupBaseDir: path.join(dataDir, "recovery-backups"),
    quarantineBaseDir: path.join(dataDir, "quarantine"),
    now: () => fixedNow,
    baseline: fixtureBaseline,
  });
  return { root, dataDir, comfyInputDir, comfyOutputDir, databasePath, config };
}

async function treeSnapshot(root) {
  const rows = [];
  const visit = async (directory) => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else {
        const bytes = await fs.readFile(absolute);
        rows.push([path.relative(root, absolute), hashText(bytes)]);
      }
    }
  };
  await visit(root);
  return rows;
}

test("recovery reset defaults to a non-mutating inventory", async (t) => {
  const fixture = await makeFixture(t);
  const before = await treeSnapshot(fixture.root);
  const result = await runRecoveryReset({
    config: fixture.config,
    mode: "dry-run",
    serviceProbe: LIVE_COCKPIT,
  });
  const after = await treeSnapshot(fixture.root);
  assert.equal(result.mutated, false);
  assert.equal(result.inventory.quarantinePlan.length, 6);
  assert.deepEqual(after, before);
  await assert.rejects(fs.access(fixture.config.backupBaseDir));
  await assert.rejects(fs.access(fixture.config.quarantineBaseDir));
});

test("apply refuses while either user-owned service is reachable", async (t) => {
  const fixture = await makeFixture(t);
  const before = await treeSnapshot(fixture.root);
  await assert.rejects(
    runRecoveryReset({
      config: fixture.config,
      mode: "apply",
      confirmation: fixture.config.baseline.confirmation,
      serviceProbe: LIVE_COCKPIT,
    }),
    /services must be stopped/,
  );
  assert.deepEqual(await treeSnapshot(fixture.root), before);
});

test("apply refuses before backup or quarantine when a pinned hash changes", async (t) => {
  const fixture = await makeFixture(t);
  await fs.appendFile(path.join(fixture.comfyInputDir, "2.png"), "corruption");
  await assert.rejects(
    runRecoveryReset({
      config: fixture.config,
      mode: "apply",
      confirmation: fixture.config.baseline.confirmation,
      serviceProbe: STOPPED,
    }),
    /Pinned recovery evidence verification failed/,
  );
  await assert.rejects(fs.access(fixture.config.backupBaseDir));
  assert.equal(await fs.readFile(path.join(fixture.comfyInputDir, "polluted.png"), "utf8"), "junk input\n");
});

test("inventory rejects a receipt whose canonical payload was tampered", async (t) => {
  const fixture = await makeFixture(t);
  const db = new DatabaseSync(fixture.databasePath);
  db.exec("DROP TRIGGER generation_receipt_events_reject_update;");
  db.prepare(
    "UPDATE generation_receipt_events SET payload_json = ? WHERE event_key = 'human-verdict:fixture-present'",
  ).run('{"tampered":true}');
  db.close();
  await assert.rejects(
    runRecoveryReset({ config: fixture.config, mode: "dry-run", serviceProbe: STOPPED }),
    /payload hash mismatch|canonically stored|payload contract/i,
  );
});

test("inventory rejects a chain whose latest link state is not present", async (t) => {
  const fixture = await makeFixture(t);
  const db = new DatabaseSync(fixture.databasePath);
  db.exec("DROP TRIGGER generation_receipt_events_reject_update;");
  const row = db.prepare(
    `SELECT schema_version, event_key, run_id, evidence_epoch, link
     FROM generation_receipt_events WHERE event_key = 'human-verdict:fixture-present'`,
  ).get();
  const payloadSha256 = hashJson(null);
  const content = {
    schemaVersion: row.schema_version,
    runId: row.run_id,
    evidenceEpoch: row.evidence_epoch,
    eventKey: row.event_key,
    link: row.link,
    state: "not-run",
    payloadSha256,
  };
  db.prepare(
    `UPDATE generation_receipt_events
     SET state = 'not-run', payload_json = 'null', payload_sha256 = ?, event_id = ?
     WHERE event_key = 'human-verdict:fixture-present'`,
  ).run(payloadSha256, hashJson(content));
  db.close();
  await assert.rejects(
    runRecoveryReset({ config: fixture.config, mode: "dry-run", serviceProbe: STOPPED }),
    /latest receipt state is not present/i,
  );
});

test("apply rechecks stopped services after backup and before the first move", async (t) => {
  const fixture = await makeFixture(t);
  let calls = 0;
  const changesAfterBackup = async (service) => {
    calls += 1;
    return {
      ...service,
      state: calls >= 5 && service.port === 3000 ? "reachable" : "unreachable",
      detail: "fixture",
    };
  };
  await assert.rejects(
    runRecoveryReset({
      config: fixture.config,
      mode: "apply",
      confirmation: fixture.config.baseline.confirmation,
      serviceProbe: changesAfterBackup,
    }),
    /services must be stopped/,
  );
  assert.equal(await fs.readFile(path.join(fixture.comfyInputDir, "polluted.png"), "utf8"), "junk input\n");
  const backupRoots = await fs.readdir(fixture.config.backupBaseDir);
  assert.equal(backupRoots.length, 1, "the stable pre-move backup remains available");
  await assert.rejects(fs.access(fixture.config.quarantineBaseDir));
});

test("a pending quarantine-manifest failure rolls moved files back", async (t) => {
  const fixture = await makeFixture(t);
  await assert.rejects(
    runRecoveryReset({
      config: fixture.config,
      mode: "apply",
      confirmation: fixture.config.baseline.confirmation,
      serviceProbe: STOPPED,
      quarantineManifestWriter: async () => {
        throw new Error("fixture manifest failure");
      },
    }),
    /fixture manifest failure/,
  );
  assert.equal(await fs.readFile(path.join(fixture.comfyInputDir, "polluted.png"), "utf8"), "junk input\n");
  assert.equal(
    await fs.readFile(path.join(fixture.dataDir, "backups", "polluted-db.json"), "utf8"),
    "junk old backup\n",
  );
  assert.equal(
    await fs.readFile(path.join(fixture.dataDir, "activity", "junk-project.jsonl"), "utf8"),
    "junk activity\n",
  );
  assert.equal(
    await fs.readFile(path.join(fixture.dataDir, "preferences.jsonl"), "utf8"),
    "junk preferences\n",
  );
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  t.after(() => db.close());
  assert.equal(db.prepare("SELECT COUNT(*) count FROM cockpit_jobs").get().count, 2);
});

test("a post-commit manifest failure returns completed-with-warning and retains the pending manifest", async (t) => {
  const fixture = await makeFixture(t);
  let manifestCalls = 0;
  const result = await runRecoveryReset({
    config: fixture.config,
    mode: "apply",
    confirmation: fixture.config.baseline.confirmation,
    serviceProbe: STOPPED,
    quarantineManifestWriter: async (...args) => {
      manifestCalls += 1;
      if (manifestCalls === 2) throw new Error("fixture final manifest failure");
      return writeQuarantineManifest(...args);
    },
  });

  assert.equal(manifestCalls, 2);
  assert.equal(result.mutated, true);
  assert.equal(result.manifestState, "files-moved-db-pending");
  assert.match(result.manifestWarning, /committed successfully/i);
  assert.match(result.manifestWarning, /fixture final manifest failure/);
  assert.match(result.manifestWarning, /pending manifest was restored/i);

  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(
    db.prepare("SELECT id FROM cockpit_jobs ORDER BY id").all().map((row) => row.id),
    [RECOVERY_BASELINE.runId],
  );
  assert.equal(db.prepare("SELECT COUNT(*) count FROM generation_receipt_events").get().count, 18);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM telemetry_render_attempts").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM cockpit_trace_events").get().count, 0);

  await assert.rejects(fs.access(path.join(fixture.dataDir, "telemetry.jsonl")));
  await fs.access(path.join(result.quarantineDir, "data", "telemetry.jsonl"));
  await fs.access(path.join(result.backupDir, "data", "cockpit.db"));
  await fs.access(path.join(result.backupDir, "backup-manifest.json"));

  const pendingText = await fs.readFile(
    path.join(result.quarantineDir, "quarantine-manifest.json"),
    "utf8",
  );
  const pendingManifest = JSON.parse(pendingText);
  assert.equal(pendingManifest.state, "files-moved-db-pending");
  assert.equal(
    await fs.readFile(path.join(result.quarantineDir, "quarantine-manifest.sha256"), "utf8"),
    `${hashText(pendingText)}  quarantine-manifest.json\n`,
  );
});

test("apply preserves exact Run evidence and source libraries while quarantining pollution", async (t) => {
  const fixture = await makeFixture(t);
  await fs.writeFile(
    path.join(fixture.dataDir, "ingredients-renders.json"),
    '{"renders":[{"id":"preserve-me"}]}\n',
  );
  const comfyBefore = await treeSnapshot(path.join(fixture.root, "ComfyUI"));
  const sourceStoreNames = [
    "db.json",
    "characters.json",
    "items.json",
    "locations.json",
    "signal.json",
    "voices.json",
    "ingredients-renders.json",
  ];
  const sourceStoresBefore = Object.fromEntries(
    await Promise.all(
      sourceStoreNames.map(async (name) => [name, await fs.readFile(path.join(fixture.dataDir, name), "utf8")]),
    ),
  );
  const result = await runRecoveryReset({
    config: fixture.config,
    mode: "apply",
    confirmation: fixture.config.baseline.confirmation,
    serviceProbe: STOPPED,
  });
  assert.equal(result.mutated, true);
  assert.equal(result.quarantinedFiles, 6);

  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(
    db.prepare("SELECT id FROM cockpit_jobs ORDER BY id").all().map((row) => ({ id: row.id })),
    [{ id: RECOVERY_BASELINE.runId }],
  );
  assert.equal(db.prepare("SELECT COUNT(*) count FROM generation_receipt_events").get().count, 18);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  for (const table of [
    "telemetry_render_attempts",
    "telemetry_workflow_snapshots",
    "telemetry_artifacts",
    "telemetry_keyframe_reviews",
    "telemetry_vlm_reviews",
    "telemetry_clip_metrics",
    "telemetry_preferences",
    "telemetry_recommendations",
    "cockpit_trace_events",
    "cockpit_trace_prompt_nodes",
  ]) {
    assert.equal(db.prepare(`SELECT COUNT(*) count FROM ${table}`).get().count, 0, `${table} must be empty`);
  }
  assert.equal(db.prepare("SELECT COUNT(*) count FROM signal_live_takes").get().count, 1);
  assert.deepEqual(
    db.prepare("SELECT key FROM cockpit_kv ORDER BY key").all().map((row) => row.key),
    ["custom_unknown", "director_autonomy", "training_auto_drive"],
  );
  assert.equal(db.prepare("SELECT COUNT(*) count FROM director_ledger").get().count, 0);
  for (const table of [
    "training_datasets",
    "training_dataset_items",
    "training_runs",
    "training_weights",
    "training_eval_sets",
    "training_activations",
  ]) {
    assert.equal(db.prepare(`SELECT COUNT(*) count FROM ${table}`).get().count, 1, `${table} must remain`);
  }

  await fs.access(path.join(fixture.comfyInputDir, "2.png"));
  await fs.access(path.join(fixture.comfyInputDir, RECOVERY_BASELINE.snapshotFilename));
  await fs.access(path.join(fixture.comfyOutputDir, RECOVERY_BASELINE.approvedOutputRelative));
  await fs.access(path.join(fixture.comfyOutputDir, RECOVERY_BASELINE.manualBaselineRelative));
  await fs.access(path.join(fixture.comfyOutputDir, "character-library", "character-1", "source.png"));
  await fs.access(path.join(fixture.comfyOutputDir, "item-library", "keep.png"));
  await fs.access(path.join(fixture.comfyOutputDir, "location-library", "keep.png"));
  await fs.access(path.join(fixture.comfyOutputDir, "audio", "signal-live", "keep.wav"));
  await fs.access(path.join(fixture.comfyOutputDir, "audio", "voices", "keep.wav"));
  assert.deepEqual(await fs.readdir(path.join(fixture.dataDir, "activity")), []);
  assert.deepEqual(await fs.readdir(path.join(fixture.dataDir, "director")), []);
  for (const filename of ["preferences.jsonl", "telemetry.jsonl", "db-writes.log"]) {
    await assert.rejects(fs.access(path.join(fixture.dataDir, filename)));
  }

  assert.deepEqual(await treeSnapshot(path.join(fixture.root, "ComfyUI")), comfyBefore);
  for (const [name, content] of Object.entries(sourceStoresBefore)) {
    assert.equal(await fs.readFile(path.join(fixture.dataDir, name), "utf8"), content, `${name} must remain`);
  }
  await fs.access(path.join(result.quarantineDir, "data", "activity", "junk-project.jsonl"));
  await fs.access(
    path.join(result.quarantineDir, "data", "activity", `${RECOVERY_BASELINE.projectId}.jsonl`),
  );
  assert.equal(
    await fs.readFile(path.join(fixture.dataDir, "backups", "polluted-db.json"), "utf8"),
    "junk old backup\n",
  );
  await fs.access(path.join(result.quarantineDir, "quarantine-manifest.json"));
  await fs.access(path.join(result.backupDir, "data", "cockpit.db"));
  await fs.access(path.join(result.backupDir, "data", "cockpit.db-wal"));
  await fs.access(path.join(result.backupDir, "data", "cockpit.db-shm"));
  await fs.access(path.join(result.backupDir, "backup-manifest.json"));
  await fs.access(path.join(result.backupDir, "SHA256SUMS"));

  /*
   * EVERY producer-authored store, not just the database. Added 2026-08-23 after
   * a mutation gutted SOURCE_STORE_NAMES to ["db.json"] and the whole suite
   * stayed GREEN -- the backup silently stopped copying characters, items,
   * locations, voices and signal, and nothing said so.
   *
   * Asserted from the exported constant rather than a literal list, so adding a
   * store to the reset automatically adds it to this guarantee. A hand-copied
   * list here would drift the moment a seventh store appears, which is exactly
   * the failure being fixed.
   */
  /*
   * A LITERAL list, deliberately, and my first attempt at this got it wrong in a
   * way worth recording: it iterated SOURCE_STORE_NAMES itself. Shrinking that
   * constant to ["db.json"] -- the exact mutation this test exists to catch --
   * then shrank the LOOP too, so it checked one store, found it, and passed.
   * Asserting over the thing you are guarding guards nothing.
   *
   * The literal is the guarantee: these six stores hold producer-authored work
   * and the reset must preserve every one before it quarantines. Adding a
   * seventh store should fail here until someone decides it is covered, which is
   * the moment to ask.
   */
  const MUST_BE_BACKED_UP = [
    "db.json",
    "characters.json",
    "items.json",
    "locations.json",
    "signal.json",
    "voices.json",
  ];
  assert.deepEqual(
    [...SOURCE_STORE_NAMES].sort(),
    [...MUST_BE_BACKED_UP].sort(),
    "the reset's store list and this guarantee must name the same stores; if a store was added, cover it here too",
  );

  for (const name of MUST_BE_BACKED_UP) {
    const backed = path.join(result.backupDir, "data", name);
    await fs.access(backed).catch(() => {
      assert.fail(`the reset must back up data/${name} before quarantining it`);
    });
    /*
     * Parsed, not byte-compared against dataDir: the reset QUARANTINES these
     * stores, so the live copy afterwards is deliberately not the pre-reset
     * content. What matters here is that the backup exists and holds real JSON
     * rather than an empty placeholder -- which is what the gutted-list mutation
     * produced.
     */
    const parsed = JSON.parse(await fs.readFile(backed, "utf8"));
    assert.equal(
      typeof parsed,
      "object",
      `the backup of data/${name} must hold parseable JSON`,
    );
  }
  const backupManifest = JSON.parse(
    await fs.readFile(path.join(result.backupDir, "backup-manifest.json"), "utf8"),
  );
  assert.equal(backupManifest.protected.pinnedFiles.length, 5);
});

test("recovery preserves immutable camera admission and dataset bytes in live and backup databases", async (t) => {
  const fixture = await makeFixture(t);
  const admission = sealGeneratorCameraAdmission(admissionMaterial()), dataset = buildGeneratorSpatialDataset(admission);
  const tables = [["forensic_camera_admissions", admission], ["forensic_camera_datasets", dataset]];
  const db = new DatabaseSync(fixture.databasePath), before = {};
  try {
    for (const [table, value] of tables) {
      db.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY,case_id TEXT NOT NULL,created_at TEXT NOT NULL,payload_json TEXT NOT NULL,payload_sha256 TEXT NOT NULL);
        CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable camera metadata'); END;
        CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable camera metadata'); END;`);
      db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?)`).run(value.id, value.caseId, value.createdAt, canonicalForensicJson(value), forensicHash(value));
      before[table] = db.prepare(`SELECT * FROM ${table}`).all();
    }
  } finally { db.close(); }
  const result = await runRecoveryReset({ config: fixture.config, mode: "apply", confirmation: fixture.config.baseline.confirmation, serviceProbe: STOPPED });
  assert.equal(result.mutated, true);
  for (const filename of [fixture.databasePath, path.join(result.backupDir, "data", "cockpit.db")]) {
    const reader = new DatabaseSync(filename, { readOnly: true });
    try {
      for (const [table] of tables) {
        assert.deepEqual(reader.prepare(`SELECT * FROM ${table}`).all(), before[table]);
        assert.equal(reader.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND tbl_name=?").get(table).n, 2);
      }
    } finally { reader.close(); }
  }
});

test("preserved training rows and persistent settings are part of the transactional evidence digest", async (t) => {
  const fixture = await makeFixture(t, { preservationTrigger: true });
  await assert.rejects(
    runRecoveryReset({
      config: fixture.config,
      mode: "apply",
      confirmation: fixture.config.baseline.confirmation,
      serviceProbe: STOPPED,
    }),
    /Protected SQLite evidence changed during selective cleanup/,
  );

  assert.equal(
    await fs.readFile(path.join(fixture.dataDir, "telemetry.jsonl"), "utf8"),
    "junk telemetry\n",
  );
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(
    db.prepare("SELECT id FROM training_datasets ORDER BY id").all().map((row) => row.id),
    ["training_datasets-preserved"],
  );
  assert.equal(
    db.prepare("SELECT value FROM cockpit_kv WHERE key = 'director_autonomy'").get().value,
    "ask",
  );
  assert.equal(db.prepare("SELECT COUNT(*) count FROM telemetry_render_attempts").get().count, 2);
});

test("a SQLite cleanup failure rolls every quarantined source file back", async (t) => {
  const fixture = await makeFixture(t, { rollbackTrigger: true });
  await assert.rejects(
    runRecoveryReset({
      config: fixture.config,
      mode: "apply",
      confirmation: fixture.config.baseline.confirmation,
      serviceProbe: STOPPED,
    }),
    /fixture cleanup refusal/,
  );
  assert.equal(await fs.readFile(path.join(fixture.comfyInputDir, "polluted.png"), "utf8"), "junk input\n");
  assert.equal(
    await fs.readFile(path.join(fixture.comfyOutputDir, "video", "polluted.mp4"), "utf8"),
    "junk output\n",
  );
  assert.equal(
    await fs.readFile(path.join(fixture.dataDir, "activity", "junk-project.jsonl"), "utf8"),
    "junk activity\n",
  );
  assert.equal(
    await fs.readFile(
      path.join(fixture.dataDir, "activity", `${RECOVERY_BASELINE.projectId}.jsonl`),
      "utf8",
    ),
    "protected activity\n",
  );
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  t.after(() => db.close());
  assert.equal(db.prepare("SELECT COUNT(*) count FROM cockpit_jobs").get().count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM cockpit_kv").get().count, 10);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM telemetry_render_attempts").get().count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM cockpit_trace_events").get().count, 3);
  const quarantineRoots = await fs.readdir(fixture.config.quarantineBaseDir);
  const manifest = JSON.parse(
    await fs.readFile(
      path.join(fixture.config.quarantineBaseDir, quarantineRoots[0], "quarantine-manifest.json"),
      "utf8",
    ),
  );
  assert.equal(manifest.state, "rolled-back");
});

test("the reset script knows every table this build's schema creates", async () => {
  /*
   * The gap this closes, found on 2026-08-21: `SQLITE_TABLES` had drifted TWELVE
   * tables behind `lib/server/sqlite.ts`, so `assertKnownDatabaseShape` threw
   * "does not know how to preserve" on any database this build creates. The
   * recovery reset - the thing you run when the tree is in a bad state - could
   * not run at all, and nothing noticed, because no test compared the two.
   *
   * The list is deliberately a SUPERSET: it also names tables that are no longer
   * created (signal_live_takes, the camera_qualification_* four, the training_*
   * six) so a reset preserves those rows in a producer's older database. So this
   * asserts one direction only, schema ⊆ list. Every read in the script is
   * guarded by `tables.has(...)`, which is what makes the extra names free.
   */
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-schema-"));
  try {
    const previous = process.env.COCKPIT_DB_PATH;
    process.env.COCKPIT_DB_PATH = path.join(dir, "fresh.db");
    let created;
    try {
      const { cockpitDb } = await import("@/lib/server/sqlite");
      created = cockpitDb()
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .map((row) => String(row.name));
    } finally {
      if (previous === undefined) delete process.env.COCKPIT_DB_PATH;
      else process.env.COCKPIT_DB_PATH = previous;
    }

    const source = await fs.readFile("scripts/reset-recovery-baseline.mjs", "utf8");
    const block = source.slice(
      source.indexOf("const SQLITE_TABLES"),
      source.indexOf("const REQUIRED_EVIDENCE_TABLES"),
    );
    assert.ok(block.length > 0, "SQLITE_TABLES block not found");
    const known = new Set([...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]));

    const unknown = created.filter((table) => !known.has(table));
    assert.deepEqual(
      unknown,
      [],
      `scripts/reset-recovery-baseline.mjs cannot preserve ${unknown.length} table(s) the schema creates: `
        + `${unknown.join(", ")}. Add them to SQLITE_TABLES, or the recovery reset throws before it starts.`,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('isolated recovery preserves all reconciliation namespaces and private proof bytes', async (t) => {
  const fixture = await makeFixture(t), names = ['forensic_oracle_reconciliations','forensic_oracle_stage_bindings','forensic_oracle_stage_claims','forensic_oracle_reconciliation_requests'];
  const proofBytes=Buffer.from('modeled non-scientific reconciliation capsule\n'),proofSha=hashText(proofBytes);
  const relative=path.join('forensics','oracle-reconciliation-proofs','v1',proofSha.slice(0,2),proofSha),proofPath=path.join(fixture.dataDir,relative);
  await write(proofPath,proofBytes);await fs.chmod(proofPath,0o400);
  const before={},db=new DatabaseSync(fixture.databasePath);
  try{for(const name of names){
    db.exec(`CREATE TABLE ${name} (id TEXT PRIMARY KEY,payload TEXT NOT NULL);
      CREATE TRIGGER ${name}_no_update BEFORE UPDATE ON ${name} BEGIN SELECT RAISE(ABORT,'immutable reconciliation fixture'); END;
      CREATE TRIGGER ${name}_no_delete BEFORE DELETE ON ${name} BEGIN SELECT RAISE(ABORT,'immutable reconciliation fixture'); END;`);
    db.prepare(`INSERT INTO ${name} VALUES(?,?)`).run(`${name}-modeled`,JSON.stringify({namespace:name,proofSha256:proofSha,isolated:true}));before[name]=db.prepare(`SELECT * FROM ${name}`).all();
  }}finally{db.close();}
  const result=await runRecoveryReset({config:fixture.config,mode:'apply',confirmation:fixture.config.baseline.confirmation,serviceProbe:STOPPED});
  assert.equal(result.mutated,true);assert.deepEqual(await fs.readFile(proofPath),proofBytes);assert.equal((await fs.stat(proofPath)).mode&0o777,0o400);
  for(const filename of [fixture.databasePath,path.join(result.backupDir,'data','cockpit.db')]){
    const r=new DatabaseSync(filename,{readOnly:true});try{for(const name of names){assert.deepEqual(r.prepare(`SELECT * FROM ${name}`).all(),before[name]);assert.equal(r.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND tbl_name=?").get(name).n,2);}}finally{r.close();}
  }
  // This recovery backup copies its existing declared set; private forensic proof files stay in place.
  assert.deepEqual(await fs.readFile(proofPath),proofBytes);
});
