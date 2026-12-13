import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { forensicHash } from "@/lib/forensics/canonical";
import * as store from "@/lib/forensics/store";
import { createKnownLineage } from "@/lib/forensics/known-lineage-server";
import { createCaseReportExport } from "@/lib/forensics/case-report-export";
import { caseArchivePath } from "./fixtures/case-report-export.mjs";

// Found by the reference-corpus lifecycle (2026-11-01): two derived controls declared from one parent, each with
// its own selected receipt. Preflight anchored the second declaration against the first receipt's closure after
// the first declaration's endpoints had been added to it, and the nested receipt export (which anchors against
// the receipt's real closure) then refused a valid selection.
const context = { buildIdentity: { fixture: "declaration anchor" }, hostQualification: { fixture: true } };
context.buildSha = forensicHash(context.buildIdentity);

async function sealedOn(caseId, evidence) {
  const at = new Date().toISOString(), analyzer = { id: "fixture-anchor", version: "1", implementationSha256: "c".repeat(64), environmentSha256: "d".repeat(64) }, parameters = { fixture: "synthetic receipt; no native execution" };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, ordinal: 0, role: "source" }], analyzer, parameters, parametersSha256: forensicHash(parameters), resources: { ramBytes: 1073741824, scratchBytes: 1048576, threads: 1, timeoutSeconds: 30, gpu: false }, createdAt: at };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: at, updatedAt: at, details: { fixture: true } });
  store.transitionAttempt(attempt.id, "queued", "running");
  return store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer, environmentSha256: analyzer.environmentSha256,
    execution: { fixture: true, nativeExecution: false }, outputs: [], findings: [], limitations: ["Synthetic receipt fixture only."], completion: "complete", sealedAt: at }, undefined, { status: "succeeded", details: { fixture: true } });
}

test("each declaration anchors to the selected receipt that really involves one of its endpoints, so sibling derivatives export together", async () => {
  const c = store.createForensicCase({ title: "Declaration anchor" });
  const acquire = (name, bytes) => store.acquireEvidence({ caseId: c.id, originalFilename: name, declaredMime: "application/octet-stream", sourceMethod: "upload", ...context }, (async function* () { yield Buffer.from(bytes); })());
  const parent = await acquire("parent.bin", "parent bytes"), x = await acquire("derived-x.bin", "derived x"), y = await acquire("derived-y.bin", "derived y");
  const rx = await sealedOn(c.id, x), ry = await sealedOn(c.id, y);
  const declare = target => createKnownLineage(c.id, { source: { evidenceId: parent.id, artifact: parent.original }, target: { evidenceId: target.id, artifact: target.original },
    operation: { name: "fixture transformation", tool: null, toolVersion: null, description: "" }, manifest: null, note: "", supersedes: null });
  const dx = await declare(x), dy = await declare(y);
  const result = await createCaseReportExport(c.id, { schema: "forensic-case-report-selection/v1", caseId: c.id, title: "Siblings", notes: [], includeOriginals: false,
    receipts: [rx, ry].map(r => ({ receiptId: r.id, receiptSha256: r.receiptSha256, findingIds: [] })),
    knownTransformations: [dx, dy].map(d => ({ eventId: d.event.id, eventSha256: d.eventSha256 })) });
  const verified = spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", caseArchivePath(result.record), "--expected-sha256", result.record.sha256], { encoding: "utf8", timeout: 30000 });
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(result.report.knownTransformations.map(v => v.event.id), [dx.event.id, dy.event.id]);
});
