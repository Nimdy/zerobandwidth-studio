import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { getForensicReceipt, getExperimentSpec } from "@/lib/forensics/store";
import { readArtifactBytes } from "@/lib/forensics/storage";
import { assertCaptureResidualInputBinding, captureResidualParentInputs, parseCaptureResidualResolvedParameters, resolveCaptureResidualInputs, revalidateCaptureResidualInputs } from "@/lib/forensics/capture-residual-inputs";
import { adoptedCaptureParents, captureCpu } from "./fixtures/capture-residual-adopted.mjs";

function child(f, r, change = () => {}) {
  const m = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: f.caseRecord.id, inputs: structuredClone(r.inputs), analyzer: { id: "capture-residual", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) }, parameters: structuredClone(r.parameters), parametersSha256: forensicHash(r.parameters), resources: { ...captureCpu }, createdAt: new Date().toISOString() };
  change(m); m.parametersSha256 = forensicHash(m.parameters); return { ...m, specSha256: forensicHash(m) };
}
test("F8.1 resolves exactly four adopted complete parents and preserves both originals without encoded grants", async () => {
  const f = await adoptedCaptureParents(), r = await resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy), parsed = parseCaptureResidualResolvedParameters(r.parameters);
  assert.deepEqual(r.inputs, captureResidualParentInputs(parsed)); assert.equal(parsed.sources.length, 2);
  assert.deepEqual(r.inputs.map(i => i.ordinal), r.inputs.map((_, i) => i)); assert.ok(r.inputs.every(i => i.artifact.storage === "derived"));
  assert.deepEqual(r.inputs.map(i => i.role), ["capture-jpeg-report", "capture-pixel-report", "capture-native-frame", "capture-jpeg-report", "capture-pixel-report", "capture-native-frame"]);
  for (let i = 0; i < 2; i++) for (const kind of ["jpeg", "pixel"]) { const original = f.groups[i][kind], p = parsed.sources[i][kind]; assert.equal(p.receiptSha256, original.receipt.receiptSha256); assert.equal(p.specSha256, original.specification.specSha256); }
  const views = await revalidateCaptureResidualInputs(child(f, r)); assert.equal(views[1].pixel.evidence.id, f.groups[1].pixel.evidence.id);
});
test("F8.1 refuses wrong counts, repeated/reordered/cross-case parents, partial receipts and caller policy expansion", async () => {
  const f = await adoptedCaptureParents();
  for (const ids of [[], [f.receiptIds[0]], [f.receiptIds[0], f.receiptIds[1], f.receiptIds[0], f.receiptIds[1]], [...f.receiptIds].reverse()]) await assert.rejects(resolveCaptureResidualInputs(f.caseRecord.id, ids, f.policy));
  await assert.rejects(resolveCaptureResidualInputs(randomUUID(), f.receiptIds, f.policy), /not found/);
  await assert.rejects(resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, { ...f.policy, threshold: 0 }));
  const partial = await adoptedCaptureParents({ completion: "partial" }); await assert.rejects(resolveCaptureResidualInputs(partial.caseRecord.id, partial.receiptIds, partial.policy), /complete/);
});
test("F8.1 refuses rehashed cross-case, wrong-role, reordered, substituted or missing native grants", async () => {
  const f = await adoptedCaptureParents(), r = await resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy);
  for (const change of [m => { m.caseId = randomUUID(); }, m => { m.inputs[0].artifact = f.groups[0].pixel.evidence.original; }, m => { m.inputs[2].role = "native-frame"; }, m => { [m.inputs[2].artifact, m.inputs[5].artifact] = [m.inputs[5].artifact, m.inputs[2].artifact]; }, m => { m.inputs.pop(); }]) assert.throws(() => assertCaptureResidualInputBinding(child(f, r, change)));
});
test("F8.1 exact material parsing rejects unknown, expanded or substituted closures", async () => {
  const f = await adoptedCaptureParents(), r = await resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy);
  for (const change of [p => { p.sources[0].pixel.receiptMaterialJson += " "; }, p => { p.sources[0].evidenceId = randomUUID(); }, p => { p.sources[1] = p.sources[0]; }, p => { p.sources[0].pixel.supportArtifacts = []; }, p => { p.sources[0].nativeArtifact = f.groups[0].pixel.evidence.original; }, p => { p.policy.inputKind = "PHYSICAL_CAMERA"; }, p => { p.sources[0].pixel.deviceId = "invented"; }, p => { p.sources[0].pixel.specMaterialJson = "x".repeat(131073); }]) { const p = structuredClone(r.parameters); change(p); assert.throws(() => parseCaptureResidualResolvedParameters(p)); }
});
test("F8.1 stored-parent revalidation defeats coherent caller resealing without changing historical records", async () => {
  const f = await adoptedCaptureParents(), r = await resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy), original = canonicalForensicJson(getForensicReceipt(f.receiptIds[0]));
  const forged = structuredClone(r), p = forged.parameters.sources[0].jpeg, material = JSON.parse(p.receiptMaterialJson); material.execution.reconstructed = true; p.receiptMaterialJson = canonicalForensicJson(material); p.receiptSha256 = forensicByteHash(p.receiptMaterialJson);
  const spec = child(f, forged); assertCaptureResidualInputBinding(spec); await assert.rejects(revalidateCaptureResidualInputs(spec), /actual stored parent/); assert.equal(canonicalForensicJson(getForensicReceipt(f.receiptIds[0])), original);
});
test("F8.1 reaches actual native parent execution/domain checks instead of trusting success strings", async () => {
  const integrityRefusal = error => error.status === 409 && error.code === "capture-residual-input-integrity";
  for (const change of [e => { e.service.commands[1].executableSha256 = "f".repeat(64); }, e => { e.service.commands[2].executableSha256 = null; }, e => { e.service.isolation = "none"; }]) {
    const f = await adoptedCaptureParents({ executionChange: (e, i, id) => { if (id === "pixel-domain" && i === 1) change(e); } }); await assert.rejects(resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy), integrityRefusal);
  }
  const mismatch = await adoptedCaptureParents({ pixelChange: (r, i) => { if (i === 1) r.nativeFrame.streamColorDeclarations.color_range = "pc"; } }); await assert.rejects(resolveCaptureResidualInputs(mismatch.caseRecord.id, mismatch.receiptIds, mismatch.policy), integrityRefusal);
});
test("F8.1 resolving and revalidating preserves original bytes, receipt seals and accepted specifications", async () => {
  const f = await adoptedCaptureParents(), before = [];
  for (const group of f.groups) for (const kind of ["jpeg", "pixel"]) { const p = group[kind]; before.push([canonicalForensicJson(getForensicReceipt(p.receipt.id)), canonicalForensicJson(getExperimentSpec(p.specification.id))]); }
  const bytes = await Promise.all(f.groups.map(g => readArtifactBytes(g.pixel.evidence.original, 1000))), r = await resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy); await revalidateCaptureResidualInputs(child(f, r));
  let i = 0; for (const group of f.groups) for (const kind of ["jpeg", "pixel"]) { const p = group[kind]; assert.deepEqual([canonicalForensicJson(getForensicReceipt(p.receipt.id)), canonicalForensicJson(getExperimentSpec(p.specification.id))], before[i++]); }
  for (let j = 0; j < 2; j++) assert.deepEqual(await readArtifactBytes(f.groups[j].pixel.evidence.original, 1000), bytes[j]);
});
