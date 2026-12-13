import { test } from "node:test";
import assert from "node:assert/strict";
import { cockpitDb } from "@/lib/server/sqlite";
import { buildTraceSnapshot } from "@/lib/trace/snapshot";
import { telemetryDashboardData } from "@/lib/qa/intelligence";

test("Glass Box job nodes link only their joined telemetry attempt, with distinct Run and case IDs", async context => {
  context.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const db = cockpitDb();
  const stamp = new Date().toISOString();
  for (const id of ["durable-run-A", "durable-run-without-attempt"]) {
    db.prepare("INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at) VALUES (?, 'render-stage', 'gpu', 'succeeded', 'fixture-project', '{}', '{}', ?, ?)").run(id, stamp, stamp);
  }
  db.prepare("INSERT INTO telemetry_render_attempts (id,job_id,kind,status,created_at,updated_at) VALUES (?,?, 'render-stage','succeeded',?,?)").run("case A/encoded", "durable-run-A", stamp, stamp);
  // A superficially matching ID must not substitute for the canonical job_id join.
  db.prepare("INSERT INTO telemetry_render_attempts (id,job_id,kind,status,created_at,updated_at) VALUES (?,?, 'render-stage','succeeded',?,?)").run("durable-run-without-attempt", "unrelated-run", stamp, stamp);
  const snapshot = await buildTraceSnapshot();
  const linked = snapshot.nodes.find(node => node.id === "job:durable-run-A");
  const unlinked = snapshot.nodes.find(node => node.id === "job:durable-run-without-attempt");
  assert.ok(linked && unlinked, "both actual durable jobs stay visible");
  assert.equal(linked.caseHref, "/telemetry?case=case%20A%2Fencoded", "Telemetry case expects the attempt ID, never the durable Run ID");
  assert.equal(Object.hasOwn(unlinked, "caseHref"), false, "missing attempt must not fabricate a case or open a stranger");
  const caseId = new URL(linked.caseHref, "http://localhost").searchParams.get("case");
  assert.equal(db.prepare("SELECT job_id FROM telemetry_render_attempts WHERE id = ?").get(caseId).job_id, "durable-run-A");
  const selected = telemetryDashboardData({ caseId }).forensics.cases.find(entry => entry.id === caseId);
  assert.equal(selected?.run?.id, "durable-run-A", "the destination's real exact-case reader resolves the same durable Run");
});
