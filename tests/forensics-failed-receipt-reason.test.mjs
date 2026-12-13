import { test } from "node:test";
import assert from "node:assert/strict";
const store = await import("@/lib/forensics/store");
const jobs = await import("@/lib/projects/gpu-job-store");
const { ForensicError } = await import("@/lib/forensics/contracts");
const { forensicHash } = await import("@/lib/forensics/canonical");
const { ForensicClassifiedRefusal, FORENSIC_GENERIC_FAILURE_DETAIL, workerFailureRecord } = await import("@/lib/forensics/failure-reasons");
const { validateMetadataContextOutputs } = await import("@/lib/forensics/metadata-context-read-server");
const { instrumentStatus, receiptFailureDetail } = await import("@/lib/forensics/investigation-map");
const { investigationGuide } = await import("@/lib/forensics/investigation-guide");
const { adoptedMetadataContext } = await import("./fixtures/metadata-context-adopted.mjs");
const { LEAKY_STDERR, parserDiagnosticFailure, unwrittenOutputFailure } = await import("./fixtures/forensic-worker-failure.mjs");

const REASON = "A parser diagnostic prevents successful bounded metadata context coverage.";

test("only a classified refusal states a reason, and the sealed text is the registry sentence, never the error's message", () => {
  const classified = new ForensicClassifiedRefusal("metadata-parser-diagnostic", 409, "metadata-context-integrity");
  assert.ok(classified instanceof ForensicError, "a classified refusal stays an ordinary fail-closed ForensicError");
  assert.deepEqual([classified.message, classified.status, classified.code], [REASON, 409, "metadata-context-integrity"]);
  const record = workerFailureRecord(classified);
  assert.deepEqual(record.failure, { schema: "forensic-worker-failure/v1", class: "output-validation", code: "metadata-parser-diagnostic" });
  assert.match(record.detail, /^Output validation refused the analyzer result \(metadata-parser-diagnostic\): A parser diagnostic prevents successful bounded metadata context coverage\./);
  classified.message = "/home/private-host leaked text";
  assert.equal(workerFailureRecord(classified).detail, record.detail, "a changed message cannot alter the sealed sentence");
  for (const error of [new ForensicError(`Metadata read failed at /home/private-host/x: ${LEAKY_STDERR}`, 409, "metadata-context-integrity"), new Error("ENOENT: no such file /tmp/scratch/a"), new TypeError("x is undefined"), "string", null,
    Object.assign(new ForensicError("leak /etc/shadow", 409, "metadata-context-integrity"), { reasonCode: "metadata-parser-diagnostic" }),
    Object.defineProperty(new ForensicClassifiedRefusal("metadata-parser-diagnostic", 409, "x"), "reasonCode", { value: "not-registered" })])
    assert.deepEqual(workerFailureRecord(error), { detail: FORENSIC_GENERIC_FAILURE_DETAIL, failure: null });
  assert.throws(() => new ForensicClassifiedRefusal("not-registered", 409, "x"), "an unregistered code cannot be constructed");
});

test("the metadata context validator raises the classified refusal for a retained parser diagnostic", async () => {
  for (const analyzerId of ["metadata", "container"]) {
    const f = await adoptedMetadataContext({ analyzerId, stderr: Buffer.from(LEAKY_STDERR) });
    await assert.rejects(validateMetadataContextOutputs(f.spec, f.attempt.id, f.outputs, f.execution, f.findings, f.limitations),
      error => error instanceof ForensicClassifiedRefusal && error.reasonCode === "metadata-parser-diagnostic" && error.code === "metadata-context-integrity" && error.message === REASON);
  }
});

test("worker: a parser diagnostic seals a failed receipt that states the classified reason and leaks nothing", async () => {
  const { run, receipt, attemptId } = await parserDiagnosticFailure("container"), spec = run.experiment;
  assert.equal(store.getAttempt(attemptId).status, "failed"); assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.equal(receipt.completion, "failed", "the analysis does not report success");
  assert.equal(receipt.execution.service, undefined, "no unverified service result is sealed as the receipt's execution");
  assert.deepEqual(receipt.execution.failure, { schema: "forensic-worker-failure/v1", class: "output-validation", code: "metadata-parser-diagnostic" });
  assert.match(receipt.execution.detail, /Output validation refused the analyzer result \(metadata-parser-diagnostic\): A parser diagnostic prevents successful bounded metadata context coverage\./);
  assert.deepEqual(receipt.findings.map(f => [f.id, f.kind, f.value]), [["analysis-unavailable", "unknown", receipt.execution.detail]], "no observation is published");
  assert.equal(receipt.limitations[0], receipt.execution.detail);
  const sealed = JSON.stringify(receipt);
  for (const leak of ["missing mandatory atoms", "broken header", "/home/private-host", "Invalid data found", "0xaaaa"]) assert.ok(!sealed.includes(leak), `sealed receipt contains ${leak}`);
  assert.equal(forensicHash((({ receiptSha256, ...material }) => material)(receipt)), receipt.receiptSha256, "the failed receipt stays sealed and verifiable");
  const detail = store.getCaseDetail(spec.caseId), row = instrumentStatus(detail, run.evidence.id).find(r => r.analyzerId === "container");
  assert.deepEqual([row.state, row.code], ["failed", "metadata-parser-diagnostic"]);
  const guide = investigationGuide({ detail, evidenceId: run.evidence.id, tools: [{ id: "container", label: "Container & streams", available: true, reason: null }], inputLimit: () => undefined, findings: null, lineages: null });
  const explained = guide.instruments.find(i => i.analyzerId === "container");
  assert.equal(explained.explanation, `Cockpit refused to seal a successful result. Its receipt records: ${receipt.execution.detail}`, "the Guide quotes the receipt's own retained reason");
  assert.equal(explained.next.receiptId, attemptId);
});

