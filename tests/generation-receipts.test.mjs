import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-generation-receipts-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");

const { cockpitDb } = await import("@/lib/server/sqlite");
const ledger = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const receiptTypes = await import("@/lib/receipts/types");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const receiptRoute = await import("@/app/api/receipts/[runId]/route");

const db = cockpitDb();
const RUN_ID = "receipt-run";
const EPOCH = "generation-evidence-v1:2026-07-13";
const AT = "2026-07-13T18:00:00.000Z";
const CONTRACT_VERSION = receiptTypes.GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;

function insertRun(id) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'queued', 'project-1', ?, 'clip',
               '{}', '{}', ?, ?)`,
  ).run(id, id, AT, AT);
}

insertRun(RUN_ID);

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("initialization writes every fixed link once and retries idempotently", () => {
  const input = {
    runId: RUN_ID,
    evidenceEpoch: EPOCH,
    recordedAt: AT,
    evidence: {
      intent: {
        state: "present",
        payload: {
          contractVersion: CONTRACT_VERSION,
          prompt: "A deliberate camera drift",
          seed: 43,
        },
      },
      "workflow-package": {
        state: "present",
        payload: {
          packageId: "ltx25-i2v",
          revisionId: `ltx25-i2v@sha256:${"7".repeat(64)}`,
          contractVersion: CONTRACT_VERSION,
          rawSourceSha256: "7".repeat(64),
          sourceGraphSha256: "8".repeat(64),
        },
      },
    },
  };

  const first = ledger.initializeGenerationReceipt(input);
  assert.equal(first.insertedCount, receiptTypes.GENERATION_RECEIPT_LINKS.length);
  assert.deepEqual(
    first.events.map((event) => event.link),
    receiptTypes.GENERATION_RECEIPT_LINKS,
  );
  assert.ok(
    first.events.every(
      (event) => event.schemaVersion === receiptTypes.GENERATION_RECEIPT_SCHEMA_VERSION,
    ),
  );
  assert.ok(first.events.every((event) => /^[a-f0-9]{64}$/.test(event.eventId)));

  const replay = ledger.initializeGenerationReceipt({ ...input, recordedAt: undefined });
  assert.equal(replay.insertedCount, 0);
  assert.deepEqual(
    replay.events.map((event) => event.eventId),
    first.events.map((event) => event.eventId),
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(RUN_ID).n,
    receiptTypes.GENERATION_RECEIPT_LINKS.length,
  );

  const projected = readGenerationReceipt(RUN_ID);
  assert.equal(projected.status, "available");
  assert.equal(projected.evidenceEpoch, EPOCH);
  assert.equal(projected.run.lastError, null);
  assert.deepEqual(Object.keys(projected.links), receiptTypes.GENERATION_RECEIPT_LINKS);
  assert.ok(Object.values(projected.links).every((link) => link.explicit));
  assert.equal(projected.links.intent.state, "present");
  assert.equal(projected.links["submitted-graph"].state, "not-run");
  assert.equal(projected.links["human-verdict"].state, "not-run");
});

test("idempotent initialization rejects a stored event whose payload was tampered", () => {
  const runId = "tampered-retry-run";
  insertRun(runId);
  const payloadSha256 = stableJsonSha256(null);
  const content = receiptTypes.generationReceiptEventContent({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "initial:intent",
    link: "intent",
    state: "missing",
    payloadSha256,
  });
  db.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
       payload_sha256, payload_json, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    content.schemaVersion,
    stableJsonSha256(content),
    content.eventKey,
    runId,
    content.evidenceEpoch,
    content.link,
    content.state,
    payloadSha256,
    '"tampered"',
    AT,
  );

  assert.throws(
    () => ledger.initializeGenerationReceipt({ runId, evidenceEpoch: EPOCH }),
    /payload hash mismatch/i,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(runId).n,
    1,
  );
  const projected = readGenerationReceipt(runId);
  assert.equal(projected.status, "unavailable");
  assert.equal(projected.unavailableReason, "receipt-corrupt");
});

test("initialization rolls back when direct evidence already makes the chain non-canonical", () => {
  for (const [runId, eventKey] of [
    ["preexisting-extra-initial", "initial:extra"],
    ["preexisting-premature-evidence", "intent:premature"],
  ]) {
    insertRun(runId);
    const payloadSha256 = stableJsonSha256(null);
    const content = receiptTypes.generationReceiptEventContent({
      runId,
      evidenceEpoch: EPOCH,
      eventKey,
      link: "intent",
      state: "missing",
      payloadSha256,
    });
    db.prepare(
      `INSERT INTO generation_receipt_events (
         schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'null', ?)`,
    ).run(
      content.schemaVersion,
      stableJsonSha256(content),
      content.eventKey,
      runId,
      content.evidenceEpoch,
      content.link,
      content.state,
      payloadSha256,
      AT,
    );

    assert.throws(
      () => ledger.initializeGenerationReceipt({ runId, evidenceEpoch: EPOCH }),
      /must be initialized/i,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
        .get(runId).n,
      1,
      "the nine attempted canonical events must roll back",
    );
    assert.equal(readGenerationReceipt(runId).unavailableReason, "receipt-corrupt");
  }
});

test("append validates every existing initial event before trusting the chain", () => {
  const runId = "tampered-complete-initial-chain";
  insertRun(runId);
  for (const link of receiptTypes.GENERATION_RECEIPT_LINKS) {
    const state = receiptTypes.GENERATION_RECEIPT_INITIAL_STATES[link];
    const payloadSha256 = stableJsonSha256(null);
    const content = receiptTypes.generationReceiptEventContent({
      runId,
      evidenceEpoch: EPOCH,
      eventKey: `initial:${link}`,
      link,
      state,
      payloadSha256,
    });
    db.prepare(
      `INSERT INTO generation_receipt_events (
         schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      content.schemaVersion,
      stableJsonSha256(content),
      content.eventKey,
      runId,
      content.evidenceEpoch,
      content.link,
      content.state,
      payloadSha256,
      link === "intent" ? '"tampered"' : "null",
      AT,
    );
  }

  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: EPOCH,
      eventKey: "intent:must-not-append",
      link: "intent",
      state: "present",
      payload: { contractVersion: CONTRACT_VERSION, request: "blocked" },
    }),
    /payload hash mismatch/i,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(runId).n,
    receiptTypes.GENERATION_RECEIPT_LINKS.length,
  );
});

