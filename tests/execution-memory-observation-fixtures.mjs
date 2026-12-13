import { executionMemoryFixture } from "./execution-memory-fixtures.mjs";
import { executionMemoryEventKey } from "@/lib/receipts/execution-memory";

export const MEMORY_PACKAGE = "fixture-ltx";
export function memoryRow(sequence = 10, runId = `memory-run-${sequence}`) {
  const payload = executionMemoryFixture(runId, `prompt-${runId}`, "a".repeat(64));
  payload.executedGraphSha256 = payload.submittedGraphSha256;
  payload.rig.driverVersion = "fixture-driver";
  payload.workload = {
    source: "receipt-bindings", packageId: MEMORY_PACKAGE,
    revisionId: `${MEMORY_PACKAGE}@sha256:${"b".repeat(64)}`, modelManifestSha256: "c".repeat(64),
    requested: { width: 1280, height: 720, fps: 24, durationSeconds: 5 },
    bound: { width: 1280, height: 720, fps: 24, frameCount: 121, durationSeconds: 5 },
  };
  return { eventId: `event-${sequence}`, eventKey: executionMemoryEventKey(payload), sequence,
    recordedAt: "2026-09-30T12:00:00.000Z", runId, runStatus: "succeeded", recordedFactsForRun: 1, observation: payload };
}
export function resealMemoryRow(row) {
  row.eventKey = executionMemoryEventKey(row.observation);
  return row;
}
export function memoryCandidate(row) {
  return { runId: row.runId, eventKey: row.eventKey, sequence: row.sequence, recordedFactsForRun: row.recordedFactsForRun };
}
/** Injected already-verified reader projection, not a forged production receipt. */
export function memoryReceipt(rows, packageId = MEMORY_PACKAGE) {
  return { status: "available", run: { id: rows[0].runId, status: rows[0].runStatus },
    history: [{ link: "workflow-package", state: "present", sequence: 1, payload: { packageId } },
      ...rows.map((row) => ({ ...row, link: "measurements", state: "present", payload: row.observation }))],
    memoryObservations: rows.map((row) => row.observation) };
}
