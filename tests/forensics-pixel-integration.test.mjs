import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { readPixelInspection, validatePixelOutputs } from "@/lib/forensics/pixel-read-server";
import { admitForensicExperiment } from "@/lib/forensics/execution-server";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { pixelReport, pixelId, pixelRaw } from "./fixtures/pixel-domain-contract.mjs";

const context = { buildSha: forensicHash({ fixture: "Pixel source-bound read model" }), buildIdentity: { fixture: "Pixel source-bound read model" }, hostQualification: { fixture: true } };
const revision = { id: "pixel-domain", version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };
async function adopted({ change, completion = "complete", changeRaw } = {}) {
  const c = store.createForensicCase({ title: "Pixel isolated report binding" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "synthetic-contract.bin", declaredMime: null, sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(1000, 42); })());
  const now = new Date().toISOString(), material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] }, parametersSha256: forensicHash({ version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] }), resources: forensicAnalyzerResources("pixel-domain"), createdAt: now };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId: c.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const report = pixelReport(); report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }; report.nativeFrame.sourceEvidenceId = evidence.id; change?.(report);
  const scratch = await createAttemptScratch(attempt.id), data = Buffer.from(JSON.stringify(report)); await writeFile(path.join(scratch.outputs, "report.json"), data);
  const artifact = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer: revision, parametersSha256: spec.parametersSha256, parents: [evidence.original], role: "analysis-report", expected: { sha256: createHash("sha256").update(data).digest("hex"), byteLength: data.length } }, "report.json");
  const raw = pixelRaw(); changeRaw?.(raw); await writeFile(path.join(scratch.outputs, "frame-000.raw"), raw);
  const native = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer: revision, parametersSha256: spec.parametersSha256, parents: [evidence.original], role: "native-decoded", expected: { sha256: createHash("sha256").update(raw).digest("hex"), byteLength: raw.length } }, "frame-000.raw");
  const outputs = [artifact, native];
  const seal = () => store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution: { fixture: true }, outputs, findings: [], limitations: ["Synthetic contract fixture; no Pixel decoding or authenticity inference"], completion, sealedAt: now }, undefined, { status: completion === "failed" ? "failed" : "succeeded", details: {} });
  return { c, evidence, spec, attempt, artifact, native, outputs, report, seal };
}

test("the actual post-adoption / pre-seal Pixel guard rejects substituted source SHA, evidence and byte count", async () => {
  const valid = await adopted(); await validatePixelOutputs(valid.spec, valid.attempt.id, valid.outputs);
  for (const change of [r => { r.input.sha256 = "f".repeat(64); }, r => { r.input.evidenceId = pixelId(999); r.nativeFrame.sourceEvidenceId = pixelId(999); }, r => { r.input.byteLength++; }]) {
    const wrong = await adopted({ change });
    await assert.rejects(validatePixelOutputs(wrong.spec, wrong.attempt.id, wrong.outputs), /frozen acquired evidence bytes/);
    assert.equal(store.getForensicReceipt(wrong.attempt.id), null, "the bad report has not become a successful sealed receipt");
  }
});

test("Pixel read model joins the real adopted report, exact evidence, spec and sealed receipt; foreign case is refused", async () => {
  const f = await adopted(); await validatePixelOutputs(f.spec, f.attempt.id, f.outputs); const receipt = await f.seal();
  const view = await readPixelInspection(receipt.id, f.c.id);
  assert.equal(view.report.input.sha256, f.evidence.original.sha256); assert.equal(view.receipt.receiptSha256, receipt.receiptSha256); assert.equal(view.specification.specSha256, f.spec.specSha256);
  assert.equal(view.reportArtifact.id, f.artifact.id); assert.equal(view.reportArtifact.sha256, f.artifact.sha256); assert.equal(view.reportArtifact.url, `/api/forensics/artifacts/${f.artifact.id}?caseId=${f.c.id}`);
  await assert.rejects(readPixelInspection(receipt.id, pixelId(999)), /not found/);
  const failed = await adopted({ completion: "failed" }); const failure = await failed.seal(); const failedView = await readPixelInspection(failure.id, failed.c.id);
  assert.equal(failedView.receipt.completion, "failed"); assert.equal(failedView.report, null); assert.equal(failedView.reportArtifact, null);
});

test("actual Pixel experiment admission enforces its 32 MiB cap before registry dispatch while retaining acquired bytes", async () => {
  const c = store.createForensicCase({ title: "Pixel isolated byte admission limit" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "large-not-decoded.pgm", declaredMime: "image/x-portable-graymap", sourceMethod: "upload", ...context }, (async function* () { const block = Buffer.alloc(1024 ** 2, 7); for (let i = 0; i < 32; i++) yield block; yield Buffer.from([7]); })());
  let registryCalls = 0;
  await assert.rejects(admitForensicExperiment({ caseId: c.id, evidenceId: evidence.id, analyzerId: "pixel-domain", parameters: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] }, idempotencyKey: randomUUID() }, { registry: async () => { registryCalls++; throw Error("must not dispatch oversized input"); }, wake: () => { throw Error("must not wake a worker"); }, identity: async () => context }), error => error.status === 413);
  assert.equal(registryCalls, 0); assert.equal(store.getEvidence(evidence.id).original.byteLength, 33554433); assert.equal(store.getCaseDetail(c.id).attempts.length, 0);
});

test("actual Pixel adoption rejects a substituted native output and fabricated analysis component identity", async () => {
  for (const options of [{ changeRaw: raw => { raw[0] ^= 255; } }, { change: r => { r.analysisPlane.sha256 = "e".repeat(64); } }]) {
    const f = await adopted(options); await assert.rejects(validatePixelOutputs(f.spec, f.attempt.id, f.outputs), /native output differs|component identity differs/);
    assert.equal(store.getForensicReceipt(f.attempt.id), null);
  }
});