test("append preserves exact graphs, canonical hashes, history, and idempotency", () => {
  const graph = {
    "2483": { class_type: "CLIPTextEncode", inputs: { text: "A deliberate camera drift" } },
    "4832": { class_type: "RandomNoise", inputs: { noise_seed: 43 } },
  };
  const payload = {
    contractVersion: CONTRACT_VERSION,
    graph,
    graphSha256: stableJsonSha256(graph),
    source: "pre-queue guarded compilation",
  };
  const input = {
    runId: RUN_ID,
    evidenceEpoch: EPOCH,
    eventKey: "submitted-graph:prompt-1",
    link: "submitted-graph",
    state: "present",
    payload,
    recordedAt: "2026-07-13T18:01:00.000Z",
  };

  const first = ledger.appendGenerationReceiptEvidence(input);
  assert.equal(first.inserted, true);
  assert.equal(first.event.payloadSha256, stableJsonSha256(payload));
  assert.deepEqual(first.event.payload.graph, graph);

  const replay = ledger.appendGenerationReceiptEvidence({ ...input, recordedAt: undefined });
  assert.equal(replay.inserted, false);
  assert.equal(replay.event.eventId, first.event.eventId);

  const projected = readGenerationReceipt(RUN_ID);
  assert.equal(projected.status, "available");
  assert.equal(
    projected.history.length,
    receiptTypes.GENERATION_RECEIPT_LINKS.length + 1,
  );
  assert.equal(projected.links["submitted-graph"].state, "present");
  assert.deepEqual(projected.links["submitted-graph"].latestEvent.payload.graph, graph);
  assert.equal(
    projected.links["submitted-graph"].latestEvent.payload.graphSha256,
    stableJsonSha256(graph),
  );

  assert.throws(
    () =>
      ledger.appendGenerationReceiptEvidence({
        ...input,
        payload: { ...payload, source: "different fact under a reused key" },
      }),
    /idempotency conflict/i,
  );
});

test("public append cannot write the reserved initialization namespace", () => {
  const before = db.prepare(
    "SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?",
  ).get(RUN_ID).n;
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId: RUN_ID,
      evidenceEpoch: EPOCH,
      eventKey: "initial:extra",
      link: "intent",
      state: "missing",
    }),
    /reserved.*initialization/i,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(RUN_ID).n,
    before,
  );
});

