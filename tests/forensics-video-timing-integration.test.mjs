import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { readVideoTimingInspection, validateVideoTimingOutputs } from "@/lib/forensics/video-timing-read-server";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { timingReport, timingInput, timingRaw, timingRetained, timingId } from "./fixtures/video-timing-contract.mjs";
const context = { buildSha: forensicHash({ fixture: "timing source-bound read model" }), buildIdentity: { fixture: "timing source-bound read model" }, hostQualification: { fixture: true } };
const revision = { id: "video-timing", version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };
async function adopted({ change, rawChange, inputChange, completion = "complete" } = {}) {
  const c = store.createForensicCase({ title: "Timing isolated report binding" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "synthetic-contract.bin", declaredMime: null, sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(1000, 42); })());
  const now = new Date().toISOString(), report = timingReport(); report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters: report.policy, parametersSha256: forensicHash(report.policy), resources: forensicAnalyzerResources("video-timing"), createdAt: now };
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: material.resources, commands: [{ tool: "ffprobe", returnCode: 0, executableSha256: report.decoder.ffprobeSha256, stdout: report.retained.header.basename }, { tool: "ffprobe", returnCode: 0, executableSha256: report.decoder.ffprobeSha256, stdout: report.retained.frameProbe.basename }, { tool: "ffmpeg", returnCode: 0, executableSha256: report.decoder.ffmpegSha256, stderr: report.retained.decoderLog.basename }, { tool: "video_timing", returnCode: 0, scriptSha256: report.methodSourceSha256 }] };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId: c.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} }); store.transitionAttempt(attempt.id, "queued", "running");
  change?.(report); const scratch = await createAttemptScratch(attempt.id), outputs = [];
  async function adopt(name, data, role) {
    await writeFile(path.join(scratch.outputs, name), data);
    const a = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer: revision, parametersSha256: spec.parametersSha256, parents: [evidence.original], role, expected: { sha256: createHash("sha256").update(data).digest("hex"), byteLength: data.length } }, name); outputs.push(a); return a;
  }
  for (const f of report.frames) { const raw = timingRaw(f.selectedIndex); rawChange?.(raw, f.selectedIndex); await adopt(f.basename, raw, "native-decoded"); }
  for (const [key, data] of Object.entries(timingRetained())) await adopt(report.retained[key].basename, data, "analysis-report");
  const input = structuredClone(timingInput(report)); inputChange?.(input); await adopt("timing-input.json", Buffer.from(JSON.stringify(input)), "analysis-report");
  const artifact = await adopt("report.json", Buffer.from(JSON.stringify(report)), "analysis-report");
  const seal = () => store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution }, outputs, findings: [], limitations: ["Synthetic contract fixture; no decoding or authenticity inference"], completion, sealedAt: now }, undefined, { status: completion === "failed" ? "failed" : "succeeded", details: {} });
  return { c, evidence, spec, attempt, artifact, outputs, report, seal, execution };
}
test("actual post-adoption timing guard refuses source, stream-window, native and retained-input substitution before sealing", async () => {
  const valid = await adopted(); await validateVideoTimingOutputs(valid.spec, valid.attempt.id, valid.outputs, valid.execution);
  for (const options of [{ change: r => { r.input.sha256 = "f".repeat(64); } }, { change: r => { r.input.evidenceId = timingId(999); } }, { change: r => { r.input.byteLength++; } }, { change: r => { r.policy.streamIndex++; } }, { change: r => { r.methodSourceSha256 = "f".repeat(64); } }, { change: r => { r.decoder.ffmpegSha256 = "f".repeat(64); } }, { rawChange: (raw, i) => { if (i === 0) raw[0] = 99; } }, { inputChange: i => { i.frames[0].rawPts = "99"; } }, { inputChange: i => { i.sourceEncoding.codecName = "other"; } }]) {
    const wrong = await adopted(options); await assert.rejects(validateVideoTimingOutputs(wrong.spec, wrong.attempt.id, wrong.outputs, wrong.execution)); assert.equal(store.getForensicReceipt(wrong.attempt.id), null);
  }
});
test("timing read route model binds existing case, exact adopted outputs and sealed receipt; failures preserve original without a report", async () => {
  const f = await adopted(); await validateVideoTimingOutputs(f.spec, f.attempt.id, f.outputs, f.execution); const receipt = await f.seal();
  const view = await readVideoTimingInspection(receipt.id, f.c.id); assert.equal(view.report.input.sha256, f.evidence.original.sha256); assert.equal(view.receipt.receiptSha256, receipt.receiptSha256); assert.equal(view.reportArtifact.id, f.artifact.id);
  await assert.rejects(readVideoTimingInspection(receipt.id, timingId(999)), /not found/);
  const failure = await adopted({ completion: "failed" }), failedReceipt = await failure.seal(), failed = await readVideoTimingInspection(failedReceipt.id, failure.c.id); assert.equal(failed.report, null); assert.equal(failed.reportArtifact, null); assert.equal(failed.evidence.original.sha256, failure.evidence.original.sha256);
});
