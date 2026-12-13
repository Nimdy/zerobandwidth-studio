import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readCaptureResidual, validateCaptureResidualOutputs, captureResidualCommandArguments, captureResidualDisplayArguments } from "@/lib/forensics/capture-residual-read-server";
import { sealedCaptureResidual } from "./fixtures/capture-residual-sealed.mjs";

test("F8.1 reads only exact complete parent-bound measurements and separately governed PNGs", async () => {
  const f = await sealedCaptureResidual(), view = await readCaptureResidual(f.receipt.id, f.caseRecord.id);
  assert.equal(view.receipt.receiptSha256, f.receipt.receiptSha256); assert.deepEqual(view.report, f.report); assert.equal(view.evidence.length, 2); assert.equal(view.sources.length, 2); assert.equal(view.previews.length, 2);
  for (let i = 0; i < 2; i++) { assert.equal(view.previews[i].sourceNativeSha256, f.groups[i].pixel.report.nativeFrame.outputSha256); assert.equal(view.previews[i].displayOnly, true); assert.equal(view.previews[i].url, `/api/forensics/artifacts/${view.previews[i].artifact.id}?caseId=${f.caseRecord.id}&display=png`); }
  await assert.rejects(readCaptureResidual(f.receipt.id, randomUUID()), /not found/);
});
test("F8.1 child command normalization preserves repeated raw content identities without adding grants", async () => {
  const f = await sealedCaptureResidual(), args = captureResidualCommandArguments(f.resolved.parameters);
  assert.equal(f.resolved.parameters.sources[0].nativeArtifact.sha256, f.resolved.parameters.sources[1].nativeArtifact.sha256);
  assert.equal(args[7], "{source:5}"); assert.equal(args.at(-1), "{source:5}"); assert.deepEqual(f.execution.commands[0].arguments, args);
  assert.deepEqual(f.execution.commands[1].arguments, captureResidualDisplayArguments(f.groups[0].pixel.report.nativeFrame, 0));
});
test("F8.1 adoption guard refuses substituted reports, configs, stdout, command order/pins and PNGs before sealing", async () => {
  for (const options of [
    { reportChange: r => { r.sources[1].jpeg.receiptId = randomUUID(); } },
    { reportChange: r => { r.measurements.covariance.numerator = "0"; } },
    { configChange: c => { c.parameters.sources.reverse(); } },
    { stdoutChange: s => { s.methodSourceSha256 = "f".repeat(64); } },
    { executionChange: e => { e.commands[0].arguments.push("-ss", "1"); } },
    { executionChange: e => { e.commands[0].scriptSha256 = "f".repeat(64); } },
    { executionChange: e => { e.commands[2].arguments[0] = "-other"; } },
    { executionChange: e => { e.commands[1].executableSha256 = "f".repeat(64); } },
    { executionChange: e => { e.commands.reverse(); } },
    { previewChange: b => { b.writeUInt32BE(17, 16); } },
  ]) { const f = await sealedCaptureResidual({ ...options, validate: false, seal: false }); await assert.rejects(validateCaptureResidualOutputs(f.specification, f.attempt.id, f.outputs, f.execution)); }
});
test("F8.1 refuses partial measured readback and preserves explicit failed receipts", async () => {
  const partial = await sealedCaptureResidual({ completion: "partial" }); await assert.rejects(readCaptureResidual(partial.receipt.id, partial.caseRecord.id), /partial/);
  const failed = await sealedCaptureResidual({ completion: "failed" }), view = await readCaptureResidual(failed.receipt.id, failed.caseRecord.id); assert.equal(view.report, null); assert.equal(view.reportArtifact, null); assert.deepEqual(view.previews, []);
});