test("accessors and proxies cannot leave a partially verified append behind", () => {
  const before = db.prepare(
    "SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?",
  ).get(RUN_ID).n;
  let reads = 0;
  const accessorPayload = {
    contractVersion: CONTRACT_VERSION,
    get request() {
      reads += 1;
      return `changing-${reads}`;
    },
  };
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId: RUN_ID,
      evidenceEpoch: EPOCH,
      eventKey: "intent:accessor-payload",
      link: "intent",
      state: "present",
      payload: accessorPayload,
    }),
    /stable plain JSON data/i,
  );
  assert.equal(reads, 0, "validation must inspect descriptors without invoking the getter");

  const proxyPayload = new Proxy(
    { contractVersion: CONTRACT_VERSION, request: "proxy" },
    {},
  );
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId: RUN_ID,
      evidenceEpoch: EPOCH,
      eventKey: "intent:proxy-payload",
      link: "intent",
      state: "present",
      payload: proxyPayload,
    }),
    /stable plain JSON data/i,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(RUN_ID).n,
    before,
  );
});

test("top-level append fields are inspected once and cannot switch Run identity", () => {
  const uninitializedRunId = "uninitialized-getter-target";
  insertRun(uninitializedRunId);
  let reads = 0;
  const input = {
    get runId() {
      reads += 1;
      return reads === 1 ? RUN_ID : uninitializedRunId;
    },
    evidenceEpoch: EPOCH,
    eventKey: "intent:changing-run-id",
    link: "intent",
    state: "present",
    payload: { contractVersion: CONTRACT_VERSION, request: "must not persist" },
  };
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence(input),
    /append input must use stable plain JSON data/i,
  );
  assert.equal(reads, 0, "the Run getter must never be invoked");
  assert.equal(
    db.prepare(
      "SELECT COUNT(*) AS n FROM generation_receipt_events WHERE event_key = ?",
    ).get(input.eventKey).n,
    0,
  );
  assert.equal(readGenerationReceipt(uninitializedRunId).status, "legacy-unreceipted");
});

test("canonical payload storage and receipt API transport preserve JSON negative zero exactly", async () => {
  const result = ledger.appendGenerationReceiptEvidence({
    runId: RUN_ID,
    evidenceEpoch: EPOCH,
    eventKey: "intent:negative-zero-fixture",
    link: "intent",
    state: "present",
    payload: { contractVersion: CONTRACT_VERSION, signedZero: -0 },
  });
  assert.equal(Object.is(result.event.payload.signedZero, -0), true);
  const projected = readGenerationReceipt(RUN_ID);
  assert.equal(
    Object.is(projected.links.intent.latestEvent.payload.signedZero, -0),
    true,
  );

  const response = await receiptRoute.GET(
    new Request(`http://localhost/api/receipts/${RUN_ID}`),
    { params: Promise.resolve({ runId: RUN_ID }) },
  );
  assert.equal(response.status, 200);
  const responseText = await response.text();
  assert.match(responseText, /"signedZero":-0/);
  assert.equal(
    Object.is(JSON.parse(responseText).links.intent.latestEvent.payload.signedZero, -0),
    true,
  );
});

test("present evidence enforces every fixed link's versioned semantic contract", () => {
  const sha = "1".repeat(64);
  const graph = { "1": { class_type: "Test", inputs: {} } };
  const invalid = [
    ["intent", "a string is not structured evidence"],
    ["intent", { contractVersion: CONTRACT_VERSION }],
    ["workflow-package", {
      contractVersion: CONTRACT_VERSION,
      packageId: "package",
      revisionId: "revision",
    }],
    ["workflow-package", {
      contractVersion: CONTRACT_VERSION,
      packageId: "package",
      revisionId: "wrong-revision",
      rawSourceSha256: sha,
      sourceGraphSha256: "2".repeat(64),
    }],
    ["workflow-package", {
      contractVersion: CONTRACT_VERSION,
      packageId: "package",
      revisionId: `package@sha256:${sha}`,
      rawSourceSha256: sha,
      sourceGraphSha256: "2".repeat(64),
      resource: {
        type: "item",
        id: "item-contract-fixture",
        sourceSnapshot: { id: "item-contract-fixture", name: "Exact source" },
        sourceSha256: "not-a-sha",
      },
    }],
    ["declared-bindings", { contractVersion: CONTRACT_VERSION }],
    ["submitted-graph", {
      contractVersion: CONTRACT_VERSION,
      graph,
      graphSha256: "0".repeat(64),
    }],
    ["executed-graph", {
      contractVersion: CONTRACT_VERSION,
      graph,
      graphSha256: "0".repeat(64),
    }],
    ["input-artifact", {
      contractVersion: CONTRACT_VERSION,
      artifactId: `sha256:${"2".repeat(64)}`,
      sha256: sha,
      byteLength: 1,
      mediaKind: "image",
      locator: { filename: "input.png" },
    }],
    ["output-artifact", {
      contractVersion: CONTRACT_VERSION,
      artifactId: `sha256:${"2".repeat(64)}`,
      sha256: sha,
      byteLength: 1,
      mediaKind: "video",
      locator: { filename: "output.mp4" },
    }],
    ["input-artifact", {
      contractVersion: CONTRACT_VERSION,
      artifactId: `sha256:${sha}`,
      sha256: sha,
      byteLength: 1,
      mediaKind: "image",
      locator: {},
    }],
    ["measurements", {
      contractVersion: CONTRACT_VERSION,
      artifactSha256: sha,
      measurements: [{
        instrument: { id: "probe" },
        name: "duration",
        value: 1,
        visibilityLimits: null,
      }],
    }],
    ["human-verdict", {
      contractVersion: CONTRACT_VERSION,
      artifactSha256: "not-a-sha",
      verdict: "approved",
      actor: "human",
    }],
  ];

  for (const [index, [link, payload]] of invalid.entries()) {
    assert.throws(
      () => ledger.appendGenerationReceiptEvidence({
        runId: RUN_ID,
        evidenceEpoch: EPOCH,
        eventKey: `invalid-contract:${index}`,
        link,
        state: "present",
        payload,
      }),
      /payload contract v1/i,
      String(link),
    );
  }
});

