import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { executionMemoryFixture } from "./execution-memory-fixtures.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-package-memory-route-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
const { GET } = await import("../app/api/lab/engines/[packageId]/memory/route.ts");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { initializeGenerationReceipt, appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { executionMemoryEventKey } = await import("@/lib/receipts/execution-memory");
after(() => { delete process.env.COCKPIT_DB_PATH; fs.rmSync(tmp, { recursive: true, force: true }); });

const packageId = "memory-route-fixture";
const read = (query = "") => GET(new Request(`http://fixture/api/lab/engines/${packageId}/memory${query}`), { params: Promise.resolve({ packageId }) });
test("real GET creates no absent DB, bounds requests, leaves historical Runs unmeasured, and reads an exact failed execution fact without output", async () => {
  const unavailable = await read();
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).status, "unavailable");
  assert.equal(fs.existsSync(process.env.COCKPIT_DB_PATH), false, "GET never initializes a database");
  for (const query of ["?limit=51", "?asOf=50", "?asOf=50&before=51"]) assert.equal((await read(query)).status, 400);
  assert.equal(fs.existsSync(process.env.COCKPIT_DB_PATH), false);
  const db = cockpitDb();
  const runId = randomUUID(), promptId = randomUUID(), epoch = "memory-route-fixture";
  const graph = { "1": { class_type: "FixtureSampler", inputs: { seed: 42 } } }, graphSha = stableJsonSha256(graph);
  const at = "2026-09-30T12:00:00.000Z";
  db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, prompt_id, payload_json, result_json, created_at, updated_at, finished_at)
    VALUES (?, 'render-stage', 'gpu', 'failed', 'fixture', 'shot', 'clip', ?, '{}', '{}', ?, ?, ?)`)
    .run(runId, promptId, at, at, at);
  initializeGenerationReceipt({ runId, evidenceEpoch: epoch, evidence: {
    "workflow-package": { state: "present", payload: { contractVersion: 1, packageId,
      revisionId: `${packageId}@sha256:${"a".repeat(64)}`, rawSourceSha256: "a".repeat(64), sourceGraphSha256: "b".repeat(64), modelManifest: { manifestSha256: "c".repeat(64) } } },
    "submitted-graph": { state: "present", payload: { contractVersion: 1, promptId, graph, graphSha256: graphSha } },
  } });
  assert.equal((await (await read()).json()).scan.verifiedObservations, 0, "historical package Run gets no invented memory");
  const payload = executionMemoryFixture(runId, promptId, graphSha);
  payload.outcome = "failed";
  payload.metrics.swapFreeMin.valueBytes = -0;
  const eventKey = executionMemoryEventKey(payload);
  appendGenerationReceiptEvidence({ runId, evidenceEpoch: epoch, eventKey, link: "measurements", state: "present", payload });
  const count = () => db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events").get().n;
  const before = count();
  const response = await read();
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store");
  const report = await response.json(), row = report.groups[0].rows[0];
  assert.equal(report.scan.verifiedObservations, 1);
  assert.equal(report.groups[0].completeRecordedConfiguration, false);
  assert.equal(row.runId, runId); assert.equal(row.runStatus, "failed");
  assert.equal(row.observation.outcome, "failed");
  assert.equal(row.eventKey, eventKey);
  assert.equal(Object.is(row.observation.metrics.swapFreeMin.valueBytes, -0), true, "canonical receipt JSON preserves the recorded numeric identity");
  assert.equal(executionMemoryEventKey(row.observation), eventKey);
  assert.equal(count(), before, "reading never appends or repairs evidence");
});
