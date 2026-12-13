import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import { getAttempt, getExperimentSpec, getForensicReceipt, listCaseDerivations } from "@/lib/forensics/store";
import { readArtifactBytes } from "@/lib/forensics/storage";
import { parseForensicReceipt } from "@/lib/forensics/contracts";
import { readVisualContinuity, validateVisualContinuityOutputs, visualContinuityCommandArguments } from "@/lib/forensics/visual-continuity-read-server";
import { parseVisualContinuityReport } from "@/lib/forensics/visual-continuity-types";
import { adoptedContinuityParent } from "./fixtures/visual-continuity-adopted.mjs";
import { sealedContinuity } from "./fixtures/visual-continuity-sealed.mjs";

const assertRejected = async f => {
  await assert.rejects(validateVisualContinuityOutputs(f.spec, f.attempt.id, f.outputs, f.execution));
  await assert.rejects(readVisualContinuity(f.receipt.id, f.caseRecord.id));
};

test("F7.3 seals and reads an exact adopted four-output CPU report with full retained F7.2 ancestry", async () => {
  const f = await sealedContinuity(), view = await readVisualContinuity(f.receipt.id, f.caseRecord.id);
  assert.deepEqual(parseForensicReceipt(f.receipt), f.receipt); assert.equal(getAttempt(f.attempt.id).status, "succeeded"); assert.equal(view.schema, "forensic-visual-continuity-view/v1");
  assert.deepEqual(view.report, parseVisualContinuityReport(f.report)); assert.equal(view.receipt.receiptSha256, f.receipt.receiptSha256); assert.equal(view.specification.specSha256, f.spec.specSha256);
  assert.deepEqual(view.report.inspection, f.parent.report); assert.equal(view.parent.receipt.receiptSha256, f.parent.receipt.receiptSha256); assert.deepEqual(view.parent.previews.map(p => p.artifact), f.parent.displayArtifacts);
  assert.equal(view.evidence.id, f.evidence.id); assert.equal(view.evidence.original.sha256, f.evidence.original.sha256); assert.equal(view.reportArtifact.id, f.reportArtifact.id); assert.equal(view.reportArtifact.url, `/api/forensics/artifacts/${f.reportArtifact.id}?caseId=${f.caseRecord.id}`);
  const ds = listCaseDerivations(f.caseRecord.id).filter(d => d.attemptId === f.attempt.id); assert.equal(ds.length, 4); assert.deepEqual(ds.map(d => d.outputName).sort(), ["command-01.stderr", "command-01.stdout", "continuity-input.json", "report.json"]);
  assert.ok(ds.every(d => d.output.role === "analysis-report" && d.evidenceId === f.evidence.id && forensicHash(d.parents) === forensicHash(f.spec.inputs.map(i => i.artifact))));
  assert.ok(f.spec.inputs.every(i => i.artifact.storage === "derived")); assert.equal(f.spec.inputs.some(i => i.artifact.id === f.evidence.original.id), false); assert.deepEqual(new Set(f.spec.inputs.map(i => i.artifact.id)), new Set(f.parent.receipt.outputs.map(a => a.id)));
  const c = view.report.pairs[0].components[0]; assert.deepEqual([c.component, c.sampleCount, c.changedSampleCount, c.sumAbsoluteDifference, c.maximumAbsoluteDifference], ["gray", 256, 256, "256", 1]); assert.deepEqual(c.changedSampleFraction, { numerator: "1", denominator: "1" }); assert.deepEqual(c.meanAbsoluteDifference, { numerator: "1", denominator: "1" });
});

test("F7.3 report reads reject wrong case, unknown receipt and an F7.2 receipt instead of borrowing observations", async () => {
  const f = await sealedContinuity();
  await assert.rejects(readVisualContinuity(f.receipt.id, randomUUID()), /not found/); await assert.rejects(readVisualContinuity(randomUUID(), f.caseRecord.id), /not found/); await assert.rejects(readVisualContinuity(f.parent.receipt.id, f.caseRecord.id), /not found/);
});

test("F7.3 validates exact output closure and rejects omission duplication or substitution before sealing", async () => {
  const f = await sealedContinuity();
  for (const outputs of [f.outputs.slice(0, 3), [...f.outputs, f.parent.reportArtifact], [f.outputs[0], f.outputs[1], f.outputs[2], f.outputs[0]], [...f.outputs.slice(0, 3), f.parent.reportArtifact]])
    await assert.rejects(validateVisualContinuityOutputs(f.spec, f.attempt.id, outputs, f.execution), /closure|frozen parent|adopted/);
});

test("F7.3 rejects independently sealed report parent source specification or retained-observation substitution at both read and seal gates", async () => {
  for (const reportChange of [
    r => { r.parent.receiptId = randomUUID(); },
    r => { r.parent.receiptSha256 = "1".repeat(64); },
    r => { r.parent.specSha256 = "2".repeat(64); },
    r => { r.parent.sourceArtifact.id = randomUUID(); },
    r => { r.parent.reportArtifact.id = randomUUID(); },
    r => { r.inspection.limitations.push("substituted parent observations"); },
  ]) await assertRejected(await sealedContinuity({ validate: false, reportChange }));
});

test("F7.3 rejects wrong-frame nonadjacent reordered component or altered native identity reports", async () => {
  for (const reportChange of [
    r => { r.pairs[0].fromNativeSha256 = "3".repeat(64); },
    r => { r.pairs[0].toOrdinal += 1; },
    r => { [r.pairs[0].fromOrdinal, r.pairs[0].toOrdinal] = [r.pairs[0].toOrdinal, r.pairs[0].fromOrdinal]; },
    r => { r.pairs[0].components[0].component = "R"; },
    r => { r.pairs[0].components[0].changedSampleFraction = { numerator: "1", denominator: "2" }; },
  ]) await assertRejected(await sealedContinuity({ validate: false, reportChange }));
});