test("reader rejects a self-hashed event whose embedded graph hash is false", () => {
  const runId = "semantic-corruption-run";
  insertRun(runId);
  ledger.initializeGenerationReceipt({ runId, evidenceEpoch: EPOCH });
  const payload = {
    contractVersion: CONTRACT_VERSION,
    graph: { "1": { class_type: "Test", inputs: {} } },
    graphSha256: "0".repeat(64),
  };
  const payloadSha256 = stableJsonSha256(payload);
  const content = receiptTypes.generationReceiptEventContent({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "submitted-graph:false-embedded-hash",
    link: "submitted-graph",
    state: "present",
    payloadSha256,
  });
  db.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
       payload_sha256, payload_json, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    content.schemaVersion,
    stableJsonSha256(content),
    content.eventKey,
    runId,
    content.evidenceEpoch,
    content.link,
    content.state,
    payloadSha256,
    receiptTypes.canonicalReceiptJson(payload),
    AT,
  );

  const projected = readGenerationReceipt(runId);
  assert.equal(projected.status, "unavailable");
  assert.equal(projected.unavailableReason, "receipt-corrupt");
  assert.equal(projected.history.length, receiptTypes.GENERATION_RECEIPT_LINKS.length);
  assert.match(projected.message, /graphSha256 mismatch/i);
});

