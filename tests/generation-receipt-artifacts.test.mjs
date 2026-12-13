import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-receipt-artifacts-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");

const { cockpitDb } = await import("@/lib/server/sqlite");
const ledger = await import("@/lib/receipts/ledger");
const artifacts = await import("@/lib/receipts/artifacts");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const receiptTypes = await import("@/lib/receipts/types");

const db = cockpitDb();
const EPOCH = "artifact-contract-v2:test";
const AT = "2026-07-13T22:00:00.000Z";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);
const SHA_D = "d".repeat(64);

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function insertRun(runId) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'queued', 'artifact-project', ?, 'clip',
               '{}', '{}', ?, ?)`,
  ).run(runId, `${runId}-shot`, AT, AT);
  ledger.initializeGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    recordedAt: AT,
  });
}

function locator(filename, type = "output") {
  return { filename, subfolder: "receipt-tests", type };
}

function appendV1Artifact({ runId, link, sha256, filename }) {
  return ledger.appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: `${link}:legacy-present`,
    link,
    state: "present",
    recordedAt: AT,
    payload: {
      contractVersion: receiptTypes.GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactId: `sha256:${sha256}`,
      sha256,
      byteLength: 12,
      mediaKind: link === "input-artifact" ? "image" : "video",
      locator: locator(filename, link === "input-artifact" ? "input" : "output"),
    },
  });
}

function presentBinding(runId, direction, role, ordinal = 0) {
  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available");
  const pool = direction === "input" ? receipt.artifacts.inputs : receipt.artifacts.outputs;
  const binding = pool.find(
    (candidate) => candidate.role === role && candidate.ordinal === ordinal,
  );
  assert.ok(binding, `missing ${direction} ${role}:${ordinal}`);
  assert.equal(binding.state, "present");
  assert.ok(binding.identity);
  return binding;
}

function reference(binding, runId) {
  return {
    runId,
    bindingId: binding.bindingId,
    artifactId: binding.identity.artifactId,
  };
}

function runArtifactTerminalWriter({ runId, state }) {
  const script = `
    const artifacts = await import("@/lib/receipts/artifacts");
    const runId = process.env.ARTIFACT_RACE_RUN_ID;
    const state = process.env.ARTIFACT_RACE_STATE;
    const bindingId = artifacts.generationReceiptArtifactBindingId({
      link: "output-artifact",
      role: "race-output",
      ordinal: 0,
    });
    const base = {
      runId,
      evidenceEpoch: ${JSON.stringify(EPOCH)},
      link: "output-artifact",
      role: "race-output",
      ordinal: 0,
      mediaKind: "video",
      producer: { state: "present", runId, bindingId },
      derivedFrom: { state: "not-applicable", reason: "Concurrency fixture." },
    };
    try {
      const result = state === "present"
        ? artifacts.appendGenerationReceiptArtifact({
            ...base,
            state,
            artifact: {
              sha256: ${JSON.stringify(SHA_C)},
              byteLength: 3,
              locator: { filename: "race.mp4", subfolder: "receipt-tests", type: "output" },
            },
          })
        : artifacts.appendGenerationReceiptArtifact({
            ...base,
            state: "failed",
            reason: "Competing terminal failure.",
          });
      process.stdout.write(JSON.stringify({ ok: true, state, inserted: result.inserted }));
    } catch (error) {
      process.stdout.write(JSON.stringify({
        ok: false,
        state,
        message: error instanceof Error ? error.message : String(error),
      }));
    }
  `;
  const child = spawn(process.execPath, [
    "--experimental-strip-types",
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "--disable-warning=ExperimentalWarning",
    "--conditions",
    "react-server",
    "--import",
    "./tests/setup.mjs",
    "--input-type=module",
    "--eval",
    script,
  ], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      COCKPIT_DB_PATH: process.env.COCKPIT_DB_PATH,
      ARTIFACT_RACE_RUN_ID: runId,
      ARTIFACT_RACE_STATE: state,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Artifact terminal writer exited ${code}: ${stderr || stdout}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(new Error(`Artifact terminal writer returned invalid JSON: ${stdout}\n${stderr}`, {
          cause: error,
        }));
      }
    });
  });
}

test("the additive artifact contract preserves the v1 envelope and projects v1 provenance as unknown", () => {
  assert.equal(receiptTypes.GENERATION_RECEIPT_SCHEMA_VERSION, 1);
  assert.equal(receiptTypes.GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION, 1);
  assert.equal(receiptTypes.GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION, 2);
  assert.deepEqual(receiptTypes.GENERATION_RECEIPT_LINKS, [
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

  const runId = "artifact-v1-compatibility";
  insertRun(runId);
  appendV1Artifact({
    runId,
    link: "input-artifact",
    sha256: SHA_A,
    filename: "legacy-input.png",
  });
  appendV1Artifact({
    runId,
    link: "output-artifact",
    sha256: SHA_B,
    filename: "legacy-output.mp4",
  });

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available");
  assert.equal(receipt.artifacts.inputs.length, 1);
  assert.equal(receipt.artifacts.outputs.length, 1);
  for (const binding of [...receipt.artifacts.inputs, ...receipt.artifacts.outputs]) {
    assert.equal(binding.contractVersion, 1);
    assert.match(binding.bindingId, /^legacy:(input-artifact|output-artifact):[a-f0-9]{64}$/);
    assert.equal(binding.role, null);
    assert.equal(binding.ordinal, null);
    assert.equal(binding.producer.state, "missing");
    assert.match(binding.producer.reason, /did not record producer/i);
    assert.equal(binding.derivedFrom.state, "missing");
    assert.match(binding.derivedFrom.reason, /did not record derived-from/i);
  }
  assert.equal(receipt.links["input-artifact"].latestEvent.eventKey, "input-artifact:legacy-present");
  assert.equal(receipt.links["output-artifact"].latestEvent.eventKey, "output-artifact:legacy-present");
  assert.deepEqual(
    db.prepare(
      "SELECT DISTINCT schema_version FROM generation_receipt_events WHERE run_id = ?",
    ).all(runId).map((row) => row.schema_version),
    [1],
  );
});

test("mixed v1/v2 receipts preserve multiple roles, ordinals, edges, and latest-link compatibility", () => {
  const producerRunId = "artifact-legacy-producer";
  insertRun(producerRunId);
  appendV1Artifact({
    runId: producerRunId,
    link: "output-artifact",
    sha256: SHA_A,
    filename: "source.mp4",
  });
  const legacyOutput = readGenerationReceipt(producerRunId).artifacts.outputs[0];
  assert.match(legacyOutput.bindingId, /^legacy:output-artifact:/);

  const runId = "artifact-v2-bundle";
  insertRun(runId);
  artifacts.appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: EPOCH,
    link: "input-artifact",
    role: "source-clip",
    ordinal: 0,
    mediaKind: "video",
    state: "present",
    producer: {
      state: "present",
      runId: producerRunId,
      bindingId: legacyOutput.bindingId,
    },
    derivedFrom: { state: "not-applicable", reason: "Direct prior-Run output." },
    artifact: { sha256: SHA_A, byteLength: 12, locator: locator("source.mp4", "input") },
  });
  artifacts.appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: EPOCH,
    link: "input-artifact",
    role: "tracked-mask",
    ordinal: 0,
    mediaKind: "mask-video",
    state: "present",
    producer: { state: "not-applicable", reason: "Explicit source upload." },
    derivedFrom: { state: "not-applicable", reason: "Original source bytes." },
    artifact: { sha256: SHA_B, byteLength: 14, locator: locator("mask.mp4", "input") },
  });

  const source = presentBinding(runId, "input", "source-clip");
  const mask = presentBinding(runId, "input", "tracked-mask");
  for (const [ordinal, sha256] of [[0, SHA_C], [1, SHA_C]]) {
    const bindingId = artifacts.generationReceiptArtifactBindingId({
      link: "output-artifact",
      role: "chunk",
      ordinal,
    });
    artifacts.appendGenerationReceiptArtifact({
      runId,
      evidenceEpoch: EPOCH,
      link: "output-artifact",
      role: "chunk",
      ordinal,
      mediaKind: "video",
      state: "present",
      producer: { state: "present", runId, bindingId },
      derivedFrom: {
        state: "present",
        artifacts: [reference(source, runId), reference(mask, runId)],
      },
      artifact: {
        sha256,
        byteLength: 20 + ordinal,
        locator: locator(`chunk-${ordinal}.mp4`),
      },
    });
  }

  const previewBindingId = artifacts.generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: "preview",
    ordinal: 0,
  });
  const previewBase = {
    runId,
    evidenceEpoch: EPOCH,
    link: "output-artifact",
    role: "preview",
    ordinal: 0,
    mediaKind: "image",
    producer: { state: "present", runId, bindingId: previewBindingId },
    derivedFrom: { state: "present", artifacts: [reference(source, runId)] },
  };
  artifacts.appendGenerationReceiptArtifact({
    ...previewBase,
    state: "not-run",
    reason: "Preview has not been extracted yet.",
  });
  let receipt = readGenerationReceipt(runId);
  const pending = receipt.artifacts.outputs.find((binding) => binding.bindingId === previewBindingId);
  assert.equal(pending.state, "not-run");
  assert.equal(pending.mediaKind, "image");
  assert.equal(pending.identity, null);
  artifacts.appendGenerationReceiptArtifact({
    ...previewBase,
    state: "present",
    artifact: { sha256: SHA_D, byteLength: 8, locator: locator("preview.png") },
  });

  const chunks = [
    presentBinding(runId, "output", "chunk", 0),
    presentBinding(runId, "output", "chunk", 1),
  ];
  const finalBindingId = artifacts.generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: "final-concat",
    ordinal: 0,
  });
  artifacts.appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: EPOCH,
    link: "output-artifact",
    role: "final-concat",
    ordinal: 0,
    mediaKind: "video",
    state: "present",
    producer: { state: "present", runId, bindingId: finalBindingId },
    derivedFrom: {
      state: "present",
      artifacts: chunks.map((binding) => reference(binding, runId)),
    },
    artifact: { sha256: SHA_D, byteLength: 42, locator: locator("final.mp4") },
  });

  receipt = readGenerationReceipt(runId);
  assert.equal(receipt.artifacts.inputs.length, 2);
  assert.equal(receipt.artifacts.outputs.length, 4);
  assert.deepEqual(
    receipt.artifacts.outputs.map(({ role, ordinal }) => [role, ordinal]),
    [["chunk", 0], ["chunk", 1], ["preview", 0], ["final-concat", 0]],
  );
  assert.equal(chunks[0].identity.artifactId, chunks[1].identity.artifactId);
  assert.notEqual(chunks[0].bindingId, chunks[1].bindingId);
  const preview = receipt.artifacts.outputs.find((binding) => binding.role === "preview");
  assert.equal(preview.state, "present");
  assert.equal(preview.latestEvent.eventKey, `artifact:${previewBindingId}:present`);
  const final = receipt.artifacts.outputs.find((binding) => binding.role === "final-concat");
  assert.equal(final.producer.runId, runId);
  assert.equal(final.producer.bindingId, final.bindingId);
  assert.equal(final.derivedFrom.artifacts.length, 2);
  assert.equal(
    receipt.links["output-artifact"].latestEvent.eventKey,
    `artifact:${finalBindingId}:present`,
  );
  assert.ok(receipt.history.every((event) => event.schemaVersion === 1));
});

test("artifact v2 contracts and the deep adapter reject malformed or dangling evidence atomically", () => {
  const runId = "artifact-invalid-contract";
  insertRun(runId);
  const before = db.prepare(
    "SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?",
  ).get(runId).count;
  const bindingId = "output:final:0";
  const common = {
    contractVersion: receiptTypes.GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
    bindingId,
    role: "final",
    ordinal: 0,
    mediaKind: "video",
    producer: { state: "present", runId, bindingId },
    derivedFrom: { state: "not-applicable", reason: "Text-only generation." },
  };

  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: EPOCH,
      eventKey: "invalid:non-present-identity",
      link: "output-artifact",
      state: "not-run",
      payload: {
        ...common,
        reason: "Not run.",
        artifactId: `sha256:${SHA_A}`,
        sha256: SHA_A,
        byteLength: 1,
        locator: locator("impossible.mp4"),
      },
    }),
    /cannot claim an exact artifact identity/i,
  );
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: EPOCH,
      eventKey: "invalid:producer",
      link: "output-artifact",
      state: "present",
      payload: {
        ...common,
        producer: { state: "present", runId: "another-run", bindingId },
        artifactId: `sha256:${SHA_A}`,
        sha256: SHA_A,
        byteLength: 1,
        locator: locator("wrong-producer.mp4"),
      },
    }),
    /event Run as producer/i,
  );
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: EPOCH,
      eventKey: "invalid:missing-media-kind",
      link: "output-artifact",
      state: "failed",
      payload: {
        ...common,
        mediaKind: undefined,
        reason: "Failed before bytes existed.",
      },
    }),
    /stable plain JSON|mediaKind must be a non-empty string/i,
  );
  assert.throws(
    () => ledger.appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: EPOCH,
      eventKey: "invalid:unknown-contract",
      link: "output-artifact",
      state: "not-run",
      payload: {
        ...common,
        contractVersion: 3,
        reason: "Unknown contract.",
      },
    }),
    /unsupported contractVersion 3/i,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
      .get(runId).count,
    before,
  );

  assert.throws(
    () => artifacts.appendGenerationReceiptArtifact({
      runId,
      evidenceEpoch: EPOCH,
      link: "input-artifact",
      role: "source-clip",
      ordinal: 0,
      mediaKind: "video",
      state: "present",
      producer: {
        state: "present",
        runId: "missing-producer-run",
        bindingId: "output:source:0",
      },
      derivedFrom: { state: "not-applicable", reason: "Direct producer output." },
      artifact: { sha256: SHA_A, byteLength: 1, locator: locator("missing.mp4", "input") },
    }),
    /has no available Generation Receipt|does not exist/i,
  );
  assert.throws(
    () => artifacts.appendGenerationReceiptArtifact({
      runId,
      evidenceEpoch: EPOCH,
      link: "output-artifact",
      role: "result",
      ordinal: 0,
      mediaKind: "video",
      state: "present",
      producer: {
        state: "present",
        runId,
        bindingId: "output:result:0",
      },
      derivedFrom: {
        state: "present",
        artifacts: [{
          runId,
          bindingId: "input:missing-source:0",
          artifactId: `sha256:${SHA_A}`,
        }],
      },
      artifact: { sha256: SHA_B, byteLength: 2, locator: locator("dangling.mp4") },
    }),
    /does not exist/i,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
      .get(runId).count,
    before,
  );
});

test("artifact metadata is immutable and present/failed states are terminal", () => {
  const runId = "artifact-binding-lifecycle";
  insertRun(runId);
  const bindingId = artifacts.generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: "result",
    ordinal: 0,
  });
  const base = {
    runId,
    evidenceEpoch: EPOCH,
    link: "output-artifact",
    role: "result",
    ordinal: 0,
    mediaKind: "video",
    producer: { state: "present", runId, bindingId },
    derivedFrom: { state: "not-applicable", reason: "Text-only generation." },
  };
  artifacts.appendGenerationReceiptArtifact({
    ...base,
    state: "not-run",
    reason: "Queued but not executed.",
  });
  assert.throws(
    () => artifacts.appendGenerationReceiptArtifact({
      ...base,
      mediaKind: "audio",
      state: "missing",
      reason: "Wrong declared kind.",
    }),
    /changed its immutable binding metadata/i,
  );
  const terminal = {
    ...base,
    state: "present",
    artifact: { sha256: SHA_A, byteLength: 5, locator: locator("result.mp4") },
  };
  assert.equal(artifacts.appendGenerationReceiptArtifact(terminal).inserted, true);
  assert.equal(artifacts.appendGenerationReceiptArtifact(terminal).inserted, false);
  assert.throws(
    () => artifacts.appendGenerationReceiptArtifact({
      ...base,
      state: "failed",
      reason: "A late writer tried to replace success.",
    }),
    /already terminal \(present\)/i,
  );

  // The low-level event ledger validates one event at a time. If a direct
  // client bypasses the artifact adapter, the read projection must still expose
  // the contradictory terminal transition as receipt corruption.
  ledger.appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "direct-bypass:late-failure",
    link: "output-artifact",
    state: "failed",
    payload: {
      contractVersion: receiptTypes.GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
      bindingId,
      role: "result",
      ordinal: 0,
      mediaKind: "video",
      producer: { state: "present", runId, bindingId },
      derivedFrom: { state: "not-applicable", reason: "Text-only generation." },
      reason: "Bypassed the binding lifecycle adapter.",
    },
  });
  const corrupt = readGenerationReceipt(runId);
  assert.equal(corrupt.status, "unavailable");
  assert.equal(corrupt.unavailableReason, "receipt-corrupt");
  assert.match(corrupt.message, /after terminal present/i);
});

test("the reader rejects a repeated binding whose media kind changes", () => {
  const runId = "artifact-media-kind-drift";
  insertRun(runId);
  const bindingId = "output:preview:0";
  const producer = { state: "present", runId, bindingId };
  const derivedFrom = { state: "not-applicable", reason: "No artifact dependency." };
  artifacts.appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: EPOCH,
    link: "output-artifact",
    role: "preview",
    ordinal: 0,
    mediaKind: "image",
    producer,
    derivedFrom,
    state: "not-run",
    reason: "Not extracted.",
  });
  ledger.appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "direct-bypass:media-kind-drift",
    link: "output-artifact",
    state: "missing",
    payload: {
      contractVersion: receiptTypes.GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
      bindingId,
      role: "preview",
      ordinal: 0,
      mediaKind: "video",
      producer,
      derivedFrom,
      reason: "Wrong media declaration.",
    },
  });
  const corrupt = readGenerationReceipt(runId);
  assert.equal(corrupt.status, "unavailable");
  assert.equal(corrupt.unavailableReason, "receipt-corrupt");
  assert.match(corrupt.message, /changed immutable metadata/i);
});

test("competing process writers cannot append contradictory terminal artifact states", async () => {
  const runId = "artifact-terminal-writer-race";
  insertRun(runId);
  const bindingId = artifacts.generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: "race-output",
    ordinal: 0,
  });
  const base = {
    runId,
    evidenceEpoch: EPOCH,
    link: "output-artifact",
    role: "race-output",
    ordinal: 0,
    mediaKind: "video",
    producer: { state: "present", runId, bindingId },
    derivedFrom: { state: "not-applicable", reason: "Concurrency fixture." },
  };
  artifacts.appendGenerationReceiptArtifact({
    ...base,
    state: "not-run",
    reason: "Waiting for one terminal writer.",
  });

  const results = await Promise.all([
    runArtifactTerminalWriter({ runId, state: "present" }),
    runArtifactTerminalWriter({ runId, state: "failed" }),
  ]);
  const winners = results.filter((result) => result.ok);
  const rejected = results.filter((result) => !result.ok);
  assert.equal(winners.length, 1, JSON.stringify(results));
  assert.equal(winners[0].inserted, true);
  assert.equal(rejected.length, 1, JSON.stringify(results));
  assert.match(rejected[0].message, /already terminal \((present|failed)\)/i);

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available");
  const binding = receipt.artifacts.outputs.find(
    (candidate) => candidate.bindingId === bindingId,
  );
  assert.ok(binding);
  assert.equal(binding.state, winners[0].state);
  assert.equal(
    receipt.history.filter(
      (event) => event.payload?.bindingId === bindingId,
    ).length,
    2,
  );
});

test("artifact bundle reads are read-only and do not append or revise evidence", () => {
  const runId = "artifact-read-only";
  insertRun(runId);
  artifacts.appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: EPOCH,
    link: "input-artifact",
    role: "source-image",
    ordinal: 0,
    mediaKind: "image",
    state: "present",
    producer: { state: "not-applicable", reason: "User upload." },
    derivedFrom: { state: "not-applicable", reason: "Original source bytes." },
    artifact: { sha256: SHA_A, byteLength: 10, locator: locator("source.png", "input") },
  });
  const before = db.prepare(
    `SELECT sequence, event_id, event_key, payload_sha256, payload_json
     FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence`,
  ).all(runId);

  const first = readGenerationReceipt(runId);
  const second = readGenerationReceipt(runId);
  assert.deepEqual(second, first);
  assert.deepEqual(
    db.prepare(
      `SELECT sequence, event_id, event_key, payload_sha256, payload_json
       FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence`,
    ).all(runId),
    before,
  );
});