test("worker: an unexpected failure keeps the generic sentence; its raw error text and paths stay out of the receipt", async () => {
  const { run, receipt, attemptId, scratch } = await unwrittenOutputFailure("c2pa", {}, "opaque.jpg", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("exact opaque original")])), spec = run.experiment;
  assert.equal(receipt.completion, "failed"); assert.equal(store.getAttempt(attemptId).status, "failed");
  assert.equal(receipt.execution.detail, FORENSIC_GENERIC_FAILURE_DETAIL);
  assert.equal(receipt.execution.failure, undefined, "an unclassified failure records no classification");
  assert.deepEqual(Object.keys(receipt.execution).sort(), ["application", "detail", "launch", "outcome", "preparation"], "the generic failure receipt keeps its pre-#68 shape");
  const sealed = JSON.stringify(receipt);
  for (const leak of [scratch.outputs, "never-written", "ENOENT", "/tmp/"]) assert.ok(!sealed.includes(leak), `sealed receipt contains ${leak}`);
  const detail = store.getCaseDetail(spec.caseId), row = instrumentStatus(detail, run.evidence.id).find(r => r.analyzerId === "c2pa");
  assert.deepEqual([row.state, row.code], ["failed", null]);
  const guide = investigationGuide({ detail, evidenceId: run.evidence.id, tools: [{ id: "c2pa", label: "Content Credentials", available: true, reason: null }], inputLimit: () => undefined, findings: null, lineages: null });
  assert.equal(guide.instruments.find(i => i.analyzerId === "c2pa").explanation, `The attempt ended without a complete result. Its receipt records: ${FORENSIC_GENERIC_FAILURE_DETAIL}`);
});

test("the Guide never shows a service error message; native failures keep their recorded code only", () => {
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, art = { id: id(900), sha256: "1".repeat(64), byteLength: 10, role: "encoded-original", storage: "originals", objectKey: "1".repeat(64) };
  const evidence = { id: id(11), caseId: id(1), originalFilename: "x.mov", declaredMime: "video/quicktime", original: art };
  const spec = { id: id(100), caseId: id(1), inputs: [{ evidenceId: evidence.id, artifact: art, role: "source", ordinal: 0 }], analyzer: { id: "container", version: "2" }, parameters: {} };
  const receipt = { id: id(300), caseId: id(1), experimentId: spec.id, attemptId: id(300), analyzer: { id: "container", version: "2" }, completion: "failed", findings: [], outputs: [], inputs: [{ id: art.id }], limitations: [], sealedAt: "2026-11-01T00:00:00Z", receiptSha256: "2".repeat(64),
    execution: { service: { error: { code: "parser-failed", message: "/home/private-host/zb stderr: broken header" } }, detail: "would not be shown", outcome: "failed" } };
  const detail = { case: { id: id(1), title: "t", status: "open" }, evidence: [evidence], experiments: [spec], attempts: [{ id: id(300), experimentId: spec.id, status: "failed" }], receipts: [receipt], derivations: [], audit: [] };
  const g = investigationGuide({ detail, evidenceId: evidence.id, tools: [{ id: "container", label: "Container & streams", available: true, reason: null }], inputLimit: () => undefined, findings: null, lineages: null });
  const row = g.instruments.find(i => i.analyzerId === "container");
  assert.equal(row.explanation, "The attempt ended without a complete result (parser-failed). Its receipt records what happened; it measured nothing.");
  assert.ok(!row.explanation.includes("/home") && !row.explanation.includes("broken header"));
  assert.equal(receiptFailureDetail(receipt), null, "a service-executed receipt never yields a displayed detail");
  assert.equal(receiptFailureDetail({ ...receipt, completion: "complete", execution: { outcome: "succeeded", detail: "x" } }), null, "only failed receipts state a failure reason");
  assert.deepEqual(receiptFailureDetail({ ...receipt, execution: { outcome: "failed", detail: "Recorded sentence.", failure: { schema: "forensic-worker-failure/v1", class: "output-validation", code: "metadata-parser-diagnostic" } } }), { detail: "Recorded sentence.", classified: true });
});