test("a corrupt late event preserves the earlier verified history prefix", () => {
  const validBefore = readGenerationReceipt(RUN_ID);
  const corruptPayload = {
    contractVersion: CONTRACT_VERSION,
    artifactSha256: "3".repeat(64),
    verdict: "looks good",
    actor: "human",
  };
  db.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
       payload_sha256, payload_json, recorded_at
     ) VALUES (1, ?, 'corrupt-fixture', ?, ?, 'human-verdict', 'present', ?, ?, ?)`,
  ).run(
    "a".repeat(64),
    RUN_ID,
    EPOCH,
    stableJsonSha256(corruptPayload),
    receiptTypes.canonicalReceiptJson(corruptPayload),
    "2026-07-13T18:02:00.000Z",
  );

  const projected = readGenerationReceipt(RUN_ID);
  assert.equal(projected.status, "unavailable");
  assert.equal(projected.unavailableReason, "receipt-corrupt");
  assert.equal(projected.history.length, validBefore.history.length);
  assert.equal(projected.links.intent.state, "present");
  assert.match(projected.message, /event hash mismatch/i);
});

test("SQLite mechanically rejects receipt revision and Run identity mutation", () => {
  const activeRunId = "receipted-active-run";
  const activeShotRunId = "receipted-active-shot-run";
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-batch', 'cpu', 'queued', 'receipt-unique-project', '{}', '{}', ?, ?)`,
  ).run(activeRunId, AT, AT);
  ledger.initializeGenerationReceipt({
    runId: activeRunId,
    evidenceEpoch: EPOCH,
    recordedAt: AT,
  });
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'queued', 'receipt-shot-unique-project',
               'receipt-shot-unique', 'clip', '{}', '{}', ?, ?)`,
  ).run(activeShotRunId, AT, AT);
  ledger.initializeGenerationReceipt({
    runId: activeShotRunId,
    evidenceEpoch: EPOCH,
    recordedAt: AT,
  });
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at
     ) VALUES ('update-replacement-candidate', 'render-chain', 'gpu', 'finished',
               'other-project', '{}', '{}', ?, ?)`,
  ).run(AT, AT);
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES ('shot-update-replacement-candidate', 'render-chain', 'gpu', 'finished',
               'other-shot-project', 'other-shot', 'clip', '{}', '{}', ?, ?)`,
  ).run(AT, AT);
  const before = db.prepare(
    `SELECT sequence, state FROM generation_receipt_events
     WHERE run_id = ? AND event_key = 'initial:intent'`,
  ).get(RUN_ID);
  assert.throws(
    () =>
      db.prepare(
        "UPDATE generation_receipt_events SET state = 'failed' WHERE run_id = ?",
      ).run(RUN_ID),
    /append-only/i,
  );
  assert.throws(
    () => db.prepare("DELETE FROM generation_receipt_events WHERE run_id = ?").run(RUN_ID),
    /append-only/i,
  );
  const maintenanceDb = new DatabaseSync(process.env.COCKPIT_DB_PATH);
  maintenanceDb.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF");
  assert.equal(maintenanceDb.prepare("PRAGMA recursive_triggers").get().recursive_triggers, 0);
  try {
    assert.throws(
      () =>
        maintenanceDb.prepare(
        `INSERT OR REPLACE INTO generation_receipt_events (
           schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
           payload_sha256, payload_json, recorded_at
         ) VALUES (1, ?, 'initial:intent', ?, ?, 'intent', 'failed', ?, ?, ?)`,
      ).run(
        "b".repeat(64),
        RUN_ID,
        EPOCH,
        stableJsonSha256({ replacement: true }),
        receiptTypes.canonicalReceiptJson({ replacement: true }),
        AT,
      ),
      /append-only/i,
    );
    assert.throws(
      () =>
        maintenanceDb.prepare(
          `INSERT OR REPLACE INTO cockpit_jobs (
             id, kind, job_class, status, project_id, shot_id, stage,
             payload_json, result_json, created_at, updated_at
           ) VALUES ('shot-replacement-run', 'render-chain', 'gpu', 'queued',
                     'receipt-shot-unique-project', 'receipt-shot-unique', 'clip',
                     '{}', '{}', ?, ?)`,
        ).run(AT, AT),
      /append-only/i,
    );
    assert.throws(
      () =>
        maintenanceDb.exec(
          `UPDATE OR REPLACE cockpit_jobs
           SET kind = 'render-chain', status = 'queued',
               project_id = 'receipt-shot-unique-project',
               shot_id = 'receipt-shot-unique'
           WHERE id = 'shot-update-replacement-candidate'`,
        ),
      /append-only/i,
    );
    assert.throws(
      () =>
        maintenanceDb.exec(
          `UPDATE OR REPLACE cockpit_jobs
           SET kind = 'render-batch', status = 'queued', project_id = 'receipt-unique-project'
           WHERE id = 'update-replacement-candidate'`,
        ),
      /append-only/i,
    );
    assert.throws(
      () => maintenanceDb.prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(RUN_ID),
      /append-only/i,
    );
    assert.throws(
      () =>
        maintenanceDb.prepare("UPDATE cockpit_jobs SET id = ? WHERE id = ?")
          .run("moved-run", RUN_ID),
      /append-only/i,
    );
    for (const [column, value] of [
      ["kind", "other-kind"],
      ["job_class", "cpu"],
      ["project_id", "other-project"],
      ["shot_id", "other-shot"],
      ["stage", "other-stage"],
      ["parent_id", "other-parent"],
      ["mode", "other-mode"],
      ["payload_json", '{"referenceSnapshot":{"changed":true}}'],
      ["created_at", "2026-07-13T19:00:00.000Z"],
    ]) {
      assert.throws(
        () => maintenanceDb.prepare(
          `UPDATE cockpit_jobs SET ${column} = ? WHERE id = ?`,
        ).run(value, RUN_ID),
        /append-only/i,
        `allowed receipted Run identity column ${column} to change`,
      );
    }
    assert.throws(
      () => maintenanceDb.prepare(
        "UPDATE OR REPLACE cockpit_jobs SET kind = ? WHERE id = ?",
      ).run("other-kind", RUN_ID),
      /append-only/i,
    );
    assert.throws(
      () =>
        maintenanceDb.exec(
          `INSERT OR REPLACE INTO cockpit_jobs
           SELECT * FROM cockpit_jobs WHERE id = '${RUN_ID}'`,
        ),
      /append-only/i,
    );
    assert.throws(
      () =>
        maintenanceDb.prepare(
          `INSERT OR REPLACE INTO cockpit_jobs (
             id, kind, job_class, status, project_id, payload_json, result_json,
             created_at, updated_at
           ) VALUES ('replacement-run', 'render-batch', 'cpu', 'queued',
                     'receipt-unique-project', '{}', '{}', ?, ?)`,
        ).run(AT, AT),
      /append-only/i,
    );
  } finally {
    maintenanceDb.close();
  }
  assert.deepEqual(
    db.prepare(
      `SELECT sequence, state FROM generation_receipt_events
       WHERE run_id = ? AND event_key = 'initial:intent'`,
    ).get(RUN_ID),
    before,
  );

  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE id = ?").get(RUN_ID).n,
    1,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE id = ?").get(activeRunId).n,
    1,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE id = ?").get(activeShotRunId).n,
    1,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE id = 'replacement-run'").get().n,
    0,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE id = 'shot-replacement-run'").get().n,
    0,
  );
  assert.deepEqual(
    { ...db.prepare(
      "SELECT kind, status, project_id FROM cockpit_jobs WHERE id = 'update-replacement-candidate'",
    ).get() },
    { kind: "render-chain", status: "finished", project_id: "other-project" },
  );
  assert.deepEqual(
    { ...db.prepare(
      "SELECT kind, status, project_id, shot_id FROM cockpit_jobs WHERE id = 'shot-update-replacement-candidate'",
    ).get() },
    {
      kind: "render-chain",
      status: "finished",
      project_id: "other-shot-project",
      shot_id: "other-shot",
    },
  );
  db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'finished', prompt_id = 'prompt-1', result_json = '{"ok":true}',
         last_error = 'visible lifecycle error', updated_at = ?, started_at = ?, finished_at = ?
     WHERE id = ?`,
  ).run(
    "2026-07-13T18:01:00.000Z",
    "2026-07-13T18:00:10.000Z",
    "2026-07-13T18:01:00.000Z",
    RUN_ID,
  );
  assert.deepEqual(
    { ...db.prepare(
      `SELECT status, prompt_id, result_json, last_error, updated_at, started_at, finished_at
       FROM cockpit_jobs WHERE id = ?`,
    ).get(RUN_ID) },
    {
      status: "finished",
      prompt_id: "prompt-1",
      result_json: '{"ok":true}',
      last_error: "visible lifecycle error",
      updated_at: "2026-07-13T18:01:00.000Z",
      started_at: "2026-07-13T18:00:10.000Z",
      finished_at: "2026-07-13T18:01:00.000Z",
    },
  );
});