test("F7.3 rejects changed method identity and unsupported inference without converting it into scientific authority", async () => {
  for (const reportChange of [r => { r.method = "visual-continuity/v2"; }, r => { r.methodSourceSha256 = "4".repeat(64); }, r => { r.inferences.authenticity = "VERIFIED"; }])
    await assertRejected(await sealedContinuity({ validate: false, reportChange }));
});

test("F7.3 command guard requires one exact no-decode recipe and pinned native Python/method identities", async () => {
  for (const executionChange of [
    e => { e.commands[0].arguments.push("-ss", "12"); },
    e => { e.commands.push({ tool: "ffmpeg", returnCode: 0 }); },
    e => { e.commands[0].executableSha256 = "5".repeat(64); },
    e => { delete e.commands[0].executableSha256; },
    e => { e.commands[0].scriptSha256 = "5".repeat(64); },
    e => { e.commands[0].returnCode = 1; },
  ]) await assertRejected(await sealedContinuity({ validate: false, executionChange }));
});

test("F7.3 rejects missing Python pins on both parent and child, rather than accepting undefined equality", async () => {
  const parent = await adoptedContinuityParent(); assert.equal(parent.receipt.execution.service.commands[4].executableSha256, undefined);
  const f = await sealedContinuity({ parent, allowMissingPythonPin: true, validate: false }); assert.equal(f.execution.commands[0].executableSha256, undefined);
  await assert.rejects(validateVisualContinuityOutputs(f.spec, f.attempt.id, f.outputs, f.execution), /Python executable|scoped no-decode/); await assert.rejects(readVisualContinuity(f.receipt.id, f.caseRecord.id), /Python executable|scoped no-decode/);
});

test("F7.3 command settlement retains CPU isolation network denial and exact resource bounds", async () => {
  for (const executionChange of [e => { e.network = "allowed"; }, e => { e.isolation = "none"; }, e => { e.resources.scratchBytes *= 2; }, e => { e.error = "native failure"; }])
    await assertRejected(await sealedContinuity({ validate: false, executionChange }));
});

test("F7.3 retained config and actual command stdout must equal the frozen parent inputs and recorded report", async () => {
  const wrongConfig = await sealedContinuity({ validate: false, inputChange: c => { c.parameters.parent.nativeArtifacts.reverse(); } });
  await assert.rejects(validateVisualContinuityOutputs(wrongConfig.spec, wrongConfig.attempt.id, wrongConfig.outputs, wrongConfig.execution), /Retained child input/); await assert.rejects(readVisualContinuity(wrongConfig.receipt.id, wrongConfig.caseRecord.id), /Retained child input/);
  const wrongStdout = await sealedContinuity({ validate: false, stdoutChange: r => { r.limitations.push("different stdout observations"); } });
  await assert.rejects(validateVisualContinuityOutputs(wrongStdout.spec, wrongStdout.attempt.id, wrongStdout.outputs, wrongStdout.execution), /actual native measurement stdout/); await assert.rejects(readVisualContinuity(wrongStdout.receipt.id, wrongStdout.caseRecord.id), /actual native measurement stdout/);
});

test("F7.3 failed receipts remain readable with exact parent ancestry while partial intervals cannot masquerade as complete measurements", async () => {
  const failed = await sealedContinuity({ completion: "failed" }), view = await readVisualContinuity(failed.receipt.id, failed.caseRecord.id);
  assert.equal(view.report, null); assert.equal(view.reportArtifact, null); assert.equal(view.receipt.completion, "failed"); assert.equal(getAttempt(failed.attempt.id).status, "failed"); assert.equal(view.parent.receipt.receiptSha256, failed.parent.receipt.receiptSha256);
  const partial = await sealedContinuity({ completion: "partial" }); await assert.rejects(readVisualContinuity(partial.receipt.id, partial.caseRecord.id), /Partial continuity output/);
});

test("F7.3 sealing and reading preserve original bytes sealed parent records native PNG and support artifacts", async () => {
  const parent = await adoptedContinuityParent({ executionChange: e => { e.commands[4].executableSha256 = "7".repeat(64); } });
  const beforeReceipt = canonicalForensicJson(getForensicReceipt(parent.receipt.id)), beforeSpec = canonicalForensicJson(getExperimentSpec(parent.specification.id));
  const beforeArtifacts = await Promise.all(parent.outputs.map(a => readArtifactBytes(a, Math.max(a.byteLength, 1))));
  const f = await sealedContinuity({ parent }); await readVisualContinuity(f.receipt.id, f.caseRecord.id);
  assert.equal(canonicalForensicJson(getForensicReceipt(parent.receipt.id)), beforeReceipt); assert.equal(canonicalForensicJson(getExperimentSpec(parent.specification.id)), beforeSpec); assert.deepEqual(Buffer.from(await readArtifactBytes(parent.evidence.original, f.originalBytes.length)), f.originalBytes);
  for (const [index, artifact] of parent.outputs.entries()) assert.deepEqual(await readArtifactBytes(artifact, Math.max(artifact.byteLength, 1)), beforeArtifacts[index]);
  assert.deepEqual(f.execution.commands[0].arguments, visualContinuityCommandArguments(f.spec.parameters));
});