test("reader surfaces orphaned receipt evidence instead of hiding it", () => {
  const orphanRunId = "orphaned-receipt-run";
  const orphanDbPath = path.join(tmp, "legacy-orphaned-receipt.db");
  const orphanDb = new DatabaseSync(orphanDbPath);
  orphanDb.exec(`
    CREATE TABLE cockpit_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      project_id TEXT NOT NULL,
      shot_id TEXT,
      stage TEXT,
      parent_id TEXT,
      prompt_id TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE TABLE generation_receipt_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_version INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      event_key TEXT NOT NULL,
      run_id TEXT NOT NULL,
      evidence_epoch TEXT NOT NULL,
      link TEXT NOT NULL,
      state TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL
    );
  `);
  const payloadSha256 = stableJsonSha256(null);
  const content = receiptTypes.generationReceiptEventContent({
    runId: orphanRunId,
    evidenceEpoch: EPOCH,
    eventKey: "initial:intent",
    link: "intent",
    state: "missing",
    payloadSha256,
  });
  orphanDb.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
       payload_sha256, payload_json, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'null', ?)`,
  ).run(
    content.schemaVersion,
    stableJsonSha256(content),
    content.eventKey,
    orphanRunId,
    content.evidenceEpoch,
    content.link,
    content.state,
    payloadSha256,
    AT,
  );
  orphanDb.close();

  const projected = readGenerationReceipt(orphanRunId, { dbPath: orphanDbPath });
  assert.equal(projected.status, "unavailable");
  assert.equal(projected.unavailableReason, "receipt-corrupt");
  assert.equal(projected.run, null);
  assert.equal(projected.history.length, 1);
  assert.match(projected.message, /parent Run is missing/i);
});

test("migration gives an earlier lax receipt table the current insert invariants", () => {
  const oldReceiptPath = path.join(tmp, "old-receipt-schema.db");
  const oldReceiptDb = new DatabaseSync(oldReceiptPath);
  oldReceiptDb.exec(`
    CREATE TABLE cockpit_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      job_class TEXT NOT NULL,
      status TEXT NOT NULL,
      project_id TEXT NOT NULL,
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
    CREATE TABLE generation_receipt_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      event_key TEXT NOT NULL,
      run_id TEXT NOT NULL,
      evidence_epoch TEXT NOT NULL,
      link TEXT NOT NULL,
      state TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      UNIQUE (run_id, event_key)
    );
    -- Simulate the narrower guard installed by an earlier development build.
    CREATE TRIGGER generation_receipt_runs_reject_id_update
    BEFORE UPDATE OF id ON cockpit_jobs
    WHEN NOT (NEW.id IS OLD.id) AND EXISTS (
      SELECT 1 FROM generation_receipt_events WHERE run_id = OLD.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'old id-only guard');
    END;
  `);
  oldReceiptDb.close();

  const migrated = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--conditions=react-server",
      "--import",
      "./tests/setup.mjs",
      "--input-type=module",
      "--eval",
      "const { cockpitDb } = await import('@/lib/server/sqlite'); cockpitDb();",
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, COCKPIT_DB_PATH: oldReceiptPath },
      encoding: "utf8",
    },
  );
  assert.equal(migrated.status, 0, migrated.stderr || migrated.stdout);

  const verify = new DatabaseSync(oldReceiptPath);
  assert.ok(
    verify.prepare("PRAGMA table_info(generation_receipt_events)").all()
      .some((column) => column.name === "schema_version"),
  );
  assert.equal(
    verify.prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE type = 'trigger' AND name IN (
         'generation_receipt_events_validate_insert',
         'generation_receipt_events_require_run'
       )`,
    ).get().n,
    2,
  );
  verify.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, payload_json, result_json,
       created_at, updated_at
     ) VALUES ('old-schema-run', 'render-stage', 'gpu', 'queued', 'project-1',
               '{}', '{}', ?, ?)`,
  ).run(AT, AT);
  assert.throws(
    () => verify.prepare(
      `INSERT INTO generation_receipt_events (
         schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (1, 'short', '', 'old-schema-run', 'epoch', 'intent', 'missing',
                 ?, 'null', ?)`,
    ).run("1".repeat(64), AT),
    /malformed generation receipt event/i,
  );
  assert.throws(
    () => verify.prepare(
      `INSERT INTO generation_receipt_events (
         schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (1, ?, 'initial:intent', 'missing-parent', 'epoch', 'intent',
                 'missing', ?, 'null', ?)`,
    ).run("2".repeat(64), stableJsonSha256(null), AT),
    /requires an existing Run/i,
  );
  verify.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
       payload_sha256, payload_json, recorded_at
     ) VALUES (1, ?, 'initial:intent', 'old-schema-run', 'epoch', 'intent',
               'missing', ?, 'null', ?)`,
  ).run("3".repeat(64), stableJsonSha256(null), AT);
  for (const statement of [
    "UPDATE OR REPLACE cockpit_jobs SET kind = 'other-kind' WHERE id = 'old-schema-run'",
    "UPDATE cockpit_jobs SET job_class = 'cpu' WHERE id = 'old-schema-run'",
    `UPDATE cockpit_jobs SET payload_json = '{"changed":true}' WHERE id = 'old-schema-run'`,
  ]) {
    assert.throws(
      () => verify.prepare(statement).run(),
      /append-only/i,
    );
  }
  assert.doesNotThrow(() => verify.prepare(
    `UPDATE cockpit_jobs
     SET status = 'finished', prompt_id = 'accepted', result_json = '{"ok":true}',
         last_error = 'kept', updated_at = ?, started_at = ?, finished_at = ?
     WHERE id = 'old-schema-run'`,
  ).run(AT, AT, AT));
  verify.close();
});

test("initialization is exactly nine canonical same-epoch initial events", () => {
  for (const [runId, extraEpoch] of [
    ["same-epoch-extra-initial", EPOCH],
    ["other-epoch-extra-initial", `${EPOCH}:other`],
  ]) {
    insertRun(runId);
    ledger.initializeGenerationReceipt({ runId, evidenceEpoch: EPOCH });
    const payloadSha256 = stableJsonSha256(null);
    const content = receiptTypes.generationReceiptEventContent({
      runId,
      evidenceEpoch: extraEpoch,
      eventKey: "initial:extra",
      link: "intent",
      state: "missing",
      payloadSha256,
    });
    db.prepare(
      `INSERT INTO generation_receipt_events (
         schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'null', ?)`,
    ).run(
      content.schemaVersion,
      stableJsonSha256(content),
      content.eventKey,
      runId,
      content.evidenceEpoch,
      content.link,
      content.state,
      payloadSha256,
      AT,
    );

    assert.throws(
      () => ledger.appendGenerationReceiptEvidence({
        runId,
        evidenceEpoch: EPOCH,
        eventKey: "intent:should-not-append",
        link: "intent",
        state: "present",
        payload: { contractVersion: CONTRACT_VERSION, request: "blocked" },
      }),
      /must be initialized/i,
    );
    const projected = readGenerationReceipt(runId);
    assert.equal(projected.status, "unavailable");
    assert.equal(projected.unavailableReason, "receipt-corrupt");
  }
});

test("Run lifecycle errors remain visible beside an explicit incomplete chain", () => {
  const failedId = "failed-receipt-run";
  insertRun(failedId);
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'failed', last_error = ? WHERE id = ?",
  ).run("ComfyUI rejected the submitted graph", failedId);
  ledger.initializeGenerationReceipt({
    runId: failedId,
    evidenceEpoch: EPOCH,
    evidence: {
      intent: {
        state: "present",
        payload: { contractVersion: CONTRACT_VERSION, request: "reference lane" },
      },
    },
  });

  const projected = readGenerationReceipt(failedId);
  assert.equal(projected.status, "available");
  assert.equal(projected.run.status, "failed");
  assert.equal(projected.run.lastError, "ComfyUI rejected the submitted graph");
  assert.equal(projected.links.intent.state, "present");
  assert.equal(projected.links["executed-graph"].state, "not-run");
});

test("a Run without receipt events is explicitly legacy and unreceipted", () => {
  const legacyId = "legacy-run";
  insertRun(legacyId);
  const projected = readGenerationReceipt(legacyId);
  assert.equal(projected.status, "legacy-unreceipted");
  assert.equal(projected.history.length, 0);
  assert.ok(Object.values(projected.links).every((link) => !link.explicit));
  assert.ok(Object.values(projected.links).every((link) => link.state === "missing"));
});

test("missing database creates nothing and missing schema changes no durable state", () => {
  const missingDb = path.join(tmp, "does-not-exist", "missing.db");
  const noDb = readGenerationReceipt("anything", { dbPath: missingDb });
  assert.equal(noDb.status, "unavailable");
  assert.equal(noDb.unavailableReason, "database-missing");
  assert.equal(fs.existsSync(missingDb), false);
  assert.equal(fs.existsSync(`${missingDb}-wal`), false);
  assert.equal(fs.existsSync(`${missingDb}-shm`), false);

  const oldDbPath = path.join(tmp, "old-schema.db");
  const oldDb = new DatabaseSync(oldDbPath);
  oldDb.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE cockpit_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      project_id TEXT NOT NULL,
      shot_id TEXT,
      stage TEXT,
      parent_id TEXT,
      prompt_id TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    INSERT INTO cockpit_jobs (
      id, kind, status, project_id, created_at
    ) VALUES ('legacy-wal-run', 'render-stage', 'finished', 'project-1', '${AT}');
    PRAGMA wal_checkpoint(TRUNCATE);
  `);
  oldDb.close();
  const before = fs.readFileSync(oldDbPath);
  const beforeMtime = fs.statSync(oldDbPath).mtimeMs;

  const noSchema = readGenerationReceipt("anything", { dbPath: oldDbPath });
  assert.equal(noSchema.status, "unavailable");
  assert.equal(noSchema.unavailableReason, "schema-missing");
  assert.deepEqual(fs.readFileSync(oldDbPath), before);
  assert.equal(fs.statSync(oldDbPath).mtimeMs, beforeMtime);

  // WAL readers may create ephemeral -wal/-shm coordination files. Prove the
  // durable database remained byte-identical and no schema/job row was added,
  // which is the Glass Box invariant.
  const verify = new DatabaseSync(oldDbPath, { readOnly: true });
  assert.equal(
    verify.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'generation_receipt_events'",
    ).get().n,
    0,
  );
  assert.equal(verify.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n, 1);
  verify.close();
  assert.deepEqual(fs.readFileSync(oldDbPath), before);
  assert.equal(fs.statSync(oldDbPath).mtimeMs, beforeMtime);
});
